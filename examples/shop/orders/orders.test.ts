import { eq } from 'drizzle-orm'
import { Scheduler } from 'hinojs/schedule'
import { expect, test } from 'vitest'
import { orders, products } from '../schema.js'
import { once, testShop } from '../testing.js'
import { OrderService } from './orders.service.js'

test('the price is the one of the database, whatever the client sends', async () => {
  const { app, user, product } = await testShop()
  const { client } = await user()
  const tea = await product({ price: 500 })
  const item = { productId: tea.id, quantity: 2, price: 1 }
  const order = await client.orders.place({ body: { items: [item] } }, once())
  expect(order.total).toBe(1000)
  await app.close()
})

// PGlite has one connection, so its transactions run one after another. What this shows is that no
// decision is made outside of them; the condition in `take()` is what holds on a server with many.
test('ten orders at once for three pieces: three are sold', async () => {
  const { app, db, user, product } = await testShop()
  const { client } = await user()
  const { id } = await product({ stock: 3 })
  const body = { items: [{ productId: id, quantity: 1 }] }
  const answers = await Promise.allSettled(
    Array.from({ length: 10 }, () => client.orders.place({ body }, once())),
  )
  expect(answers.filter(({ status }) => status === 'fulfilled')).toHaveLength(3)
  const [left] = await db.select().from(products).where(eq(products.id, id))
  expect(left?.stock).toBe(0)
  expect(await app.get(OrderService).count()).toBe(3)
  await app.close()
})

test('an order that cannot be filled takes nothing', async () => {
  const { app, db, user, product } = await testShop()
  const { client } = await user()
  const [tea, pot] = [await product({ stock: 5 }), await product({ stock: 0 })]
  const items = [tea, pot].map(({ id }) => ({ productId: id, quantity: 1 }))
  await expect(client.orders.place({ body: { items } }, once())).rejects.toMatchObject({ status: 409 })
  const [left] = await db.select().from(products).where(eq(products.id, tea.id))
  expect(left?.stock).toBe(5)
  await app.close()
})

test('the same key is the same order', async () => {
  const { app, user, product } = await testShop()
  const { client } = await user()
  const body = { items: [{ productId: (await product()).id, quantity: 1 }] }
  const key = once()
  const first = await client.orders.place({ body }, key)
  expect(await client.orders.place({ body }, key)).toEqual(first)
  expect(await app.get(OrderService).count()).toBe(1)
  await app.close()
})

test('cancelling gives the products back once', async () => {
  const { app, db, user, product } = await testShop()
  const { client } = await user()
  const { id } = await product({ stock: 5 })
  const order = await client.orders.place({ body: { items: [{ productId: id, quantity: 2 }] } }, once())
  const params = { id: order.id }
  await Promise.all([client.orders.cancel({ params }), client.orders.cancel({ params })])
  const [left] = await db.select().from(products).where(eq(products.id, id))
  expect(left?.stock).toBe(5)
  await app.close()
})

test('the job cancels what nobody paid for, and leaves an order with a payment', async () => {
  const { app, db, user, product } = await testShop()
  const { client } = await user()
  const { id } = await product()
  const body = { items: [{ productId: id, quantity: 1 }] }
  const placed = [1, 2, 3].map(() => client.orders.place({ body }, once()))
  const [left, paying, fresh] = await Promise.all(placed)
  await client.payments.pay({ params: { id: paying!.id } }, once())
  const old = new Date(Date.now() - 2 * 3_600_000)
  for (const order of [left!, paying!]) {
    await db.update(orders).set({ createdAt: old }).where(eq(orders.id, order.id))
  }
  await app.get(Scheduler).run('AbandonedOrders.cancel')
  const status = async (order: { id: number }) =>
    (await client.orders.show({ params: { id: order.id } })).status
  expect([await status(left!), await status(paying!), await status(fresh!)]).toEqual([
    'cancelled',
    'pending',
    'pending',
  ])
  await app.close()
})
