import { cache, memoryStore } from 'hinojs/cache'
import { events, memoryTransport } from 'hinojs/events'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, ProductTable } from './app.js'

const put = (price: number) => ({
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ price }),
})

test('a product is read once, also by many callers at the same time', async () => {
  const app = await createTestApp(options())
  const responses = await Promise.all(Array.from({ length: 10 }, () => app.request('/products/1')))
  expect(await responses[9]!.json()).toEqual({ id: 1, name: 'tea', price: 4 })
  await app.request('/products/1')
  expect(app.get(ProductTable).reads).toBe(1)
})

test('a product that is not there is remembered too', async () => {
  const app = await createTestApp(options())
  expect((await app.request('/products/9')).status).toBe(404)
  expect((await app.request('/products/9')).status).toBe(404)
  expect(app.get(ProductTable).reads).toBe(1)
})

test('a new price drops the product and the searches', async () => {
  const app = await createTestApp(options())
  const cheap = async () => ((await (await app.request('/products?under=5')).json()) as unknown[]).length
  await app.request('/products/2')
  expect(await cheap()).toBe(1)

  expect((await app.request('/products/2', put(3))).status).toBe(204)
  expect(await (await app.request('/products/2')).json()).toEqual({ id: 2, name: 'coffee', price: 3 })
  expect(await cheap()).toBe(2)
})

test('with events, the other instance drops what one has changed', async () => {
  const transport = memoryTransport()
  const table = new ProductTable()
  // Two instances of the app, each with its own memory, in front of one database.
  const instance = () =>
    createTestApp({
      ...options(),
      plugins: [events({ transport }), cache({ store: memoryStore() })],
      providers: [{ provide: ProductTable, useValue: table }],
    })
  const [a, b] = await Promise.all([instance(), instance()])
  await b.request('/products/1')
  await a.request('/products/1', put(5))
  expect(await (await b.request('/products/1')).json()).toEqual({ id: 1, name: 'tea', price: 5 })
})
