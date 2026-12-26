/**
 * MCP: let an AI agent call routes as tools, read them as resources and use prompts, over the
 * Model Context Protocol, with the same guards.
 *
 * Guide: docs/mcp.md
 *
 * Not like Nest: Nest has nothing for this, so there is no habit to unlearn. A tool is not a
 * new kind of handler: `@Tool()` goes on a route, and a tool call is a request to that
 * route. Its guards, schemas and errors are the ones the route already has, so do not
 * write a second handler, a second schema or a second permission check for the agent.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  createContextKey,
  Delete,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  UnauthorizedException,
  UseGuards,
} from 'hinojs'
import { mcp, Prompt, Resource, Tool } from 'hinojs/mcp'
import type { Context } from 'hono'
import { z } from 'zod'

interface Ticket {
  id: number
  subject: string
  status: 'open' | 'closed'
  comments: Array<{ by: string; text: string }>
}

@Injectable()
export class Tickets {
  private list: Ticket[] = [
    { id: 1, subject: 'Cannot sign in', status: 'open', comments: [] },
    { id: 2, subject: 'Invoice is wrong', status: 'closed', comments: [] },
  ]

  search(status?: Ticket['status']) {
    return status ? this.list.filter((ticket) => ticket.status === status) : this.list
  }

  find(id: number) {
    const ticket = this.list.find((candidate) => candidate.id === id)
    if (!ticket) throw new NotFoundException(`There is no ticket ${id}`)
    return ticket
  }

  remove(id: number) {
    this.list = this.list.filter((ticket) => ticket.id !== id)
  }
}

/** Who is calling. A real app checks a session or a token here. */
@Injectable()
export class Staff {
  private byToken = new Map([['token-of-ada', 'ada']])

  named(token: string | undefined) {
    return token ? this.byToken.get(token) : undefined
  }
}

export const CurrentStaff = createContextKey<string>('staff')

export class StaffGuard implements CanActivate {
  private staff = inject(Staff)

  canActivate(context: ExecutionContext) {
    const name = this.staff.named(context.c.req.header('authorization')?.replace(/^Bearer /, ''))
    if (!name) throw new UnauthorizedException('Sign in as staff')
    CurrentStaff.set(context.c, name)
    return true
  }
}

const ticket = z.object({
  id: z.number(),
  subject: z.string(),
  status: z.enum(['open', 'closed']),
  comments: z.array(z.object({ by: z.string(), text: z.string() })),
})

// `.describe()` is what the model reads about an argument.
const search = {
  query: z.object({ status: z.enum(['open', 'closed']).optional().describe('Leave out for all tickets') }),
  response: z.array(ticket.pick({ id: true, subject: true, status: true })),
}
const byId = {
  params: z.object({ id: z.coerce.number().int().describe('The ticket number') }),
  response: ticket,
}
const comment = {
  params: byId.params,
  body: z.object({ text: z.string().min(1).describe('The comment, as plain text') }),
  response: ticket,
}

@Controller('tickets')
export class TicketController {
  private tickets = inject(Tickets)

  @Get('', search)
  @Tool({ description: 'Lists support tickets: number, subject and status. Use it to find a ticket number.' })
  search({ query }: Input<typeof search>) {
    return this.tickets.search(query.status)
  }

  @Get(':id', byId)
  @Tool({
    name: 'get_ticket',
    title: 'Read a ticket',
    description: 'One support ticket with its comments.',
    // What a client may rely on before it calls: nothing is changed.
    annotations: { readOnlyHint: true },
  })
  // The same route as something to read: a client attaches it to the conversation.
  @Resource({ uri: 'desk://tickets/{id}', description: 'One support ticket', mimeType: 'application/json' })
  get({ params }: Input<typeof byId>) {
    return this.tickets.find(params.id)
  }

  // The path parameter and the body are one object of arguments for the agent: { id, text }.
  @Post(':id/comments', comment)
  @UseGuards(StaffGuard)
  @Tool({ name: 'add_comment', description: 'Adds a comment to a ticket, signed by the caller. Staff only.' })
  comment({ params, body }: Input<typeof comment>, c: Context) {
    const found = this.tickets.find(params.id)
    found.comments.push({ by: CurrentStaff.get(c), text: body.text })
    return found
  }

  // A ready question that a person picks in the client. Its arguments are strings in MCP.
  @Post(':id/reply-draft', { params: byId.params })
  @Prompt({ name: 'reply', description: 'Drafts a reply to a ticket' })
  reply({ params }: Input<{ params: typeof byId.params }>) {
    const { subject } = this.tickets.find(params.id)
    return `Write a short, polite reply to ticket ${params.id}: ${subject}`
  }

  // No @Tool(): a route is a tool only when it says so. An agent cannot delete a ticket.
  @Delete(':id', { params: byId.params })
  @UseGuards(StaffGuard)
  remove({ params }: { params: { id: number } }) {
    this.tickets.remove(params.id)
  }
}

export const options = {
  controllers: [TicketController],
  plugins: [
    mcp({
      // Browsers may call from these pages only; a client outside a browser sends no Origin.
      allowedOrigins: ['https://desk.example.com'],
      name: 'support-desk',
      version: '1.0.0',
      instructions: 'Tools for the support desk. Find a ticket number with ticket_search before the others.',
    }),
  ],
} satisfies AppOptions

export const buildApp = () => createApp(options)
