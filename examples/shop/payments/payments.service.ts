import { ConflictException, Injectable, inject, Logger } from 'hinojs'
import { Repository } from '../database.js'
import { OrderService } from '../orders/orders.service.js'
import { CURRENCY } from '../validation.js'
import { PaymentProvider } from './provider.js'

export interface PaymentEvent {
  type: 'payment.succeeded' | 'payment.failed'
  data: { paymentId: string; amount: number; currency: string }
}

@Injectable()
export class PaymentService extends Repository('payments') {
  private orders = inject(OrderService)
  private provider = inject(PaymentProvider)
  private log = inject(Logger)

  /**
   * Safe to call again at any point: the order has one open payment, and its id is the provider's
   * idempotency key. The customer who calls again puts right what a crash between the two steps, or a
   * provider that is down, has left. For the customer who does not, there is `endOld()`.
   */
  async start(orderId: number) {
    const payment = await this.transaction(async () => {
      const order = await this.orders.getById(orderId, { lock: 'update' })
      if (order.status !== 'pending') throw new ConflictException(`The order is ${order.status}`)
      const open = await this.findFirst({ where: { orderId, status: 'open' } })
      return open ?? (await this.insert({ orderId, amount: order.total }))
    })
    // After the transaction: a call over the network must not hold the lock.
    const { url } = await this.provider.start({ id: payment.id, amount: payment.amount, currency: CURRENCY })
    return { id: payment.id, amount: payment.amount, url }
  }

  /**
   * Payments that are still open after a while: the customer left, no webhook came, or start() never
   * reached the provider. Only the provider knows which, so it is asked. An open payment keeps its order
   * from being cancelled, and so its products from being sold.
   */
  async endOld(before: Date) {
    const old = await this.findMany({
      where: { status: 'open', createdAt: { lt: before } },
      orderBy: { createdAt: 'asc' },
      limit: 100, // the rest at the next run
    })
    for (const { id, amount } of old) {
      try {
        const outcome = await this.provider.end({ id, amount, currency: CURRENCY })
        const data = { paymentId: id, amount, currency: CURRENCY }
        await this.settle({ type: `payment.${outcome}`, data })
      } catch (error) {
        // Not marked as failed: after a timeout the provider may have the money.
        this.log.warn('An old payment could not be ended', { paymentId: id, error })
      }
    }
  }

  /** The provider sends an event again when it got no answer, and late, and out of order. */
  settle({ type, data }: PaymentEvent) {
    return this.transaction(async () => {
      const { orderId } = await this.getById(data.paymentId)
      const order = await this.orders.getById(orderId, { lock: 'update' })
      // Read again, now that nobody else can change it.
      const payment = await this.getById(data.paymentId)
      if (payment.status === 'succeeded') return
      if (type === 'payment.failed') {
        await this.update(payment.id, { status: 'failed' })
        return
      }
      if (data.amount !== payment.amount || data.currency !== CURRENCY) {
        this.log.error('A payment of another amount than asked for', { paymentId: payment.id, orderId })
        throw new ConflictException('Not the amount of this payment')
      }
      await this.update(payment.id, { status: 'succeeded' })
      if (order.status === 'pending') await this.orders.markPaid(orderId)
      // For example a payment that was reported as failed before, and the order cancelled since.
      else
        this.log.error('Money for an order that waits for none: refund it', {
          paymentId: payment.id,
          orderId,
        })
    })
  }
}
