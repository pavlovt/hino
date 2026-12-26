// The tables, and nothing else from the application. Drizzle Kit loads this file by itself to
// write migrations, so it imports no service.
import { defineRelations } from 'drizzle-orm'
import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

const moment = (name: string) => timestamp(name, { withTimezone: true }).notNull()

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique('users_email_unique'),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text({ enum: ['customer', 'staff'] })
    .notNull()
    .default('customer'),
  // For what is written to them when they are not there to say it: see tickets/stale.ts.
  language: text().notNull().default('en'),
})

export const sessions = pgTable('sessions', {
  id: text().primaryKey(), // a hash: who reads this table can sign in as nobody
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text({ enum: ['browser', 'agent'] }).notNull(),
  expiresAt: moment('expires_at'),
})

export const tickets = pgTable(
  'tickets',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    subject: text().notNull(),
    status: text({ enum: ['open', 'closed'] })
      .notNull()
      .default('open'),
    updatedAt: moment('updated_at').defaultNow(),
  },
  (t) => [index('tickets_user').on(t.userId, t.id), index('tickets_status').on(t.status, t.updatedAt)],
)

export const comments = pgTable(
  'comments',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    ticketId: integer('ticket_id')
      .notNull()
      .references(() => tickets.id),
    userId: uuid('user_id').references(() => users.id), // null: the helpdesk itself
    text: text().notNull(),
    at: moment('at').defaultNow(),
  },
  (t) => [index('comments_ticket').on(t.ticketId, t.id)],
)

export const attachments = pgTable(
  'attachments',
  {
    id: uuid().primaryKey().defaultRandom(),
    commentId: integer('comment_id')
      .notNull()
      .references(() => comments.id),
    key: text().notNull(), // in the storage
    name: text().notNull(), // what the sender calls it, only to be shown
    size: integer().notNull(),
  },
  (t) => [index('attachments_comment').on(t.commentId)],
)

export const relations = defineRelations({ users, sessions, tickets, comments, attachments }, (r) => ({
  sessions: { user: r.one.users({ from: r.sessions.userId, to: r.users.id, optional: false }) },
  tickets: {
    user: r.one.users({ from: r.tickets.userId, to: r.users.id, optional: false }),
    comments: r.many.comments({ from: r.tickets.id, to: r.comments.ticketId }),
  },
  comments: {
    user: r.one.users({ from: r.comments.userId, to: r.users.id }),
    attachments: r.many.attachments({ from: r.comments.id, to: r.attachments.commentId }),
  },
}))
