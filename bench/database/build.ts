// What Drizzle needs to build the SQL of the repository's reads, against a prepared statement, which is built
// once and planned once, and against the whole of the same read on a server. CPU time and not the clock, in alternating runs.
//
//   $env:POSTGRES_URL = 'postgres://...'; pnpm exec tsx bench/database/build.ts
import { defineRelations, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createApp, Injectable } from '../../src/index.js'
import { backend, compare, own } from './measure.js'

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
const relations = defineRelations({ orders })

const { url, end } = await own('hino_bench_build')
const setup = new pg.Client(url)
await setup.connect()
await setup.query(`create table orders (id integer primary key, customer_id integer not null, status text not null,
  total integer not null, created_at timestamptz not null);
  insert into orders select n, n % 100, 'placed', n, now() + n * interval '1 second' from generate_series(1, 20000) n;
  create index on orders (customer_id, created_at, id)`)
await setup.query('vacuum analyze orders')
await setup.end()

const pool = new pg.Pool({ connectionString: url, max: 1 })
/** Answers at once: what is left is Hino, Drizzle and the mapping of the rows. */
let answer: unknown
const nothing = { query: async () => answer }

async function reads(client: unknown) {
  const { Database, Repository } = defineDatabase(relations, () =>
    drizzle({ client: client as pg.Pool, relations }),
  )
  @Injectable()
  class Orders extends Repository('orders') {}
  const app = await createApp({ logger: false, providers: [Database, Orders] })
  const repository = app.get(Orders)
  const where = { customerId: 7, status: 'placed' }
  const cursor = Buffer.from(JSON.stringify(['2026-01-01 00:00:00+00', 7])).toString('base64url')
  const db = app.get(Database).root
  const idPrepared = db.query.orders.findFirst({ where: { id: { eq: sql.placeholder('id') } } }).prepare('id')
  const listPrepared = db.query.orders
    .findMany({
      where: { customerId: sql.placeholder('customerId'), status: sql.placeholder('status') },
      orderBy: { id: 'asc' },
      limit: 20,
    })
    .prepare('list')
  return {
    findById: () => repository.findById(7),
    'findById, prepared': () => idPrepared.execute({ id: 7 }),
    findMany: () => repository.findMany({ where, orderBy: { id: 'asc' }, limit: 20 }),
    'findMany, prepared': () => listPrepared.execute(where),
    paginate: () => repository.paginate({ where, orderBy: 'createdAt', limit: 20, cursor }),
  }
}

answer = { rows: [] }
await compare('No server: the building alone, CPU us', await reads(nothing), { runs: 5, times: 15_000 })
await compare('With the server, CPU us of this process', await reads(pool), {
  runs: 5,
  times: 1000,
  server: () => backend(pool),
})
await pool.end()
await end()
