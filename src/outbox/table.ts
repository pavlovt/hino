import { bigint, boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The outbox's table, for the application's `schema.ts`: `export const outboxMessages =
 * outboxTable()`. Drizzle Kit then writes its migration like that of any other table. A row is
 * a message that is not sent yet: it is deleted once it is. Two applications that share a
 * database need a table each, so give the second a name of its own.
 */
export function outboxTable(name = 'outbox_messages') {
  return pgTable(
    name,
    {
      /** The order of writing. It says nothing about which transaction committed first. */
      id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
      /** The id the consumer sees. */
      messageId: text('message_id').notNull(),
      /** `job`, `emit` or `broadcast`. */
      kind: text().notNull(),
      /** The queue or the event. */
      name: text().notNull(),
      /** JSON as text, for `jsonb` changes what it is given. NULL is `undefined`. */
      payload: text(),
      /** JSON: what the queue is told with the job, and the trace. */
      options: text().notNull(),
      /** How many times a relay has taken the message. */
      attempts: integer().notNull().default(0),
      /** Whether one has, as a column of its own for the index. */
      tried: boolean().notNull().default(false),
      createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      /** When a relay may take it. One that has taken it moves this on, for as long as it may work. */
      dueAt: timestamp('due_at', { withTimezone: true }).notNull().defaultNow(),
    },
    // How messages are looked up, and the order in which they are taken.
    (table) => [
      index(`${name}_kind_tried_due_at_id_index`).on(table.kind, table.tried, table.dueAt, table.id),
    ],
  )
}

export type OutboxTable = ReturnType<typeof outboxTable>
