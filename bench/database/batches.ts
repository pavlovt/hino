// How large a batch is worth it: insertMany(), batches(), and the messages of one transaction in the outbox.
// CPU time for each row, of this process and of PostgreSQL, in alternating runs.
//
//   $env:POSTGRES_URL = 'postgres://...'; pnpm exec tsx bench/database/batches.ts
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createApp, Injectable } from '../../src/index.js'
import { outboxTable } from '../../src/outbox/index.js'
import { backend, compare, own } from './measure.js'

const events = pgTable(
  'events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer('customer_id').notNull(),
    name: text().notNull(),
    amount: integer().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [index().on(table.customerId)],
)
const messages = outboxTable()
const relations = defineRelations({ events, messages })
const { url, end } = await own('hino_bench_batches')
const pool = new pg.Pool({ connectionString: url, max: 1 })
await pool.query(`create table events (id integer primary key generated always as identity,
    customer_id integer not null, name text not null, amount integer not null, created_at timestamptz not null);
  create index on events (customer_id);
  create table outbox_messages (id bigint primary key generated always as identity, message_id text not null,
    kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried boolean not null default false,
    created_at timestamptz not null default now(), due_at timestamptz not null default now());
  create index on outbox_messages (kind, tried, due_at, id)`)
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client: pool, relations }))
@Injectable()
class Events extends Repository('events') {}
const app = await createApp({ logger: false, providers: [Database, Events] })
const repository = app.get(Events)
const database = app.get(Database)
const server = () => backend(pool)

const ROWS = 10_000
const at = new Date()
const values = Array.from({ length: ROWS }, (_, n) => ({
  customerId: n % 100,
  name: `event ${n}`,
  amount: n,
  createdAt: at,
}))
const chunks = <T>(all: T[], size: number) =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, n) => all.slice(n * size, (n + 1) * size))
/** The same rows in parts of each size, in one transaction, which ends with an empty table again. */
const parts = <T>(sizes: number[], all: T[], insert: (part: T[]) => Promise<unknown>, table: string) =>
  Object.fromEntries(
    sizes.map((size) => [
      `${size} rows`,
      async () => {
        await database.transaction(async () => {
          for (const part of chunks(all, size)) await insert(part)
        })
        await pool.query(`truncate ${table}`)
      },
    ]),
  )
const options = { runs: 5, times: 2, per: ROWS, server }
await compare(
  'insertMany(), CPU us for a row',
  parts([10, 100, 500, 1000, 5000, 10000], values, (part) => repository.insertMany(part), 'events'),
  options,
)
const rows = Array.from({ length: ROWS }, (_, n) => ({
  messageId: `message-${n}`,
  kind: 'job',
  name: 'mails',
  payload: '{"orderId":1}',
  options: '{"attempts":3,"backoff":1000}',
}))
await compare(
  'The messages of one transaction, CPU us for a message',
  parts(
    [100, 1000, 5000, 10000],
    rows,
    (part) => database.db.insert(messages).values(part),
    'outbox_messages',
  ),
  options,
)

await repository.insertMany(values)
await pool.query('vacuum analyze events')
await compare(
  'batches(), CPU us for a row',
  Object.fromEntries(
    [50, 100, 500, 1000, 5000, 10000].map((size) => [
      `size ${size}`,
      async () => {
        for await (const _ of repository.batches({ size }));
      },
    ]),
  ),
  options,
)
await pool.end()
await end()
