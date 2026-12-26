// All SQL. The tables and the data are those of bench/orders, and so are the paths of the routes, so that
// `orderRequests()` of bench/orders gives the mixed load. Nothing is cached: every request asks PostgreSQL.
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { Refused } from './errors.js'
import type { NewOrder, OrderPage } from './schemas.js'

const ORDER = 'id, customer_id as "customerId", status, total, created_at as "createdAt"'

export class Shop {
  /** SQL statements so far, `begin` and `commit` too. */
  statements = 0
  /** Milliseconds in which something waited for the database: one request at a time shows its share. */
  waited = 0
  #waiting = 0
  #since = 0
  readonly #pool: pg.Pool

  constructor(connectionString: string) {
    // Ten is the default of `pg`. It connects with the first query.
    this.#pool = new pg.Pool({ connectionString, max: 10 })
    this.#pool.on('error', () => {}) // of a connection that nobody uses: the next query says it
  }

  close() {
    return this.#pool.end()
  }

  async #rows(text: string, values: unknown[] = [], on: pg.Pool | pg.PoolClient = this.#pool) {
    this.statements++
    return (await this.#timed(on.query(text, values))).rows
  }

  async #timed<T>(work: Promise<T>): Promise<T> {
    if (this.#waiting++ === 0) this.#since = performance.now()
    try {
      return await work
    } finally {
      if (--this.#waiting === 0) this.waited += performance.now() - this.#since
    }
  }

  /** One row by its key. */
  async product(id: number) {
    const [product] = await this.#rows('select id, sku, name, price from products where id = $1', [id])
    if (!product) throw new Refused(404, `There is no product ${id}`)
    return product
  }

  /** A page with filters and a cursor, the newest first. */
  async orders(customer: number, { limit, cursor, status, since, until }: OrderPage) {
    const values: unknown[] = [customer]
    const where = ['customer_id = $1']
    const add = (condition: (value: string) => string, value: unknown) => {
      if (value !== undefined) where.push(condition(`$${values.push(value)}`))
    }
    add((value) => `status = ${value}`, status)
    add((value) => `created_at >= ${value}`, since)
    add((value) => `created_at < ${value}`, until)
    add((value) => `(created_at, id) < (select created_at, id from orders where id = ${value})`, cursor)
    // One more than asked for says whether there is a next page.
    const items = await this.#rows(
      `select ${ORDER} from orders where ${where.join(' and ')}
       order by created_at desc, id desc limit $${values.push(limit + 1)}`,
      values,
    )
    const more = items.length > limit
    if (more) items.pop()
    return { items, nextCursor: more ? String(items.at(-1).id) : null }
  }

  /** An order with its customer and its lines, in one query. The order of somebody else is a 404. */
  async order(customer: number, id: number) {
    const [order] = await this.#rows(
      `select o.id, o.customer_id as "customerId", o.status, o.total, o.created_at as "createdAt",
         json_build_object('name', c.name, 'email', c.email) as customer,
         (select json_agg(json_build_object('productId', l.product_id, 'quantity', l.quantity, 'price', l.price,
            'product', json_build_object('sku', p.sku, 'name', p.name)) order by l.product_id)
          from order_lines l join products p on p.id = l.product_id where l.order_id = o.id) as lines
       from orders o join customers c on c.id = o.customer_id
       where o.id = $1 and o.customer_id = $2`,
      [id, customer],
    )
    if (!order) throw new Refused(404, `There is no order ${id}`)
    return order
  }

  /** One insert: an order without lines. */
  async open(customer: number, total: number) {
    const [order] = await this.#rows(
      `insert into orders (customer_id, total) values ($1, $2) returning ${ORDER}`,
      [customer, total],
    )
    return order
  }

  /** A transaction that writes three tables: the order, its lines and a message for a queue. */
  async place(customer: number, { lines }: NewOrder) {
    const client = await this.#timed(this.#pool.connect())
    try {
      await this.#rows('begin', [], client)
      const ids = lines.map((line) => line.productId)
      const found = await this.#rows(
        'select id, price from products where id = any($1::int[])',
        [ids],
        client,
      )
      const prices = new Map<number, number>(found.map(({ id, price }) => [id, price]))
      const priced = lines.map(({ productId, quantity }) => {
        const price = prices.get(productId)
        if (price === undefined) throw new Refused(400, `There is no product ${productId}`)
        return { quantity, price }
      })
      const total = priced.reduce((sum, { quantity, price }) => sum + quantity * price, 0)
      const [order] = await this.#rows(
        `insert into orders (customer_id, total) values ($1, $2) returning ${ORDER}`,
        [customer, total],
        client,
      )
      await this.#rows(
        `insert into order_lines (order_id, product_id, quantity, price)
         select $1, * from unnest($2::int[], $3::int[], $4::int[])`,
        [order.id, ids, priced.map((line) => line.quantity), priced.map((line) => line.price)],
        client,
      )
      await this.#rows(
        'insert into outbox_messages (message_id, kind, name, payload, options) values ($1, $2, $3, $4, $5)',
        [randomUUID(), 'job', 'confirm-order', JSON.stringify({ orderId: order.id }), '{}'],
        client,
      )
      await this.#rows('commit', [], client)
      return order
    } catch (error) {
      await this.#rows('rollback', [], client).catch(() => {}) // a lost connection has rolled back
      throw error
    } finally {
      client.release()
    }
  }

  /** Five queries, one after another. */
  async overview(customer: number) {
    const [account] = await this.#rows('select id, name, email from customers where id = $1', [customer])
    if (!account) throw new Refused(404, `There is no customer ${customer}`)
    const latest = (status: string) =>
      this.#rows(
        `select ${ORDER} from orders where customer_id = $1 and status = $2
         order by created_at desc, id desc limit 5`,
        [customer, status],
      )
    const shipped = await latest('shipped')
    const confirmed = await latest('confirmed')
    const cancelled = await latest('cancelled')
    const lines = await this.#rows(
      `select product_id as "productId", quantity, price from order_lines
       where order_id = $1 order by product_id`,
      [shipped[0]?.id ?? 0],
    )
    return { account, shipped, confirmed, cancelled, lines }
  }
}
