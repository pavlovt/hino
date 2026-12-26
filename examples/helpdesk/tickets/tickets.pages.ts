// The pages. A form is a body with a schema, like JSON, and is answered with a redirect.
import { BodyLimit, Controller, Get, type Input, inject, NotFoundException, Post, Render } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller, Permission } from '../access.js'
import { TicketFeed } from '../live/feed.js'
import { AttachmentService } from './attachments.service.js'
import { byId, status, subject, text } from './contract.js'
import { TicketAccess } from './ticket-access.js'
import { TicketService } from './tickets.service.js'

const MiB = 1024 * 1024
const files = z
  .array(z.file().max(5 * MiB))
  .max(3)
  .optional()
const FORM = 16 * MiB // three files, and the rest of the form

const list = { query: z.object({ status: status.default('open'), cursor: z.string().max(500).optional() }) }
const open = { body: z.object({ subject, text, files }) }
const comment = { ...byId, body: z.object({ text, files }) }
const download = { params: byId.params.extend({ file: z.uuid() }) }

@Controller()
export class TicketPages {
  private tickets = inject(TicketService)
  private access = inject(TicketAccess)
  private attachments = inject(AttachmentService)
  private feed = inject(TicketFeed)

  @Permission('ticket', 'read')
  @Get('', list)
  @Render('tickets')
  async list({ query }: Input<typeof list>, c: Context) {
    const { id, role } = Caller.get(c)
    // Taken before the list is read: a change in between is then shown twice, and not never.
    const lastEventId = this.feed.log.lastId
    const page = await this.tickets.paginate({
      // The rule is in the query. To ask about each row would read everybody's.
      where: { status: query.status, ...(role === 'customer' && { userId: id }) },
      cursor: query.cursor,
      direction: 'desc',
      limit: 20,
    })
    return { ...page, status: query.status, lastEventId, staff: role === 'staff' }
  }

  @Permission('ticket', 'open')
  @Post('tickets', open)
  @BodyLimit(FORM)
  async open({ body }: Input<typeof open>, c: Context) {
    const { id } = await this.tickets.open({ ...body, userId: Caller.get(c).id })
    return c.redirect(`/tickets/${id}`, 303)
  }

  @Permission('ticket', 'read')
  @Get('tickets/:id', byId)
  @Render('ticket')
  async show({ params }: Input<typeof byId>, c: Context) {
    return { ticket: await this.access.find(c, params.id, 'read') }
  }

  @Permission('ticket', 'comment')
  @Post('tickets/:id/comments', comment)
  @BodyLimit(FORM)
  async comment({ params, body }: Input<typeof comment>, c: Context) {
    await this.access.find(c, params.id, 'comment')
    await this.tickets.comment(params.id, { ...body, userId: Caller.get(c).id })
    return c.redirect(`/tickets/${params.id}`, 303)
  }

  @Permission('ticket', 'close')
  @Post('tickets/:id/close', byId)
  async close({ params }: Input<typeof byId>, c: Context) {
    await this.access.find(c, params.id, 'close')
    await this.tickets.close(params.id)
    return c.redirect(`/tickets/${params.id}`, 303)
  }

  @Permission('ticket', 'read')
  @Get('tickets/:id/files/:file', download)
  async download({ params }: Input<typeof download>, c: Context) {
    const ticket = await this.access.find(c, params.id, 'read')
    // Only a file of this ticket. The id of one from another ticket finds nothing.
    const mine = ticket.comments
      .flatMap(({ attachments }) => attachments)
      .find(({ id }) => id === params.file)
    const row = mine && (await this.attachments.findById(mine.id))
    const file = row && (await this.attachments.open(row.key))
    if (!file) throw new NotFoundException('There is no such file')
    const name = encodeURIComponent(row.name).replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16)}`,
    )
    return c.body(file.stream, 200, {
      'content-type': file.contentType,
      'content-length': String(file.size),
      // To be saved, and not opened as a page of this site.
      'content-disposition': `attachment; filename*=UTF-8''${name}`,
      'x-content-type-options': 'nosniff',
    })
  }
}
