import { Controller, type Input, inject } from 'hinojs'
import { type Connection, type Handlers, Socket } from 'hinojs/ws'
import { z } from 'zod'
import { Permission } from '../access.js'
import { byId, Comment, status } from '../tickets/contract.js'
import { TicketAccess } from '../tickets/ticket-access.js'

const live = {
  ...byId,
  receive: { typing: z.undefined() },
  send: {
    /** What the page has to have. One that has something else was away when it changed. */
    state: z.object({ status, lastComment: z.number() }),
    comment: Comment,
    typing: z.undefined(),
    closed: z.undefined(),
  },
}

/** A room for each ticket. To write in one is a request like any other: a socket only tells. */
@Controller('tickets')
export class TicketSocket {
  private access = inject(TicketAccess)

  @Permission('ticket', 'read')
  @Socket(':id/live', live)
  async follow(
    { params }: Input<typeof live>,
    socket: Connection<typeof live>,
  ): Promise<Handlers<typeof live>> {
    await this.access.find(socket.c, params.id, 'read')
    const room = String(params.id)
    socket.join(room)
    // Read again after joining: what comes in between is then in the state, or in the room.
    const ticket = await this.access.find(socket.c, params.id, 'read')
    await socket.send('state', { status: ticket.status, lastComment: ticket.comments.at(-1)?.id ?? 0 })
    return { typing: () => socket.room(room).except(socket).send('typing', undefined) }
  }
}
