import { Injectable, inject } from 'hinojs'
import { EventBus, OnEvent } from 'hinojs/events'
import { Sockets } from 'hinojs/ws'
import { type TicketChange, TicketChanged } from '../tickets/tickets.service.js'
import { FeedEntryAdded } from './feed.js'
import { TicketSocket } from './ticket.socket.js'

/** Takes what happened to a ticket to the open pages. */
@Injectable()
export class LiveUpdates {
  private rooms = inject(Sockets).of(TicketSocket, 'follow')
  private bus = inject(EventBus)

  // An `emit`, so this runs once, on the instance that made the change. The room reaches the sockets of
  // all instances by itself: from a listener of a broadcast, each message would come once for each.
  @OnEvent(TicketChanged)
  async tell({ kind, id, subject, comment }: TicketChange) {
    const room = this.rooms.room(String(id))
    if (comment) await room.send('comment', comment)
    if (kind === 'closed') await room.send('closed', undefined)
    await this.bus.broadcast(FeedEntryAdded, { kind, id, subject })
  }
}
