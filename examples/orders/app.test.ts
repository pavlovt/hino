import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import type { App } from 'hinojs'
import { defineDatabase, memoryDatabase } from 'hinojs/drizzle'
import { Outbox, testOutbox } from 'hinojs/outbox'
import { memoryQueue, Queues } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { sign } from 'hono/jwt'
import { expect, test } from 'vitest'
import { AuthEnv, ConfirmOrder, OrderService, options, ProductService } from './app.js'
import { Database, migrations } from './database.js'
import { customers, orders, products, relations } from './schema.js'

const JWT_SECRET = 'a-secret-of-32-characters-for-tests'

/** Ada is customer 1 and Bob is 2. Tea is product 1 and costs 4.50, a cup is 2 and costs 12.00. */
async function testApp(limit?: number) {
  const queue = memoryQueue()
  const app = await createTestApp({
    ...options({ queue, ...(limit && { limit }) }),
    // `testOutbox()` writes the messages and does not send them until `flush()`.
    overrides: [
      await memoryDatabase(Database, { migrations }),
      { provide: AuthEnv, useValue: { JWT_SECRET } },
      testOutbox(),
    ],
  })
  const { db } = app.get(Database)
  await db.insert(customers).values([
    { name: 'Ada', email: 'ada@example.com' },
    { name: 'Bob', email: 'bob@example.com' },
  ])
  await db.insert(products).values([
    { sku: 'tea', name: 'Tea', price: 450 },
    { sku: 'cup', name: 'Cup', price: 1200 },
  ])
  return { app, db, queue }
}

