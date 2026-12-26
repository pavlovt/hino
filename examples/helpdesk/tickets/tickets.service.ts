import { ConflictException, Injectable, inject } from 'hinojs'
import { createEvent, EventBus } from 'hinojs/events'
import { Repository } from '../database.js'
import { AttachmentService, type Kept } from './attachments.service.js'
import type { Comment } from './contract.js'

/** What happened to a ticket. The folder live/ listens; this one knows nothing of sockets. */
export interface TicketChange {
  kind: 'opened' | 'commented' | 'closed'
  id: number
  subject: string
  comment?: Comment
}
export const TicketChanged = createEvent<TicketChange>('ticket.changed')

/** Without `userId` it is the helpdesk itself that writes. */
type NewComment = { userId?: string; text: string; files?: File[] }

@Injectable()
class Comments extends Repository('comments') {}

@Injectable()
export class TicketService extends Repository('tickets') {
  private comments = inject(Comments)
  private attachments = inject(AttachmentService)
  private bus = inject(EventBus)

  /** The ticket with all that was written, or `undefined`. */
  async whole(id: number) {
    const ticket = await this.findFirst({
      where: { id },
      with: {
        comments: {
          orderBy: { id: 'asc' },
          with: { user: { columns: { name: true } }, attachments: { columns: { commentId: false } } },
        },
      },
    })
    return ticket && { ...ticket, comments: ticket.comments.map(shown) }
  }

  open({
    userId,
    subject,
    text,
    files = [],
  }: {
    userId: string
    subject: string
    text: string
    files?: File[]
  }) {
    return this.attachments.keep(files, (kept) =>
      this.transaction(async () => {
        const ticket = await this.insert({ userId, subject })
        await this.write(ticket.id, { userId, text }, kept)
        this.announce({ kind: 'opened', id: ticket.id, subject })
        return ticket
      }),
    )
  }

  comment(id: number, { files = [], ...comment }: NewComment) {
    return this.attachments.keep(files, (kept) =>
      this.transaction(async () => {
        // With the lock, a ticket cannot be closed between this look and the comment.
        const ticket = await this.getById(id, { lock: 'update' })
        if (ticket.status === 'closed') throw new ConflictException('The ticket is closed')
        await this.update(id, { updatedAt: new Date() })
        const written = await this.write(id, comment, kept)
        this.announce({ kind: 'commented', id, subject: ticket.subject, comment: written })
        return written
      }),
    )
  }

  /** Closes the ticket, if `still` holds once nobody else can change it. Twice is the same as once. */
  close(id: number, last?: { text: string; still: (ticket: { updatedAt: Date }) => boolean }) {
    return this.transaction(async () => {
      const ticket = await this.getById(id, { lock: 'update' })
      if (ticket.status === 'closed' || (last && !last.still(ticket))) return false
      if (last) await this.write(id, { text: last.text }, [])
      await this.update(id, { status: 'closed', updatedAt: new Date() })
      this.announce({ kind: 'closed', id, subject: ticket.subject })
      return true
    })
  }

  private async write(ticketId: number, { userId, text }: NewComment, kept: Kept[]) {
    const { id } = await this.comments.insert({ ticketId, text, ...(userId && { userId }) })
    await this.attachments.insertMany(kept.map((file) => ({ ...file, commentId: id })))
    const comment = await this.comments.findOrThrow({
      where: { id },
      with: { user: { columns: { name: true } }, attachments: { columns: { commentId: false } } },
    })
    return shown(comment)
  }

  /** After the commit. Lost if the process dies right then, which is fine: a page reads the database. */
  private announce(change: TicketChange) {
    this.afterCommit(() => this.bus.emit(TicketChanged, change))
  }
}

type Row = Omit<Comment, 'author' | 'at'> & { at: Date; user: { name: string } | null }
const shown = ({ id, user, text, at, attachments }: Row): Comment => ({
  id,
  author: user?.name ?? null,
  text,
  at: at.toISOString(),
  attachments: attachments.map(({ id, name, size }) => ({ id, name, size })),
})
