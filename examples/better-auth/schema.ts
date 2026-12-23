// The application's own tables, and the relations of all the tables. better-auth's four
// tables are in auth-schema.ts, which its CLI writes. Drizzle Kit loads this file by itself to
// write migrations, so it must not import hino, a service or a path alias.
import { defineRelations } from 'drizzle-orm'
import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { account, authRelations, session, user, verification } from './auth-schema.js'

export { account, session, user, verification }

export const notes = pgTable(
  'notes',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    // better-auth makes a user's id, and it is text.
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    text: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notes_user_id_idx').on(table.userId)],
)

// The application's relations first, then better-auth's part, which has `session.user`: the
// relation it needs to read a session and its user in one query.
export const relations = {
  ...defineRelations({ user, session, account, verification, notes }, (r) => ({
    notes: { author: r.one.user({ from: r.notes.userId, to: r.user.id }) },
  })),
  ...authRelations,
}
