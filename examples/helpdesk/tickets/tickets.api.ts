// The same tickets as JSON, for a program, and with @Tool() for an AI agent. A tool call is a request
// to its route, so there is no second check for agents, and none to forget.
import { Controller, Get, HttpCode, type Input, inject, Post } from 'hinojs'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { Resource, Tool } from 'hinojs/mcp'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller, Permission } from '../access.js'
import { byId, Comment, Summary, status, subject, Ticket, text } from './contract.js'
import { TicketAccess } from './ticket-access.js'
import { TicketService } from './tickets.service.js'

const search = {
  query: pageQuery({ default: 20, max: 100 }).extend({
    status: status.optional().describe('Leave out for open and closed ones'),
  }),
  response: pageOf(Summary),
}
const show = { ...byId, response: Ticket }
const open = { body: z.object({ subject, text }), response: Summary }
const comment = { ...byId, body: z.object({ text }), response: Comment }

const dated = <T extends { updatedAt: Date }>(ticket: T) => ({
  ...ticket,
  updatedAt: ticket.updatedAt.toISOString(),
})

@Controller('api/tickets')
export class TicketApi {
  private tickets = inject(TicketService)
  private access = inject(TicketAccess)

  @Permission('ticket', 'read')
  @Get('', search)
  @Tool({ name: 'search_tickets', description: 'Lists tickets, the newest first. Use it to find a number.' })
  async search({ query: { status, ...page } }: Input<typeof search>, c: Context) {
    const { id, role } = Caller.get(c)
    const where = { ...(status && { status }), ...(role === 'customer' && { userId: id }) }
    const found = await this.tickets.paginate({ ...page, where, direction: 'desc' })
    return { ...found, items: found.items.map(dated) }
  }

  @Permission('ticket', 'read')
  @Get(':id', show)
  @Tool({ name: 'get_ticket', description: 'One ticket with everything that was written in it.' })
  @Resource({ uri: 'helpdesk://tickets/{id}', description: 'One ticket with its comments' })
  async show({ params }: Input<typeof show>, c: Context) {
    return dated(await this.access.find(c, params.id, 'read'))
  }

  // No @Tool(): an agent works on the tickets of people, and opens none.
  @Permission('ticket', 'open')
  @Post('', open)
  async open({ body }: Input<typeof open>, c: Context) {
    return dated(await this.tickets.open({ ...body, userId: Caller.get(c).id }))
  }

  @Permission('ticket', 'comment')
  @Post(':id/comments', comment)
  @Tool({
    name: 'add_comment',
    description: 'Writes in a ticket, in your name. The customer reads it at once.',
  })
  async comment({ params, body }: Input<typeof comment>, c: Context) {
    await this.access.find(c, params.id, 'comment')
    return this.tickets.comment(params.id, { ...body, userId: Caller.get(c).id })
  }

  @Permission('ticket', 'close')
  @Post(':id/close', byId)
  @HttpCode(204)
  @Tool({ name: 'close_ticket', description: 'Closes a ticket. Nobody can write in it afterwards.' })
  async close({ params }: Input<typeof byId>, c: Context) {
    await this.access.find(c, params.id, 'close')
    await this.tickets.close(params.id)
  }
}
