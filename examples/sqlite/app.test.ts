import type { App } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle/node-sqlite'
import { DatabaseBusyError, InvalidCursorError, StaleRowError } from 'hinojs/drizzle/sqlite'
import { Outbox, testOutbox } from 'hinojs/outbox'
import { memoryQueue } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { BookingService, options, WorkshopService } from './app.js'
import { Database, migrations } from './database.js'

// A new database in memory for each app. `testOutbox()` writes the messages and does not send
// them until `flush()`.
async function testApp() {
  const queue = memoryQueue()
  const app = await createTestApp({
    ...options(queue),
    overrides: [await memoryDatabase(Database, { migrations }), testOutbox()],
  })
  return { app, queue }
}

const send = (app: App, method: string, path: string, body: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const open = (app: App, title: string, seats = 10) => send(app, 'POST', '/workshops', { title, seats })
const book = (app: App, email: string) => send(app, 'POST', '/workshops/1/bookings', { email })

test('a booking is stored with its confirmation, which is sent afterwards', async () => {
  const { app, queue } = await testApp()
  await open(app, 'Bread')
  expect((await book(app, 'ada@example.com')).status).toBe(201)

  const box = app.get(Outbox)
  const bookings = app.get(BookingService)
  expect(await box.messages()).toMatchObject([
    { kind: 'job', name: 'confirmations', payload: { bookingId: 1 } },
  ])
  expect(await bookings.getById(1)).toMatchObject({ confirmedAt: null })

  await box.flush()
  await queue.idle()
  expect(await box.messages()).toEqual([])
  expect((await bookings.getById(1)).confirmedAt).toBeInstanceOf(Date)
  await app.close()
})

test('the last seat goes to one of two who ask at the same time', async () => {
  const { app } = await testApp()
  await open(app, 'Bread', 1)
  const answers = await Promise.all([book(app, 'ada@example.com'), book(app, 'bob@example.com')])

  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
  expect(await app.get(BookingService).count()).toBe(1)
  // The refused one left no message.
  expect(await app.get(Outbox).messages()).toHaveLength(1)
  await app.close()
})

test('one seat for each address, with a message that names it', async () => {
  const { app } = await testApp()
  await open(app, 'Bread')
  await book(app, 'ada@example.com')

  const again = await book(app, 'ada@example.com')
  expect(again.status).toBe(409)
  expect(await again.json()).toMatchObject({ detail: 'This address has a seat already' })
  expect((await send(app, 'POST', '/workshops/2/bookings', { email: 'ada@example.com' })).status).toBe(404)
  await app.close()
})

test('an edit of an old version is refused', async () => {
  const { app } = await testApp()
  await open(app, 'Bread')

  expect((await send(app, 'PATCH', '/workshops/1', { title: 'Rye bread', version: 0 })).status).toBe(200)
  expect((await send(app, 'PATCH', '/workshops/1', { title: 'White bread', version: 0 })).status).toBe(409)
  await expect(app.get(WorkshopService).update(1, { title: 'Cake' }, { version: 0 })).rejects.toThrow(
    StaleRowError,
  )
  await app.close()
})

test('a page goes on from its cursor, and a made-up cursor is a 400', async () => {
  const { app } = await testApp()
  await open(app, 'Jam')
  await open(app, 'Bread')

  const first = (await (await app.request('/workshops?limit=1')).json()) as { nextCursor: string }
  expect(first).toMatchObject({ items: [{ title: 'Bread' }] })
  const second = await app.request(`/workshops?limit=1&cursor=${first.nextCursor}`)
  expect(await second.json()).toMatchObject({ items: [{ title: 'Jam' }], nextCursor: null })

  expect((await app.request('/workshops?cursor=nope')).status).toBe(400)
  await expect(app.get(WorkshopService).paginate({ limit: 1, cursor: 'nope' })).rejects.toThrow(
    InvalidCursorError,
  )
  await app.close()
})

test('what comes while a transaction has the database waits, and then is a 503', async () => {
  const { app } = await testApp()
  let begun!: () => void
  let end!: () => void
  const hasBegun = new Promise<void>((resolve) => (begun = resolve))
  const mayEnd = new Promise<void>((resolve) => (end = resolve))
  // A transaction that waits for something that is not the database: do not do this.
  const slow = app.get(Database).transaction(() => {
    begun()
    return mayEnd
  })
  await hasBegun

  const [query, request] = await Promise.all([
    app
      .get(WorkshopService)
      .count()
      .catch((error: Error) => error),
    app.request('/workshops'),
  ])
  // The error of a query is Drizzle's own, with Hino's as its cause.
  expect((query as Error).cause).toBeInstanceOf(DatabaseBusyError)
  expect(request.status).toBe(503)

  end()
  await slow
  expect((await app.request('/workshops')).status).toBe(200)
  await app.close()
})
