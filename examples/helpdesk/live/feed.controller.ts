import { Controller, Get, type Input, inject, Sse } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller, Permission, permits } from '../access.js'
import { SessionService } from '../accounts/sessions.service.js'
import { TicketFeed } from './feed.js'

const resume = {
  headers: z.object({ 'last-event-id': z.string().optional() }),
  // For the first connection of an EventSource, which cannot set a header.
  query: z.object({ lastEventId: z.string().optional() }),
  response: z.object({ kind: z.string(), id: z.number(), subject: z.string() }),
}

@Controller('api/feed')
export class FeedController {
  private feed = inject(TicketFeed)
  private sessions = inject(SessionService)

  @Permission('feed', 'watch')
  @Get('', resume)
  @Sse()
  async *follow({ headers, query, signal }: Input<typeof resume>, c: Context) {
    const { sessionId } = Caller.get(c)
    const from = headers['last-event-id'] || query.lastEventId
    for await (const event of this.feed.log.read(from, signal)) {
      // The guards ran once, when it was opened. The log also gives an id every 15 seconds, so whoever
      // signs out, or is no longer of the staff, is noticed by then on a quiet day too.
      const user = await this.sessions.userNow(sessionId)
      if (!user || !permits(user)({ resource: 'feed', action: 'watch' })) return
      yield event
    }
  }
}
