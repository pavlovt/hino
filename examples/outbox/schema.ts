// The tables, and nothing else from the application. Drizzle Kit loads this file by itself to
// write migrations, without the application's tsconfig.json, so it imports no service and no path
// alias. `hinojs/outbox` is an installed package for it, like `drizzle-orm`.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { outboxTable } from 'hinojs/outbox'

export const orders = pgTable('orders', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull(),
  sku: text().notNull(),
})

export const receipts = pgTable('receipts', {
  orderId: integer('order_id')
    .primaryKey()
    .references(() => orders.id),
  text: text().notNull(),
})

// The messages that are not sent yet. The columns are Hino's; the migration is this app's.
export const outboxMessages = outboxTable()

// The messages that a consumer has done, so that it knows one that comes a second time.
export const handledMessages = pgTable('handled_messages', {
  id: text().primaryKey(),
  handledAt: timestamp('handled_at', { withTimezone: true }).notNull().defaultNow(),
})

export const relations = defineRelations({ orders, receipts, outboxMessages, handledMessages })