async function as(app: App, customer: number, path: string, body?: unknown) {
  const exp = Math.floor(Date.now() / 1000) + 60
  const authorization = `Bearer ${await sign({ sub: String(customer), exp }, JWT_SECRET, 'HS256')}`
  if (body === undefined) return app.request(path, { headers: { authorization } })
  return app.request(path, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const teaAndCup = {
  lines: [
    { productId: 2, quantity: 1 },
    { productId: 1, quantity: 2 },
  ],
}

test('an order is placed, confirmed by its job, and shown with its lines', async () => {
  const { app, queue } = await testApp()
  const placed = await as(app, 1, '/orders', teaAndCup)
  expect(placed.status).toBe(201)
  expect(await placed.json()).toMatchObject({ id: 1, customerId: 1, status: 'placed', total: 2100 })

  await app.get(Outbox).flush()
  await queue.idle()
  const shown = await as(app, 1, '/orders/1')
  expect(shown.status).toBe(200)
  expect(await shown.json()).toEqual({
    id: 1,
    customerId: 1,
    status: 'confirmed',
    total: 2100,
    createdAt: expect.any(String),
    customer: { name: 'Ada', email: 'ada@example.com' },
    lines: [
      { productId: 1, quantity: 2, price: 450, product: { sku: 'tea', name: 'Tea' } },
      { productId: 2, quantity: 1, price: 1200, product: { sku: 'cup', name: 'Cup' } },
    ],
  })
  await app.close()
})

test('a refused order leaves no row and no message', async () => {
  const { app } = await testApp()
  const response = await as(app, 1, '/orders', {
    lines: [
      { productId: 1, quantity: 1 },
      { productId: 99, quantity: 1 },
    ],
  })
  expect(response.status).toBe(400)
  const [line] = teaAndCup.lines
  expect((await as(app, 1, '/orders', { lines: [line, line] })).status).toBe(400)
  // The token is valid, and its customer is not there.
  expect((await as(app, 77, '/orders', teaAndCup)).status).toBe(401)
  expect(await app.get(OrderService).count()).toBe(0)
  expect(await app.get(Outbox).messages()).toEqual([])
  await app.close()
})

test('a job that comes twice does not change an order that has moved on', async () => {
  const { app, queue } = await testApp()
  await as(app, 1, '/orders', teaAndCup)
  await app.get(OrderService).update(1, { status: 'shipped' })
  await app.get(Queues).add(ConfirmOrder, { orderId: 1 })
  await queue.idle()
  expect(await app.get(OrderService).getById(1)).toMatchObject({ status: 'shipped' })
  await app.close()
})

test('the list has the newest first, page by page, with filters', async () => {
  const { app, db } = await testApp()
  // Two of them at the same moment: the id decides, and none is lost between two pages.
  await db.insert(orders).values(
    ['01', '02', '02', '03', '04'].map((day, i) => ({
      customerId: 1,
      total: 100,
      status: i % 2 ? ('shipped' as const) : ('confirmed' as const),
      createdAt: new Date(`2026-01-${day}T12:00:00Z`),
    })),
  )
  await db.insert(orders).values({ customerId: 2, total: 100 })

  const list = async (query: string) => {
    const response = await as(app, 1, `/orders?${query}`)
    expect(response.status).toBe(200)
    const page = (await response.json()) as { items: { id: number }[]; nextCursor: string | null }
    return { ids: page.items.map(({ id }) => id), next: page.nextCursor }
  }
  const first = await list('limit=3')
  expect(first.ids).toEqual([5, 4, 3])
  expect(await list(`limit=3&cursor=${first.next}`)).toEqual({ ids: [2, 1], next: null })
  expect((await list('status=shipped')).ids).toEqual([4, 2])
  expect((await list('since=2026-01-02&until=2026-01-04')).ids).toEqual([4, 3, 2])
  expect((await as(app, 1, '/orders?status=lost')).status).toBe(400)
  await app.close()
})

test('an order is for its customer only', async () => {
  const { app } = await testApp()
  await as(app, 1, '/orders', teaAndCup)
  expect((await as(app, 2, '/orders/1')).status).toBe(404)
  expect(await (await as(app, 2, '/orders')).json()).toMatchObject({ items: [] })
  expect((await app.request('/orders')).status).toBe(401)
  await app.close()
})

test('a product comes from the cache, and an order has the price of the table', async () => {
  const { app } = await testApp()
  const price = async () => ((await (await app.request('/products/1')).json()) as { price: number }).price
  expect(await price()).toBe(450)
  await app.get(ProductService).update(1, { price: 500 })
  expect(await price()).toBe(450)
  const placed = await as(app, 1, '/orders', { lines: [{ productId: 1, quantity: 1 }] })
  expect(await placed.json()).toMatchObject({ total: 500 })
  expect((await app.request('/products/99')).status).toBe(404)
  await app.close()
})

// Counted and not timed: these numbers are the same on every machine. PGlite's driver sends `begin` and
// `commit` past the logger, so on a server an order that is placed has two more.
test('no request sends more statements than it needs', async () => {
  let sent = 0
  const db = drizzle({ client: new PGlite(), relations, logger: { logQuery: () => void sent++ } })
  await migrate(db, { migrationsFolder: migrations })
  const { Database: Counted } = defineDatabase(relations, () => db)
  const app = await createTestApp({
    ...options({ queue: memoryQueue() }),
    overrides: [
      { provide: Database, useClass: Counted },
      { provide: AuthEnv, useValue: { JWT_SECRET } },
      testOutbox(),
    ],
  })
  await db.insert(customers).values({ name: 'Ada', email: 'ada@example.com' })
  await db.insert(products).values([
    { sku: 'tea', name: 'Tea', price: 450 },
    { sku: 'cup', name: 'Cup', price: 1200 },
  ])
  const statements = async (path: string, body?: unknown) => {
    sent = 0
    expect((await as(app, 1, path, body)).ok).toBe(true)
    return sent
  }

  // The products of the lines, the order, its lines and the message of its job, however many lines.
  expect(await statements('/orders', teaAndCup)).toBe(4)
  expect(await statements('/orders')).toBe(1)
  expect(await statements('/orders?status=placed&limit=1')).toBe(1)
  expect(await statements('/orders/1')).toBe(1)
  expect(await statements('/products/1')).toBe(1)
  expect(await statements('/products/1')).toBe(0) // from the cache
  await app.close()
})

test('a customer has a limit of requests, and another one has their own', async () => {
  const { app } = await testApp(2)
  expect((await as(app, 1, '/orders')).status).toBe(200)
  expect((await as(app, 1, '/orders')).status).toBe(200)
  expect((await as(app, 1, '/orders')).status).toBe(429)
  expect((await as(app, 2, '/orders')).status).toBe(200)
  await app.close()
})
