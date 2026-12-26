// The data: products, customers and orders with lines, made inside PostgreSQL. Every value comes from
// a hash of the row's number and the start value, and not from `random()`, so the same size and
// seed give the same rows on every machine, whatever the batches are and however the query is run.
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

export const SIZES = [10_000, 100_000, 1_000_000]
/** The database that the benchmark makes, and drops, on the server it is given. */
export const DATABASE = 'hino_bench_orders'
/** What the keys of the benchmark in Redis begin with. A run deletes them, and no others. */
export const PREFIX = 'hino-bench-orders'
/** Change it with the SQL below: a database with other data is made anew. */
const VERSION = 1
const BATCH = 50_000

export interface SeedOptions {
  /** A PostgreSQL server. Its own database is not touched. */
  server: string
  /** How many orders. There are a tenth as many customers, and 1,000 to 10,000 products. */
  orders: number
  seed?: number
  /** The folder of the migrations that make the tables. */
  migrations: string
  log?: (line: string) => void
}

export const counts = (orders: number) => ({
  orders,
  customers: Math.max(10, Math.floor(orders / 10)),
  products: Math.min(10_000, Math.max(1_000, Math.floor(orders / 100))),
})

/**
 * Only one run at a time uses a server: a second one would drop the database of the first, and its load
 * would be in the first one's times. Throws when there is one. Call the function that it returns at
 * the end; PostgreSQL gives the lock back by itself when the process dies.
 */
export async function lockServer(server: string): Promise<() => Promise<void>> {
  const client = new pg.Client(server)
  // A lost connection ends the run where it is used next. Without a listener it would end the process,
  // and the containers would stay.
  client.on('error', () => {})
  await client.connect()
  const { rows } = await client.query('select pg_try_advisory_lock(hashtext($1)) as locked', [DATABASE])
  if (!rows[0].locked) {
    await client.end()
    throw new ServerInUse('Another run of the benchmark uses this PostgreSQL. Wait for its end.')
  }
  return () => client.end()
}
export class ServerInUse extends Error {}

/** Makes the database, or keeps the one that has the same data already. Returns its URL. */
export async function seedOrders(options: SeedOptions): Promise<string> {
  const { server, orders, seed = 1, migrations, log = () => {} } = options
  if (!Number.isInteger(orders) || orders < 10) throw new Error('The size is a whole number from 10')
  if (!Number.isInteger(seed) || seed < 0 || seed > 1e6) throw new Error('The seed is from 0 to 1000000')
  const tables = createHash('sha256').update(readdirSync(migrations).join()).digest('hex').slice(0, 12)
  const label = `v${VERSION} orders=${orders} seed=${seed} tables=${tables}`
  const url = new URL(server)
  url.pathname = `/${DATABASE}`

  const admin = new pg.Client(server)
  await admin.connect()
  try {
    // The label is written last, so a seed that was stopped half-way counts as none.
    const { rows } = await admin.query(
      `select shobj_description(oid, 'pg_database') as label from pg_database where datname = $1`,
      [DATABASE],
    )
    if (rows[0]?.label === label) {
      log(`The database has ${orders.toLocaleString('en-US')} orders already`)
      await reset(url.href, orders)
      return url.href
    }
    await admin.query(`drop database if exists ${DATABASE} with (force)`)
    await admin.query(`create database ${DATABASE}`)
    const started = performance.now()
    await fill(url.href, options.migrations, orders, seed)
    await admin.query(`comment on database ${DATABASE} is '${label}'`)
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    log(`Made ${orders.toLocaleString('en-US')} orders in ${seconds} s`)
  } finally {
    await admin.end()
  }
  return url.href
}

async function fill(url: string, migrationsFolder: string, orders: number, seed: number): Promise<void> {
  const db = drizzle(url)
  await migrate(db, { migrationsFolder })
  await db.$client.end()

  const client = new pg.Client(url)
  await client.connect()
  try {
    // Checked and sorted once at the end, and not for every row.
    const { rows: later } = await client.query<{ off: string; on: string }>(`
      select format('alter table %s drop constraint %I', conrelid::regclass, conname) as off,
        format('alter table %s add constraint %I %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) as on
      from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace
      union all
      select format('drop index %s', indexrelid::regclass), pg_get_indexdef(indexrelid)
      from pg_index where not indisunique and indrelid in ('orders'::regclass, 'order_lines'::regclass)`)
    for (const { off } of later) await client.query(off)

    // From 0 to 1, the same for the same row, purpose and seed. `purpose` is below 100.
    await client.query(`create function pg_temp.r(n bigint, purpose int) returns float8 language sql immutable
      as $$ select (hashint8extended(n, ${seed} * 100 + purpose) & 4294967295) / 4294967296.0::float8 $$`)
    const { customers, products } = counts(orders)
    await client.query(`insert into customers (name, email)
      select 'Customer ' || n, 'customer' || n || '@example.com' from generate_series(1, ${customers}) n order by n`)
    await client.query(`insert into products (sku, name, price)
      select 'sku-' || n, 'Product ' || n, 100 + floor(pg_temp.r(n, 1) * 9900)::int
      from generate_series(1, ${products}) n order by n`)
    for (let from = 1; from <= orders; from += BATCH) {
      const to = Math.min(orders, from + BATCH - 1)
      // The power of 3 gives a few customers thousands of orders and most of them few. The orders are
      // spread evenly over the year 2025. An order has one to five lines, each with another product.
      await client.query(`
        with line as materialized (
          select o.n as order_id, p.id as product_id, p.price, 1 + floor(pg_temp.r(o.n * 5 + i, 2) * 4)::int as quantity
          from generate_series(${from}, ${to}) o(n)
          cross join lateral generate_series(0, floor(pg_temp.r(o.n, 3) * 5)::int) i
          join products p on p.id = 1 + (floor(pg_temp.r(o.n, 4) * ${products})::int
            + i * (1 + floor(pg_temp.r(o.n, 5) * ${Math.floor(products / 5) - 1})::int)) % ${products}
        ), placed as (
          insert into orders (id, customer_id, status, total, created_at) overriding system value
          select order_id, 1 + floor(${customers} * power(pg_temp.r(order_id, 6), 3))::int,
            case when pg_temp.r(order_id, 7) < 0.80 then 'shipped' when pg_temp.r(order_id, 7) < 0.95 then 'confirmed' else 'cancelled' end,
            sum(price * quantity), '2025-01-01T00:00:00Z'::timestamptz + order_id * interval '1 second' * ${31_536_000 / orders}
          from line group by order_id order by order_id
        )
        insert into order_lines (order_id, product_id, quantity, price)
        select order_id, product_id, quantity, price from line order by order_id, product_id`)
    }
    // The other way round: the indexes first, which the check of the foreign keys then has.
    for (const { on } of later.reverse()) await client.query(on)
    await settle(client, orders)
  } finally {
    await client.end()
  }
}

/** Removes the orders that a run has placed, so that every round finds the same data. */
export async function reset(url: string, orders: number): Promise<void> {
  const client = new pg.Client(url)
  await client.connect()
  try {
    await client.query('delete from outbox_messages')
    await client.query('delete from orders where id > $1', [orders])
    await settle(client, orders)
  } finally {
    await client.end()
  }
}

async function settle(client: pg.Client, orders: number): Promise<void> {
  await client.query(`select setval(pg_get_serial_sequence('orders', 'id'), ${orders})`)
  await client.query('vacuum (analyze) customers, products, orders, order_lines, outbox_messages')
  // So that no round pays for what an earlier one wrote. Not every user may.
  await client.query('checkpoint').catch(() => {})
}
