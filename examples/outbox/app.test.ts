import { fileURLToPath } from 'node:url'
import type { App } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import { Outbox, testOutbox } from 'hinojs/outbox'
import { memoryQueue, Queues } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Bestsellers, OrderService, options, ReceiptService, Receipts } from './app.js'
import { Database } from './database.js'

const migrations = fileURLToPath(new URL('./migrations', import.meta.url))
// `testOutbox()` writes the messages and does not send them until `flush()`.
async function testApp() {
  const queue = memoryQueue()
  const app = await createTestApp({
    ...options(queue),
    overrides: [await memoryDatabase(Database, { migrations }), testOutbox()],
  })
  return { app, queue }
}
const place = (app: App, body: unknown) =>
  app.request('/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

test('an order is stored with its messages, which are sent afterwards', async () => {
  const { app, queue } = await testApp()
  expect((await place(app, { email: 'ada@example.com', sku: 'tea' })).status).toBe(202)

  const box = app.get(Outbox)
  expect(await box.messages()).toMatchObject([
    { kind: 'job', name: 'receipts', payload: { orderId: 1 } },
    { kind: 'emit', name: 'order.placed', payload: { orderId: 1, sku: 'tea' } },
  ])
  expect(await app.get(ReceiptService).count()).toBe(0)

  await box.flush()
  await queue.idle()
  expect(await box.messages()).toEqual([])
  expect(await app.get(ReceiptService).getById(1)).toMatchObject({ text: 'tea for ada@example.com' })
  expect(app.get(Bestsellers).sold.get('tea')).toBe(1)
  await app.close()
})

test('a transaction that is rolled back sends nothing', async () => {
  const { app } = await testApp()
  const orders = app.get(OrderService)
  await expect(
    orders.transaction(async () => {
      await orders.place({ email: 'ada@example.com', sku: 'tea' })
      throw new Error('The card was refused')
    }),
  ).rejects.toThrow('The card was refused')
  expect(await orders.count()).toBe(0)
  expect(await app.get(Outbox).messages()).toEqual([])
  await app.close()
})

test('a message that comes twice is done once', async () => {
  const { app, queue } = await testApp()
  await place(app, { email: 'ada@example.com', sku: 'tea' })
  const [job] = await app.get(Outbox).messages()
  await app.get(Outbox).flush()
  await queue.idle()

  // As after a crash between the sending and the note that it was sent.
  await app.get(Queues).add(Receipts, { orderId: 1 }, { id: job!.id })
  await queue.idle()
  expect(queue.failed).toEqual([])
  expect(await app.get(ReceiptService).count()).toBe(1)
  await app.close()
})
