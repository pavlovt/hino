// What PostgreSQL reads for the queries of the repository and the outbox, on large tables: plans and buffers,
// which are the same on a busy machine. The SQL is what Hino sends: it is caught on its way.
//
//   $env:POSTGRES_URL = 'postgres://...'; pnpm exec tsx bench/database/plans.ts [--rows 1000000]
import { parseArgs } from 'node:util'
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createApp, Injectable } from '../../src/index.js'
import { drizzleStore } from '../../src/outbox/drizzle.js'
import { outboxTable } from '../../src/outbox/index.js'
import { Relay } from '../../src/outbox/relay.js'
import { own } from './measure.js'

const { values } = parseArgs({ options: { rows: { type: 'string', default: '1000000' } } })
const rows = Number(values.rows)

const orders = pgTable(
  'orders',
  {
    id: integer().primaryKey(),
    customerId: integer('customer_id').notNull(),
    status: text().notNull(),
    total: integer().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [index().on(table.customerId, table.createdAt, table.id)],
)
const messages = outboxTable()
const relations = defineRelations({ orders, messages })

const { url, end } = await own('hino_bench_plans')
const client = new pg.Client(url)
await client.connect()
await client.query(`create table orders (id integer primary key, customer_id integer not null, status text not null,
    total integer not null, created_at timestamptz not null);
  create table outbox_messages (id bigint primary key generated always as identity, message_id text not null,
    kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried boolean not null default false,
    created_at timestamptz not null default now(), due_at timestamptz not null default now())`)
// One customer has a tenth of all orders.
await client.query(`insert into orders select n, case when n % 10 = 0 then 1 else n % 10000 end,
    case when n % 7 = 0 then 'cancelled' else 'shipped' end, n % 1000, timestamptz '2025-01-01' + n * interval '1 second'
  from generate_series(1, ${rows}) n`)
await client.query('create index orders_customer on orders (customer_id, created_at, id)')

const caught: { query: string; params: unknown[] }[] = []
const logger = { logQuery: (query: string, params: unknown[]) => void caught.push({ query, params }) }
const { Database, Repository } = defineDatabase(relations, () => drizzle(url, { relations, logger }))
@Injectable()
class Orders extends Repository('orders') {}
const app = await createApp({ logger: false, providers: [Database, Orders] })
const repository = app.get(Orders)

const table: Record<string, object> = {}
/** Runs the statement again in a transaction that is rolled back, for its plan. */
async function explain(name: string, statement: { query: string; params: unknown[] }) {
  await client.query('begin')
  let ms = 0
  let plan: any
  // The second run finds the pages of the catalogue and of the table in memory.
  for (let run = 0; run < 2; run++) {
    const { rows } = await client.query(
      `explain (analyze, buffers, format json) ${statement.query}`,
      statement.params as never,
    )
    plan = rows[0]['QUERY PLAN'][0]
    ms = plan['Execution Time']
    await client.query('rollback')
    await client.query('begin')
  }
  await client.query('rollback')
  const nodes: any[] = []
  const visit = (node: any) => {
    nodes.push(node)
    node.Plans?.forEach(visit)
  }
  visit(plan.Plan)
  table[name] = {
    buffers: plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'],
    'filtered out': nodes.reduce(
      (sum, node) => sum + (node['Rows Removed by Filter'] ?? 0) * (node['Actual Loops'] ?? 1),
      0,
    ),
    ms: +ms.toFixed(2),
    plan: [...new Set(nodes.map((node) => node['Node Type']))]
      .filter((type) => /Scan|Sort|Join|Loop/.test(type))
      .join(', '),
  }
}
async function plan(name: string, work: () => Promise<unknown>, which = 0) {
  caught.length = 0
  await work()
  await explain(name, caught.at(which)!)
}

await client.query('vacuum analyze orders')
const list = { orderBy: 'createdAt', direction: 'desc', limit: 20, where: { customerId: 1 } } as const
await plan('findById', () => repository.findById(77))
await plan('paginate, first page', () => repository.paginate(list))
let cursor: string | undefined
for (let at = 0; at < 50; at++) {
  const page = await repository.paginate({ ...list, limit: Math.floor(rows / 10 / 60), cursor })
  cursor = page.nextCursor ?? undefined
}
await plan('paginate, 5/6 of the way down', () => repository.paginate({ ...list, cursor }))
{
  // What paginate() sent before: `a < x or (a = x and id < y)`.
  const { query, params } = caught[0]!
  const row = /\(("d0"\."created_at"), ("d0"\."id")\) < \((\$\d+::[a-z ()0-9]+?), (\$\d+)\)/
  const old = query.replace(
    row,
    (_, at, id, last, lastId) => `(${at} < ${last} or (${at} = ${last} and ${id} < ${lastId}))`,
  )
  if (old === query) throw new Error(`Not the SQL that was expected: ${query}`)
  await explain('  the same with `or`, as it was before', { query: old, params })
}
await plan('paginateByOffset, 5/6 of the way down', () =>
  repository.paginateByOffset({ ...list, page: Math.floor(((rows / 10) * 5) / 6 / 20) }),
)
await plan('count()', () => repository.count())
await plan('count({ customerId }), a tenth of the rows', () => repository.count({ customerId: 1 }))
await plan('count({ customerId }), few rows', () => repository.count({ customerId: 2 }))
await explain('  count(*) by hand, a tenth of the rows', {
  query: 'select count(*)::int from orders where customer_id = $1',
  params: [1],
})
await plan('exists({ customerId })', () => repository.exists({ customerId: 1 }))

// The statement that a relay takes messages with, while nothing waits, and with every one waiting.
const quiet = { debug() {}, info() {}, warn() {}, error() {} }
const relay = () =>
  new Relay(drizzleStore(app.get(Database).root, messages), quiet as never, { job: async () => {} })
const claim = async (name: string) => {
  caught.length = 0
  const taking = relay()
  await taking.flush()
  const first = caught.find(({ query }) => query.includes('skip locked'))!
  await explain(name, first)
}
await client.query('create index on outbox_messages (kind, tried, due_at, id)')
await claim('outbox: look, nothing waits')
const fill = (tried: boolean, due: string) =>
  client.query(`insert into outbox_messages (message_id, kind, name, payload, options, tried, due_at, created_at)
    select n, 'job', 'mails', '{"orderId":1}', '{"attempts":3,"backoff":1000}', ${tried}, ${due}, now() - interval '1 hour'
    from generate_series(1, ${rows}) n`)
/** One look and not a flush, which would send them all. */
const look = async (name: string) => {
  const held = new Relay(drizzleStore(app.get(Database).root, messages), quiet as never, {
    job: () => new Promise(() => {}),
  })
  caught.length = 0
  held.wake('job')
  while (!caught.some(({ query }) => query.includes('skip locked')))
    await new Promise((done) => setTimeout(done, 5))
  await held.stop()
  await client.query(
    'update outbox_messages set tried = false, attempts = 0, due_at = created_at where attempts = 1',
  )
  await explain(name, caught.find(({ query }) => query.includes('skip locked'))!)
}
await fill(false, "now() - interval '1 hour'")
await look('outbox: look, all wait, no statistics yet')
await client.query('vacuum analyze outbox_messages')
await look('outbox: look, all wait')
await client.query('truncate outbox_messages')
await fill(true, "'infinity'")
await client.query('vacuum analyze outbox_messages')
await claim('outbox: look, all were given up')
await client.query('truncate outbox_messages')
await fill(false, "now() - interval '1 hour'")
await client.query('vacuum analyze outbox_messages')
// A transaction that is older than the deletes, such as a dump or a long report: until it ends PostgreSQL
// cannot drop the index entries of the rows that are gone, and each look passes over them.
const old = new pg.Client(url)
await old.connect()
await old.query('begin isolation level repeatable read')
await old.query('select 1 from outbox_messages limit 1')
await client.query('delete from outbox_messages')
await claim('outbox: look, all sent, an old transaction open')
await old.end()
// Its server process ends a moment later, and PostgreSQL looks again for the oldest one once there is a new id.
await new Promise((done) => setTimeout(done, 1000))
await client.query('select txid_current()')
await claim('outbox: look, all sent, no such transaction')
await client.query('truncate outbox_messages')
await fill(false, "now() - interval '1 hour'")
await client.query('vacuum analyze outbox_messages')
await plan('outbox: the metrics, all wait', () => relay().counts())
await explain('outbox: the warning once a minute, all wait', {
  query: `select count(*)::int, extract(epoch from clock_timestamp() - min(created_at))::int from outbox_messages
    where created_at <= clock_timestamp() - interval '60 seconds' and due_at < 'infinity'`,
  params: [],
})

console.log(`\n${rows.toLocaleString('en-US')} orders, and as many messages`)
console.table(table)
await app.close()
await client.end()
await end()
