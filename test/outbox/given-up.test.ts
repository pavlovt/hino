// Messages that are given up after `maxAttempts`, and a relay whose table or queue does not answer.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { events } from '../../src/events/index.js'
import type { App } from '../../src/index.js'
import { Outbox, outbox, testOutbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { createTestApp } from '../../src/testing/index.js'
import {
  at,
  CLAIM,
  createTables,
  defineDatabase,
  NEVER,
  newClient,
  outboxMessages,
  relations,
  type TestClient,
} from './database.js'
import { gate, memoryLog, spyQueue } from './fixture.js'

let client: TestClient
let onClose: () => unknown = () => {}
const { Database } = defineDatabase(relations, () => client.drizzle(), {
  close: () => onClose(),
})
const Mails = createQueue<{ sku: string }>('mails')

const realSetTimeout = setTimeout
const pause = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms))
let apps: App[] = []
async function start(
  queue: ReturnType<typeof spyQueue>,
  { maxAttempts, held = true }: { maxAttempts?: number; held?: boolean } = {},
) {
  const log = memoryLog()
  const app = await createTestApp({
    plugins: [
      queues({ adapter: queue.adapter }),
      events(),
      outbox({ database: Database, table: outboxMessages, ...(maxAttempts ? { maxAttempts } : {}) }),
    ],
    providers: [Database],
    logger: log.logger,
    ...(held ? { overrides: [testOutbox()] } : {}),
  })
  apps.push(app)
  const box = app.get(Outbox)
  const add = (sku: string) => app.get(Database).transaction(() => box.add(Mails, { sku }))
  return { app, box, log, add }
}
const makeDue = () => client.query(`update outbox_messages set due_at = ${at(-1)} where due_at < ${NEVER}`)

beforeEach(async () => {
  onClose = () => {}
  client = newClient()
  await client.exec(createTables)
}, 60_000)
afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(apps.map((app) => app.close()))
  apps = []
  await client.close()
})

describe('maxAttempts', () => {
  test('a message that failed so often stays in the table, is not sent any more, and says why', async () => {
    let broken = true
    const queue = spyQueue(({ payload }) => {
      if (broken && payload.sku === 'bad') throw new TypeError('no such queue')
    })
    const { box, log, add } = await start(queue, { maxAttempts: 2 })
    const { id } = await add('bad')
    await add('good')
    for (let look = 0; look < 4; look++) {
      await box.flush()
      await makeDue()
    }
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['bad', 'good', 'bad'])
    const [message, ...others] = await box.messages()
    expect(others).toEqual([])
    expect(message).toEqual({
      id,
      kind: 'job',
      name: 'mails',
      payload: { sku: 'bad' },
      attempts: 2,
      failed: { at: expect.any(Date), error: 'TypeError: no such queue' },
    })
    expect(Math.abs(Date.now() - message!.failed!.at.getTime())).toBeLessThan(60_000)
    expect(await box.messages({ failed: false })).toEqual([])
    expect(await box.messages({ failed: true })).toHaveLength(1)
    expect(log.of('was given up')).toMatchObject([
      { level: 'error', fields: { kind: 'job', name: 'mails', id, attempt: 2 } },
    ])

    // Sent again when somebody says so, with all its attempts, and as the job it was.
    broken = false
    expect(await box.retry('another')).toBe(0)
    expect(await box.retry([id])).toBe(1)
    expect(await box.messages()).toMatchObject([{ id, attempts: 0 }])
    expect((await box.messages())[0]).not.toHaveProperty('failed')
    await box.flush()
    expect(await box.messages()).toEqual([])
    expect(queue.added.at(-1)!.options).toEqual({ ...queue.added[0]!.options, id })
  })

  test('without it no message is given up', async () => {
    const queue = spyQueue(() => {
      throw new Error('down')
    })
    const { box, add } = await start(queue)
    await add('a')
    for (let look = 0; look < 12; look++) {
      await box.flush()
      await makeDue()
    }
    expect(await box.messages()).toMatchObject([{ attempts: 12 }])
    expect(await box.messages({ failed: true })).toEqual([])
  })

  test('retry() wakes the relay of an app that sends, and is a part of a transaction', async () => {
    let broken = true
    const queue = spyQueue(() => {
      if (broken) throw new Error('down')
    })
    const { app, box, add } = await start(queue, { maxAttempts: 1, held: false })
    await add('a')
    await vi.waitFor(async () => expect(await box.messages({ failed: true })).toHaveLength(1))
    broken = false
    const undone = app.get(Database).transaction(async () => {
      await box.retry()
      throw new Error('no')
    })
    await expect(undone).rejects.toThrow('no')
    expect(await box.messages({ failed: true })).toHaveLength(1)
    expect(await box.retry()).toBe(1)
    await vi.waitFor(async () => expect(await box.messages()).toEqual([]), { timeout: 2_000 })
  })

  test('has to be a whole number from 1', () => {
    for (const maxAttempts of [0, -1, 1.5, Number.NaN]) {
      expect(() => outbox({ database: Database, table: outboxMessages, maxAttempts })).toThrow('maxAttempts')
    }
  })
})

