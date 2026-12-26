import { Injectable, inject, NotFoundException } from 'hinojs'
import type { Context } from 'hono'
import { Access, type OrderAction } from '../access.js'
import { OrderService } from './orders.service.js'

/** The one way from the `:id` of a request to an order: loaded and asked about, so no route forgets. */
@Injectable()
export class OrderAccess {
  private orders = inject(OrderService)
  private access = inject(Access)

  async find(c: Context, id: number, action: OrderAction) {
    const order = await this.orders.whole(id)
    const may = await this.access.of(c)
    // The same 404 for "not yours" as for "not there": a 403 would tell how many orders the shop has.
    if (!order || !may.can('order', action, order)) throw new NotFoundException('No such order')
    return order
  }
}
