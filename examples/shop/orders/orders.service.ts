import { ConflictException, Injectable, inject } from 'hinojs'
import { Mailer } from 'hinojs/mail'
import { Outbox } from 'hinojs/outbox'
import { Repository } from '../database.js'
import { ProductService } from '../products/products.service.js'
import { CURRENCY } from '../validation.js'

@Injectable()
class OrderItems extends Repository('orderItems') {}

const byProduct = (a: { productId: number }, b: { productId: number }) => a.productId - b.productId

/**
 * The row of an order is the one lock for all that happens to it: paying, cancelling, and the
 * news of the payment provider each take it first, and then look at the order.
 */
@Injectable()
export class OrderService extends Repository('orders') {
  private items = inject(OrderItems)
  private products = inject(ProductService)
  private mailer = inject(Mailer)
  private outbox = inject(Outbox)

  /** The order with its items, or `undefined`. */
  whole(id: number) {
    return this.findFirst({ where: { id }, with: { items: true } })
  }

  /** One transaction over three services. If one product is short, nothing was taken. */
  place(userId: string, wanted: { productId: number; quantity: number }[]) {
    return this.transaction(async () => {
      const sold: { productId: number; name: string; price: number; quantity: number }[] = []
      // Always in the order of the ids: two orders with the same products cannot wait for each other.
      for (const { productId, quantity } of [...wanted].sort(byProduct)) {
        // The price is the one of the row. What the client believes it to be is not asked for.
        const { name, price } = await this.products.take(productId, quantity)
        sold.push({ productId, name, price, quantity })
      }
      const total = sold.reduce((sum, item) => sum + item.price * item.quantity, 0)
      const order = await this.insert({ userId, total })
      return {
        ...order,
        items: await this.items.insertMany(sold.map((item) => ({ ...item, orderId: order.id }))),
      }
    })
  }

  /** Cancels an order that is not paid and puts its products back. Twice is the same as once. */
  cancel(id: number) {
    return this.transaction(async () => {
      await this.getById(id, { lock: 'update' })
      const order = await this.findOrThrow({
        where: { id },
        with: { items: true, payments: { where: { status: 'open' } } },
      })
      if (order.status === 'cancelled') return order
      if (order.status === 'paid') throw new ConflictException('The order is paid')
      // The customer may be typing the card number right now.
      if (order.payments.length > 0) throw new ConflictException('A payment for the order is under way')
      for (const { productId, quantity } of [...order.items].sort(byProduct)) {
        await this.products.restock(productId, quantity)
      }
      await this.update(id, { status: 'cancelled' })
      return { ...order, status: 'cancelled' as const }
    })
  }

  /** Call it in a transaction that holds the lock of the order. */
  async markPaid(id: number) {
    await this.update(id, { status: 'paid' })
    const { user, total } = await this.findOrThrow({ where: { id }, with: { user: true } })
    // Not sent here: stored with the payment, then outbox, queue and mail server. A mail server that is
    // down delays the mail, and a transaction that is rolled back has never sent one.
    await this.mailer.send(
      {
        to: user.email,
        subject: `Your order ${id} is paid`,
        text: `Thank you. We received ${(total / 100).toFixed(2)} ${CURRENCY} for your order ${id}.`,
      },
      { outbox: this.outbox },
    )
  }
}
