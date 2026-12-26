import { sql } from 'drizzle-orm'
import { Injectable, inject, Logger } from 'hinojs'
import { Cron } from 'hinojs/schedule'
import { SessionService } from '../accounts/sessions.service.js'
import { messages } from '../messages.js'
import { comments } from '../schema.js'
import { TicketService } from './tickets.service.js'

const DAYS = 14

/** The last word is not the customer's. A ticket that nobody answered waits for us, however old it is. */
const answered = (ticket: { id: unknown; userId: unknown }) => sql`${ticket.userId} <> (
  select ${comments.userId} from ${comments}
  where ${comments.ticketId} = ${ticket.id} order by ${comments.id} desc limit 1)`

@Injectable()
export class StaleTickets {
  private tickets = inject(TicketService)
  private sessions = inject(SessionService)
  private log = inject(Logger)

  /** `lock`: every instance has the timer, and the one that takes the lock does the work. */
  @Cron('0 * * * *', { lock: true })
  async close() {
    const limit = new Date(Date.now() - DAYS * 86_400_000)
    const still = ({ updatedAt }: { updatedAt: Date }) => updatedAt < limit
    const stale = await this.tickets.findMany({
      columns: { id: true },
      where: { status: 'open', updatedAt: { lt: limit }, RAW: answered },
      with: { user: { columns: { language: true } } },
      limit: 500, // the rest in an hour
    })
    let closed = 0
    for (const { id, user } of stale) {
      // No request, so no Accept-Language: the one that the customer had at the last sign-in.
      const text = messages.translator(user.language).t('ticket.stale', { days: DAYS })
      if (await this.tickets.close(id, { text, still })) closed++
    }
    if (closed > 0) this.log.info('Stale tickets closed', { closed })
  }

  @Cron('30 3 * * *', { lock: true })
  async dropSessions() {
    await this.sessions.dropExpired()
  }
}
