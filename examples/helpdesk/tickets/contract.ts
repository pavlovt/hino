// What a ticket looks like from outside: for the pages, the JSON API, the socket and an agent.
import { z } from 'zod'

export const byId = {
  params: z.object({ id: z.coerce.number().int().min(1).describe('The number of the ticket') }),
}

const written = (max: number) => z.string().trim().min(1).max(max)
export const subject = written(200).describe('What it is about, in one line')
export const text = written(10_000).describe('Plain text')

export const status = z.enum(['open', 'closed'])
export const Summary = z.object({ id: z.number(), subject: z.string(), status, updatedAt: z.iso.datetime() })
export const Comment = z.object({
  id: z.number(),
  author: z.string().nullable().describe('Null for the helpdesk itself'),
  text: z.string(),
  at: z.iso.datetime(),
  attachments: z.array(z.object({ id: z.uuid(), name: z.string(), size: z.number() })),
})
export const Ticket = Summary.extend({ comments: z.array(Comment) })
export type Comment = z.infer<typeof Comment>
