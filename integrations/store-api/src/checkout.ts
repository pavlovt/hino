import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { Injectable, inject } from 'hinojs'
import { z } from 'zod'
import { CartService, discountOf, Vouchers } from './cart.js'
import { CatalogueService } from './catalogue.js'
import { Repository } from './database.js'
import { check, conflict } from './errors.js'
import { OrderEvents, OrderItems, Orders } from './order-rows.js'
import { type Order, OrderService } from './orders.js'
import { PaymentService } from './payments.js'
import type { Address } from './schema.js'
import { Stock } from './stock.js'

const line = (what: string, max = 100) => z.string().trim().min(1, what).max(max, `${max} characters at most`)
const maybe = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} characters at most`)
    .nullish()
    .transform((value) => value || null)

const CheckoutInput = z.object({
  address: z.object({
    name: line('Enter a name'),
    street: line('Enter a street'),
    extra: maybe(100),
    postcode: line('Enter a postcode', 20),
    city: line('Enter a city'),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'Two letters, such as BG'),
  }),
  expectedTotal: z.number().int(),
  paymentToken: z.string(),
  note: maybe(1000),
  keepAddress: z.boolean().default(true),
})
export type CheckoutInput = z.input<typeof CheckoutInput>

export interface Checkout {
  order: Order
  /** Null when it could not be started, and `paymentError` then says why. The order is placed all the same. */
  payment: Order['payment']
  paymentError?: unknown
}

@Injectable()
export class KeptAddresses extends Repository('keptAddresses', { key: 'userId' }) {
  async of(userId: string): Promise<Address | undefined> {
    return (await this.findById(userId))?.address
  }
}

@Injectable()
export class CheckoutService {
  private carts = inject(CartService)
  private catalogue = inject(CatalogueService)
  private vouchers = inject(Vouchers)
  private stock = inject(Stock)
  private orders = inject(Orders)
  private items = inject(OrderItems)
  private events = inject(OrderEvents)
  private addresses = inject(KeptAddresses)
  private payments = inject(PaymentService)
  private views = inject(OrderService)

  /** Makes an order of the cart, empties the cart, and then starts the payment. */
  async checkout(userId: string, input: CheckoutInput): Promise<Checkout> {
    const values = check(CheckoutInput, input, 'input')
    const id = await this.place(userId, values)
    let paymentError: unknown
    try {
      await this.payments.start(id, values.paymentToken)
    } catch (error) {
      paymentError = error
    }
    const order = await this.views.get(id, userId)
    return paymentError === undefined
      ? { order, payment: order.payment }
      : { order, payment: null, paymentError }
  }

  /** One transaction. If a product is short or the total is another one, nothing has happened. */
  private place(userId: string, input: z.output<typeof CheckoutInput>): Promise<string> {
    return this.orders.transaction(async () => {
      const cart = await this.carts.forOrder(userId)
      if (!cart || cart.lines.length === 0) throw conflict('CART_EMPTY', 'The cart is empty')

      // The rows are locked from here on, so the prices are those that the customer pays.
      const { changed, short } = await this.stock.change(
        cart.lines.map(({ variantId, quantity }) => ({ variantId, by: -quantity })),
      )
      const products = new Map(
        (await this.catalogue.productsByIds([...changed.values()].map(({ productId }) => productId))).map(
          (product) => [product.id, product],
        ),
      )
      const sold = cart.lines.flatMap(({ variantId, quantity }) => {
        const variant = changed.get(variantId)
        const product = variant && products.get(variant.productId)
        return product ? [{ variant, product, quantity }] : []
      })
      if (short.length > 0 || sold.length < cart.lines.length) {
        throw conflict('SOLD_OUT', 'A product of the cart is not available in this quantity')
      }

      const subtotal = sold.reduce((sum, { variant, quantity }) => sum + variant.price * quantity, 0)
      const voucher = cart.voucherId === null ? undefined : await this.useVoucher(cart.voucherId)
      const discount = voucher ? discountOf(voucher, subtotal) : 0
      const total = subtotal + discount
      if (total !== input.expectedTotal) throw conflict('TOTAL_CHANGED', 'The total has changed')

      const { address, note } = input
      const order = await this.orders.insert({
        userId,
        address,
        note,
        voucherId: voucher?.id ?? null,
        discount,
        total,
      })
      await this.events.insert({ orderId: order.id, status: 'PENDING', at: order.placedAt })
      await this.items.insertMany(
        sold.map(({ variant, product, quantity }) => ({
          orderId: order.id,
          productId: product.id,
          variantId: variant.id,
          name: product.name,
          options: variant.options,
          unitPrice: variant.price,
          quantity,
        })),
      )
      await this.carts.empty(cart.id)
      if (input.keepAddress) await this.addresses.upsert({ userId, address })
      return order.id
    })
  }

  /** Undefined when others have used it up. Then it gives nothing, as in the cart. */
  private async useVoucher(id: string) {
    const { table } = this.vouchers
    const [voucher] = await this.vouchers.db
      .update(table)
      .set({ usesLeft: sql`${table.usesLeft} - 1` })
      .where(and(eq(table.id, id), or(isNull(table.usesLeft), gt(table.usesLeft, 0))))
      .returning()
    return voucher
  }
}