test('many messages that always fail do not make the relay ask the table over and over', async () => {
  const queue = spyQueue(({ payload }) => {
    if (payload.sku === 'bad') throw new Error('no')
  })
  const { app, box } = await start(queue)
  await app.get(Database).transaction(async () => {
    for (let n = 0; n < 200; n++) await box.add(Mails, { sku: 'bad' })
  })
  await client.query('update outbox_messages set attempts = 3, tried = true')
  await app.get(Database).transaction(async () => {
    for (let n = 0; n < 200; n++) await box.add(Mails, { sku: 'good' })
  })
  let claims = 0
  client.watch((text) => {
    if (text.startsWith(CLAIM)) claims++
  })
  await box.flush()
  expect(claims).toBeGreaterThan(0)
  expect(claims).toBeLessThan(12)
  expect(await box.messages()).toHaveLength(200)
})

test('flush() of a relay that does not run by itself says when the table did not answer, and goes on', async () => {
  const queue = spyQueue()
  const { box, add } = await start(queue)
  await add('a')
  let broken = true
  client.watch((text) => {
    if (broken && text.startsWith('delete')) throw new Error('connection lost')
  })
  const waited = await Promise.race([
    box.flush().then(
      () => 'fine',
      (error: Error) => error.message,
    ),
    pause(1_000).then(() => 'hangs'),
  ])
  expect(waited).toContain('the table could not be told')
  broken = false
  expect(await Promise.race([box.flush().then(() => 'fine'), pause(1_000).then(() => 'hangs')])).toBe('fine')
  expect(await box.messages()).toEqual([])
  expect(queue.added).toHaveLength(1)
})

test('a queue that answers after the app has closed makes no query any more', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const answer = gate()
  const queue = spyQueue(async () => {
    await answer.opened
    throw new Error('late')
  })
  const { app, log, add } = await start(queue, { held: false })
  let after = 0
  await add('a')
  await vi.waitFor(() => expect(queue.added).toHaveLength(1))
  onClose = () => {
    client.watch(() => {
      after++
      throw new Error('the pool is closed')
    })
  }
  const closing = app.close()
  let closed = false
  void closing.then(() => {
    closed = true
  })
  while (!closed) {
    await vi.advanceTimersByTimeAsync(1_000)
    await pause(1)
  }
  // Nobody will write down any more what becomes of it.
  const flushed = app.get(Outbox).flush()
  const said = flushed.then(
    () => 'fine',
    (error: Error) => error.message,
  )
  expect(await Promise.race([said, pause(500).then(() => 'hangs')])).toContain('the app is closed')
  answer.open()
  await pause(50)
  expect(after).toBe(0)
  expect(log.of('cannot be deleted')).toEqual([])
  vi.restoreAllMocks()
})
