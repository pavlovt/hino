import { EventLog, Injectable } from 'hinojs'
import { createEvent, OnEvent } from 'hinojs/events'

export interface FeedEntry {
  kind: 'opened' | 'commented' | 'closed'
  id: number
  subject: string
}
export const FeedEntryAdded = createEvent<FeedEntry>('feed.entry')

/**
 * The last changes, for the list of the staff. Each instance has a log of its own, with ids of its own:
 * a browser that comes back to another instance gets a 410, and live.js then loads the page again.
 */
@Injectable()
export class TicketFeed {
  readonly log = new EventLog<FeedEntry>({ size: 500 })

  // Broadcast, so it runs on every instance.
  @OnEvent(FeedEntryAdded)
  add(entry: FeedEntry) {
    this.log.add(entry)
  }
}
