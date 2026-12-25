// The tables, a queue that a test can break, and a log, for the tests of hinojs/outbox.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import type { LoggerLike } from '../../src/index.js'
import { outboxTable } from '../../src/outbox/index.js'
import { type AdapterJob, memoryQueue, type QueueAdapter, type StoreOptions } from '../../src/queue/index.js'

export const orders = pgTable('orders', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  sku: text().notNull(),
})
/** What a consumer has done, by the message's id. */
export const handled = pgTable('handled', { id: text().primaryKey() })
export const outboxMessages = outboxTable()
export const relations = defineRelations({ orders, handled, outboxMessages })

/** The tables as SQL; that a migration has the same is examples/outbox. */
export const dropTables = 'drop table if exists orders, handled, outbox_messages'
export const createTables = `
  create table orders (id integer primary key generated always as identity, sku text not null);
  create table handled (id text primary key);
  create table outbox_messages (id bigint primary key generated always as identity, message_id text not null,
    kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried boolean not null default false,
    created_at timestamptz not null default now(),
    due_at timestamptz not null default now());
  create index outbox_messages_kind_tried_due_at_id_index on outbox_messages (kind, tried, due_at, id);
`

export interface Added {
  queue: string
  payload: any
  options: StoreOptions
}

/** A queue that keeps what it was given, and does what `answer` does. */
export function spyQueue(answer: (job: Added) => unknown = () => {}) {
  const added: Added[] = []
  const inner = memoryQueue()
  const adapter: QueueAdapter = {
    name: 'spy',
    async add(queue, payload, options) {
      added.push({ queue, payload, options })
      await answer({ queue, payload, options })
      return inner.add(queue, payload, options)
    },
    consume: (queue, options, handler: (job: AdapterJob) => Promise<void>) =>
      inner.consume(queue, options, handler),
    check: inner.check,
    close: () => inner.close(),
  }
  return { adapter, added, inner, idle: () => inner.idle() }
}

export interface Line {
  level: string
  message: string
  fields: Record<string, any>
}

export function memoryLog() {
  const lines: Line[] = []
  const write = (level: string) => (message: string, fields?: Record<string, unknown>) =>
    void lines.push({ level, message, fields: fields ?? {} })
  const logger: LoggerLike = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
  }
  return { logger, lines, of: (text: string) => lines.filter((line) => line.message.includes(text)) }
}

/** A promise that the test resolves by hand. */
export function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}
