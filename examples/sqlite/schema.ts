// The tables, and nothing else from the application. Drizzle Kit loads this file by itself to
// write migrations, without the application's tsconfig.json, so it imports no service and no path
// alias. `hinojs/outbox` is an installed package for it, like `drizzle-orm`.
import { defineRelations } from 'drizzle-orm'
import { integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { sqliteOutboxTable } from 'hinojs/outbox'

export const workshops = sqliteTable('workshops', {
  id: integer().primaryKey({ autoIncrement: true }),
  title: text().notNull(),
  seats: integer().notNull(),
  // One more with each edit, so that two edits cannot undo each other.
  version: integer().notNull().default(0),
})

export const bookings = sqliteTable(
  'bookings',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    workshopId: integer('workshop_id')
      .notNull()
      .references(() => workshops.id),
    email: text().notNull(),
    // Written by the consumer of the confirmation.
    confirmedAt: integer('confirmed_at', { mode: 'timestamp_ms' }),
  },
  // One seat for each address. databaseErrors() knows it by this name.
  (t) => [unique('bookings_workshop_email').on(t.workshopId, t.email)],
)

// The messages that are not sent yet. The columns are Hino's; the migration is this app's.
export const outboxMessages = sqliteOutboxTable()

export const relations = defineRelations({ workshops, bookings, outboxMessages })
