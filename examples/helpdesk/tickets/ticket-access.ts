import { Injectable, inject, NotFoundException } from 'hinojs'
import type { Context } from 'hono'
import { Access, type TicketAction } from '../access.js'
import { TicketService } from './tickets.service.js'

/** The one way from the `:id` of a request to a ticket: loaded and asked about, so no route forgets. */
@Injectable()
export class TicketAccess {
  private tickets = inject(TicketService)
  private access = inject(Access)

  async find(c: Context, id: number, action: TicketAction) {
    const ticket = await this.tickets.whole(id)
    const may = await this.access.of(c)
    // The same 404 for "not yours" as for "not there": a 403 would say that there is one.
    if (!ticket || !may.can('ticket', action, ticket)) throw new NotFoundException(`There is no ticket ${id}`)
    return ticket
  }
}
