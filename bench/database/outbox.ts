// The outbox: the time from the commit to the delivery, and how fast one relay and several empty a table that
// is full. The queue answers at once, so what is measured is the outbox and PostgreSQL.
//
//   $env:POSTGRES_URL = 'postgres://...'; pnpm exec tsx bench/database/outbox.ts
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { defineDatabase } from '../../src/drizzle/index.js'
import { type App, createApp } from '../../src/index.js'
import { Outbox, outbox, outboxTable } from '../../src/outbox/index.js'
import { createQueue, memoryQueue, type QueueAdapter, queues } from '../../src/queue/index.js'
import { median, own } from './measure.js'

const MESSAGES = 20_000
const messages = outboxTable()
const relations = defineRelations({ messages })
const Mails = createQueue<{ orderId: number }>('mails')

const { url, end } = await own('hino_bench_outbox')
const client = new pg.Client(url)
await client.connect()
await client.query(`create table outbox_messages (id bigint primary key generated always as identity,
    message_id text not null, kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried boolean not null default false,
    created_at timestamptz not null default now(), due_at timestamptz not null default now());
  create index on outbox_messages (kind, tried, due_at, id)`)

let statements = 0
let delivered: (id: string) => void = () => {}
/** An app with a relay of its own, as an instance of the application has it. */
async function instance() {
  const { Database } = defineDatabase(relations, () =>
    drizzle(url, { relations, logger: { logQuery: () => void statements++ } }),
  )
  const adapter: QueueAdapter = {
    async add(_queue, _payload, { id }) {
      delivered(id!)
      return { id: id! }
    },
    consume: memoryQueue().consume,
  }
  const app = await createApp({
    logger: false,
    providers: [Database],
    plugins: [queues({ adapter }), outbox({ database: Database, table: messages })],
  })
  return { app, database: app.get(Database) }
}

{
  const { app, database } = await instance()
  const waits: number[] = []
  statements = 0
  const times = 500
  for (let at = 0; at < times; at++) {
    let committed = 0
    const arrived = new Promise<number>((resolve) => {
      delivered = () => resolve(performance.now())
    })
    await database.transaction(async () => {
      await app.get(Outbox).add(Mails, { orderId: at })
      database.afterCommit(() => {
        committed = performance.now()
      })
    })
    waits.push((await arrived) - committed)
  }
  await app.get(Outbox).flush()
  waits.sort((a, b) => a - b)
  console.log(
    `From the commit to the queue: median ${median(waits).toFixed(2)} ms, p95 ` +
      `${waits[Math.floor(times * 0.95)]!.toFixed(2)} ms; ${(statements / times).toFixed(1)} statements for a ` +
      'transaction with one message, with begin and commit',
  )
  await app.close()
}

const table: Record<string, object> = {}
for (const relays of [1, 2, 4]) {
  const seconds: number[] = []
  const perMessage: number[] = []
  let twice = 0
  const share = new Map<string, number>()
  for (let round = 0; round < 3; round++) {
    await client.query('truncate outbox_messages')
    await client.query(`insert into outbox_messages (message_id, kind, name, payload, options)
      select n, 'job', 'mails', '{"orderId":1}', '{"attempts":3,"backoff":1000}' from generate_series(1, ${MESSAGES}) n`)
    await client.query('vacuum analyze outbox_messages')
    share.clear()
    const all = new Promise<void>((resolve) => {
      delivered = (id) => {
        share.set(id, (share.get(id) ?? 0) + 1)
        if (share.size === MESSAGES) resolve()
      }
    })
    statements = 0
    const started = performance.now()
    const apps: App[] = []
    // Each looks at the table when it starts.
    for (let at = 0; at < relays; at++) apps.push((await instance()).app)
    await all
    seconds.push((performance.now() - started) / 1000)
    await Promise.all(apps.map((app) => app.close()))
    perMessage.push(statements / MESSAGES)
    twice += [...share.values()].filter((times) => times > 1).length
    const { rows } = await client.query('select count(*)::int as left from outbox_messages')
    if (rows[0].left > 0) throw new Error(`${rows[0].left} messages are left`)
  }
  table[`${relays} relay${relays > 1 ? 's' : ''}`] = {
    'messages/s': Math.round(MESSAGES / median(seconds)),
    'statements/message': +median(perMessage).toFixed(3),
    'sent twice': twice,
  }
}
console.log(`\n${MESSAGES.toLocaleString('en-US')} messages that wait, relays in one process`)
console.table(table)
await client.end()
await end()
