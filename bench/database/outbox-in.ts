// What a message costs that is written through `outbox.in(tx)`, with a client that is not Drizzle: the
// statements of a transaction, its time, and how much of that is the question for the transaction's id,
// which is asked before each message.
//
//   $env:POSTGRES_URL = 'postgres://...'; pnpm exec tsx bench/database/outbox-in.ts
import pg from 'pg'
import { createApp } from '../../src/index.js'
import { Outbox, sqlOutbox } from '../../src/outbox/sql.js'
import { createQueue, memoryQueue, queues } from '../../src/queue/index.js'
import { median, own } from './measure.js'

const TIMES = 2_000
const Mails = createQueue<{ orderId: number }>('mails')

const { url, end } = await own('hino_bench_outbox_in')
const pool = new pg.Pool({ connectionString: url, max: 4 })
await pool.query(`create table outbox_messages (id bigint primary key generated always as identity,
    message_id text not null, kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried boolean not null default false,
    created_at timestamptz not null default now(), due_at timestamptz not null default now());
  create index on outbox_messages (kind, tried, due_at, id);
  create table orders (id bigint primary key generated always as identity, total integer not null)`)

let statements = 0
const run = (client: pg.Pool | pg.PoolClient, text: string, values?: unknown[]) => {
  statements++
  return client.query(text, values).then(({ rows }) => rows)
}
async function transaction<T>(work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect()
  try {
    await run(tx, 'begin')
    const result = await work(tx)
    await run(tx, 'commit')
    return result
  } catch (error) {
    await tx.query('rollback')
    throw error
  } finally {
    tx.release()
  }
}

const app = await createApp({
  // The messages stay in the table: what is measured is the write, and a relay would share the server.
  serve: 'on-demand',
  logger: false,
  plugins: [
    queues({ adapter: memoryQueue() }),
    sqlOutbox<pg.PoolClient>({
      connect: () => ({
        run: (text, values) => run(pool, text, values as unknown[]),
        runIn: (tx, text, values) => run(tx, text, values as unknown[]),
        transaction,
      }),
    }),
  ],
})
const outbox = app.get(Outbox)
const order = (tx: pg.PoolClient) => run(tx, 'insert into orders (total) values ($1)', [100])

const ways: Record<string, (tx: pg.PoolClient, at: number) => Promise<unknown>> = {
  'the order alone': (tx) => order(tx),
  'and a row written by hand': async (tx, at) => {
    await order(tx)
    await run(
      tx,
      `insert into outbox_messages (message_id, kind, name, payload, options) values ($1, 'job', 'mails', $2, '{}')`,
      [`by-hand-${at}`, '{"orderId":1}'],
    )
  },
  'and outbox.in(tx).add()': async (tx, at) => {
    await order(tx)
    await outbox.in(tx).add(Mails, { orderId: at })
  },
  'and three of them': async (tx, at) => {
    await order(tx)
    for (let n = 0; n < 3; n++) await outbox.in(tx).add(Mails, { orderId: at })
  },
}

const table: Record<string, object> = {}
const times: Record<string, number[]> = Object.fromEntries(Object.keys(ways).map((name) => [name, []]))
const counts: Record<string, number> = {}
// A round of each in turn, so that what else the machine does falls on all of them.
for (let at = 0; at < TIMES + 100; at++) {
  for (const [name, work] of Object.entries(ways)) {
    statements = 0
    const started = performance.now()
    await transaction((tx) => work(tx, at))
    if (at < 100) continue // warm
    times[name]!.push(performance.now() - started)
    counts[name] = statements
  }
}
for (const name of Object.keys(ways)) {
  const sorted = times[name]!.toSorted((a, b) => a - b)
  table[name] = {
    statements: counts[name],
    'median ms': +median(sorted).toFixed(3),
    'p95 ms': +sorted[Math.floor(sorted.length * 0.95)]!.toFixed(3),
  }
}

// The question by itself, in a transaction that has written: the id is assigned already.
const alone: number[] = []
await transaction(async (tx) => {
  await order(tx)
  for (let at = 0; at < TIMES; at++) {
    const started = performance.now()
    await tx.query('select pg_current_xact_id()::text as "id"')
    alone.push(performance.now() - started)
  }
})

console.log(
  `A transaction with one order, ${TIMES.toLocaleString('en-US')} times each, with begin and commit`,
)
console.table(table)
console.log(`select pg_current_xact_id() by itself: median ${median(alone).toFixed(3)} ms`)
await app.close()
await pool.end()
await end()
