// The orders of a customer, and all of them for an admin.
import { sql } from 'drizzle-orm'
import { Injectable, inject, NotFoundException } from 'hinojs'
import { Vouchers } from './cart.js'
import { conflict, isId } from './errors.js'
import { OrderEvents, OrderItems, Orders } from './order-rows.js'
import { type Page, type PageArgs, page, type Order as SortOrder } from './page.js'
import { PaymentService } from './payments.js'
import type { orders } from './schema.js'
import { Stock } from './stock.js'

export type OrderStatus = (typeof orders.$inferSelect)['status']
export interface OrderArgs extends PageArgs {
  /** Null, or left out, for all. */
  status?: readonly OrderStatus[] | null | undefined
}

const sorted = (name: string, direction: 'asc' | 'desc'): SortOrder<{ placedAt: Date }> => ({
  name,
  direction,
  type: 'timestamptz',
  value: ({ placedAt }) => placedAt,
})
const newest = sorted('ORDERS_NEWEST', 'desc')
const oldest = sorted('ORDERS_OLDEST', 'asc')

// All that an order has, in one query for a whole page.
const whole = {
  items: { orderBy: { added: 'asc' } },
  events: { orderBy: { at: 'asc', status: 'asc' } },
  payments: { orderBy: { added: 'desc' }, limit: 1 },
  customer: { columns: { id: true, name: true, email: true } },
} as const

@Injectable()
export class OrderService {
  private orders = inject(Orders)
  private items = inject(OrderItems)
  private events = inject(OrderEvents)
  private payments = inject(PaymentService)
  private vouchers = inject(Vouchers)
  private stock = inject(Stock)

  ofCustomer(userId: string, args: OrderArgs) {
    return this.list({ userId }, args, newest)
  }

  /** For an admin. The oldest first, since it has waited longest. */
  all(args: OrderArgs) {
    return this.list({}, args, oldest)
  }

  /** With `userId`, an order of somebody else is not found. Without it, for an admin, every order is. */
  async find(id: string, userId?: string): Promise<Order | undefined> {
    if (!isId(id)) return undefined
    const row = await this.orders.findFirst({
      where: { id, ...(userId === undefined ? {} : { userId }) },
      with: whole,
    })
    return row && view(row)
  }

  async get(id: string, userId?: string): Promise<Order> {
    const order = await this.find(id, userId)
    if (!order) throw new NotFoundException('No such order')
    return order
  }

  /** Starts another payment. */
  async pay(id: string, userId: string, paymentToken: string): Promise<Order> {
    await this.get(id, userId)
    await this.payments.start(id, paymentToken)
    return this.get(id, userId)
  }

  /** Only while it is PENDING and no payment is under way. Its products and its voucher can be had again. */
  async cancel(id: string, userId: string): Promise<Order> {
    await this.get(id, userId)
    return this.orders.transaction(async () => {
      const order = await this.orders.getById(id, { lock: 'update' })
      if (order.status !== 'PENDING')
        throw conflict('WRONG_STATE', 'Only an order that is not paid can be cancelled')
      await this.payments.refuseOpen(id)
      const items = await this.items.findMany({ where: { orderId: id } })
      // One without a variant is not sold any more.
      await this.stock.change(
        items.flatMap(({ variantId, quantity }) => (variantId === null ? [] : [{ variantId, by: quantity }])),
      )
      if (order.voucherId !== null) {
        const { usesLeft } = this.vouchers.table
        await this.vouchers.update(order.voucherId, { usesLeft: sql`${usesLeft} + 1` })
      }
      return this.enter(id, 'CANCELLED')
    })
  }

  /** For an admin. Only an order that is PAID. */
  async ship(id: string): Promise<Order> {
    await this.get(id)
    return this.orders.transaction(async () => {
      const { status } = await this.orders.getById(id, { lock: 'update' })
      if (status !== 'PAID') throw conflict('WRONG_STATE', 'Only an order that is paid can be shipped')
      return this.enter(id, 'SHIPPED')
    })
  }

  private async enter(orderId: string, status: OrderStatus): Promise<Order> {
    await this.orders.update(orderId, { status })
    await this.events.insert({ orderId, status })
    return this.get(orderId)
  }

  private list(
    whose: { userId?: string },
    args: OrderArgs,
    order: SortOrder<{ placedAt: Date }>,
  ): Promise<Page<Order>> {
    const where = { ...whose, ...(args.status ? { status: { in: [...args.status] } } : {}) }
    return page<Order>(
      args,
      order,
      async (after, limit) => {
        const rows = await this.orders.findMany({
          where: { ...where, RAW: (table) => after(table.placedAt, table.id) },
          with: whole,
          orderBy: { placedAt: order.direction, id: order.direction },
          limit,
        })
        return rows.map(view)
      },
      () => this.orders.count(where),
    )
  }
}

type Row = typeof orders.$inferSelect & {
  items: typeof import('./schema.js').orderItems.$inferSelect[]
  events: typeof import('./schema.js').orderEvents.$inferSelect[]
  payments: typeof import('./schema.js').payments.$inferSelect[]
  customer: { id: string; name: string; email: string }
}

/** The names are those of the type Order in the schema. `productId` of an item is for a loader. */
function view({ items, events, payments, customer, userId, voucherId, ...order }: Row) {
  return {
    ...order,
    customer,
    history: events.map(({ status, at }) => ({ status, at })),
    items: items.map(({ id, name, options, quantity, unitPrice, productId }) => ({
      id,
      name,
      options,
      quantity,
      unitPrice,
      total: unitPrice * quantity,
      productId,
    })),
    payment: payments[0] ?? null,
  }
}
export type Order = ReturnType<typeof view>
