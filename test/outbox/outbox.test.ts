import { AsyncLocalStorage } from 'node:async_hooks'
import { inspect } from 'node:util'
import { trace } from '@opentelemetry/api'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import {
  createEvent,
  EventBus,
  type EventMessage,
  type EventTransport,
  events,
  memoryTransport,
  OnEvent,
} from '../../src/events/index.js'
import { type App, ConsoleLogger, Controller, Injectable, inject, Post } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { Outbox, outbox, testOutbox } from '../../src/outbox/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { Consume, createQueue, type JobContext, Queues, queues } from '../../src/queue/index.js'
import { createTestApp, type TestAppOptions } from '../../src/testing/index.js'
import { idOf, parentOf, startSdk } from '../otel/sdk.js'
import {
  at,
  CLAIM,
  createTables,
  DUE_IN,
  defineDatabase,
  NEVER,
  newClient,
  onServer,
  onSqlite,
  orders,
  outboxMessages,
  relations,
  type TestClient,
} from './database.js'
import { gate, memoryLog, spyQueue } from './fixture.js'
import { savepointTests } from './savepoints.js'

// One database for the apps of a test: what a crashed app has left, another one finds.
let client: TestClient
const { Database, Repository } = defineDatabase(relations, () => client.drizzle(), {
  close: () => closeDatabase(),
})
let closeDatabase: () => unknown = () => {}

const Mails = createQueue('mails', z.object({ sku: z.string() }), { attempts: 3, backoff: 20 })
const Free = createQueue<any>('free')
const Placed = createEvent<{ sku: string }>('order.placed')
const Tick = createEvent('tick')

@Injectable()
class Shop extends Repository('orders') {
  readonly outbox = inject(Outbox)

  place(sku: string) {
    return this.transaction(async () => {
      await this.insert({ sku })
      return this.outbox.add(Mails, { sku })
    })
  }
}

let apps: App[] = []
/** An app on the database of the test. */
async function start(options: TestAppOptions & { queue?: ReturnType<typeof spyQueue> } = {}) {
  const { queue = spyQueue(), plugins, providers = [], ...rest } = options
  const app = await createTestApp({
    plugins: plugins ?? [
      queues({ adapter: queue.adapter }),
      events(),
      outbox({ database: Database, table: outboxMessages }),
    ],
    providers: [Shop, ...providers],
    ...rest,
  })
  apps.push(app)
  return { app, queue, shop: app.get(Shop), box: app.get(Outbox), db: app.get(Database).root }
}

const rows = async () =>
  (await client.query<Record<string, any>>('select * from outbox_messages order by id')).rows
const count = async (table: string) =>
  (await client.query<{ n: number }>(`select cast(count(*) as int) as n from ${table}`)).rows[0]!.n
/** As if the time of every claim and every wait had passed. */
const makeDue = () => client.query(`update outbox_messages set due_at = ${at(-1)}`)

/** Fakes the timers of the relay and not those that the test and the database use. */
const realSetTimeout = setTimeout
const pause = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms))
async function until(what: () => unknown | Promise<unknown>) {
  const end = Date.now() + 5_000
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`Never came true: ${what}`)
    await pause(5)
  }
}
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
/** Over HTTP `fetch` leaves some of its own, with which it keeps its connections. */
const expectNoTimers = () => onServer || expect(vi.getTimerCount()).toBe(0)

beforeEach(async () => {
  closeDatabase = () => {}
  client = newClient()
  await client.exec(createTables)
}, 60_000)
afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(apps.map((app) => app.close()))
  apps = []
  await client.close()
})

describe('writing', () => {
  test('a job is stored with the data as it commits, sent after that, and its row is gone', async () => {
    const seen: unknown[] = []
    @Injectable()
    class Mailer {
      @Consume(Mails)
      send(mail: { sku: string }, job: JobContext) {
        seen.push([mail, job.id, job.attempts])
      }
    }
    const { shop, box, queue } = await start({ providers: [Mailer] })
    let inside: unknown[] = []
    const { id } = await shop.transaction(async () => {
      await shop.insert({ sku: 'tea' })
      const job = await box.add(Mails, { sku: 'tea' }, { attempts: 5 })
      inside = [await box.messages(), queue.added.length]
      return job
    })
    expect(inside).toEqual([[], 0])
    await box.flush()
    await queue.idle()
    expect(seen).toEqual([[{ sku: 'tea' }, id, 5]])
    expect(queue.added[0]!.options).toEqual({ attempts: 5, backoff: 20, id })
    expect(await rows()).toEqual([])
    expect(await count('orders')).toBe(1)
  })

  test('without a flush it is sent at once, and not by the poll', async () => {
    const { shop, queue } = await start()
    fakeTimers()
    await shop.place('tea')
    await until(async () => queue.added.length === 1 && (await rows()).length === 0)
  })

  test('a rollback sends nothing, of any kind', async () => {
    const heard: unknown[] = []
    const { shop, box, queue, app } = await start()
    app.get(EventBus).on(Placed, (order) => heard.push(order))
    await expect(
      shop.transaction(async () => {
        await shop.insert({ sku: 'tea' })
        await box.add(Mails, { sku: 'tea' })
        await box.emit(Placed, { sku: 'tea' })
        await box.broadcast(Placed, { sku: 'tea' })
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    await box.flush()
    expect([await rows(), await count('orders'), queue.added, heard]).toEqual([[], 0, [], []])
  })

  test('outside a transaction it is an error, and nothing is sent or written', async () => {
    const { box, queue } = await start()
    await expect(box.add(Mails, { sku: 'tea' })).rejects.toThrow('call it inside transaction()')
    await expect(box.emit(Placed, { sku: 'tea' })).rejects.toThrow('call it inside transaction()')
    await expect(box.broadcast(Tick)).rejects.toThrow('call it inside transaction()')
    await box.flush()
    expect([await rows(), queue.added]).toEqual([[], []])
  })

  test('it names the plugin that is missing, and the transaction fails', async () => {
    const alone = await start({ plugins: [outbox({ database: Database, table: outboxMessages })] })
    const { shop, box } = alone
    await expect(shop.place('tea')).rejects.toThrow('needs the queues() plugin')
    await expect(shop.transaction(() => box.emit(Tick))).rejects.toThrow('needs the events() plugin')
    expect(await count('orders')).toBe(0)
    await expect(start({ plugins: [queues()] })).rejects.toThrow('no provider for Outbox')
    const { shop: held, box: unlinked } = await start({ plugins: [queues()], overrides: [testOutbox()] })
    await expect(held.place('tea')).rejects.toThrow('needs the outbox() plugin')
    await expect(unlinked.messages()).rejects.toThrow('needs the outbox() plugin')
  })

  test('a transaction that is run again after a serialization failure sends once', async () => {
    const { shop, box, queue } = await start()
    let runs = 0
    await shop.transaction(
      async () => {
        await box.add(Mails, { sku: `run ${++runs}` })
        if (runs === 1)
          throw Object.assign(new Error('could not serialize access'), {
            code: onSqlite ? 'SQLITE_BUSY' : '40001',
          })
      },
      { retry: 2 },
    )
    await box.flush()
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['run 2'])
  })

  test('a callback after the commit that throws does not keep the message', async () => {
    const { shop, box, queue } = await start()
    await shop.transaction(async () => {
      shop.afterCommit(() => {
        throw new Error('mine')
      })
      await box.add(Mails, { sku: 'tea' })
    })
    await box.flush()
    expect(queue.added).toHaveLength(1)
  })

  test('the commit does not wait for the queue', async () => {
    const { opened, open } = gate()
    const { shop, box, queue } = await start({ queue: spyQueue(() => opened) })
    await shop.place('tea')
    await until(() => queue.added.length === 1)
    await shop.place('milk')
    expect(await count('orders')).toBe(2)
    open()
    await box.flush()
    expect(await rows()).toEqual([])
  })
})

describe('savepoints', () => {
  savepointTests(async () => {
    const { app, box } = await start({ overrides: [testOutbox()] })
    return { database: app.get(Database), box }
  })
})

describe('a call that is not awaited', () => {
  test('is a part of the transaction all the same', async () => {
    const slow = z.object({ sku: z.string() }).refine(async () => {
      await pause(30)
      return true
    })
    const { shop, box, queue } = await start()
    await shop.transaction(async () => {
      void box.add(createQueue('slow', slow), { sku: 'tea' })
    })
    await box.flush()
    expect(queue.added).toHaveLength(1)
  })

  test('fails the transaction when it fails, and so does one whose error was caught', async () => {
    const { shop, box } = await start()
    await expect(
      shop.transaction(async () => {
        await shop.insert({ sku: 'tea' })
        void box.add(Mails, { sku: 7 as never })
        await pause(20) // it has failed by now, and is no unhandled rejection
      }),
    ).rejects.toThrow('invalid payload for queue mails')
    await expect(
      shop.transaction(async () => {
        await shop.insert({ sku: 'tea' })
        await box.add(Mails, { sku: 7 as never }).catch(() => {})
      }),
    ).rejects.toThrow('invalid payload for queue mails')
    expect(await count('orders')).toBe(0)
    // A savepoint is the way to go on without the message.
    await shop.transaction(async () => {
      await shop.insert({ sku: 'tea' })
      await shop.transaction(() => box.add(Mails, { sku: 7 as never })).catch(() => {})
    })
    expect(await count('orders')).toBe(1)
  })

  test('leaves no message when the transaction fails first', async () => {
    const checked = gate()
    const slow = z.object({ sku: z.string() }).refine(async () => {
      await checked.opened
      return true
    })
    const { shop, box } = await start({ overrides: [testOutbox()] })
    let pending: Promise<unknown> = Promise.resolve()
    const failed = shop.transaction(async () => {
      pending = box.add(createQueue('slow', slow), { sku: 'tea' }) // still checked when the error comes
      await box.add(Mails, { sku: 'tea' }) // ready to be written when it comes
      throw new Error('no')
    })
    await expect(failed).rejects.toThrow('no')
    checked.open()
    await expect(pending).rejects.toThrow('the transaction is over')
    // The next transaction has the same connection.
    await shop.transaction(() => box.add(Mails, { sku: 'next' }))
    expect(await rows()).toMatchObject([{ payload: '{"sku":"next"}' }])
  })

  test('is refused when the transaction is over', async () => {
    const { shop, box } = await start()
    const over = gate()
    let late: Promise<unknown> = Promise.resolve()
    await shop.transaction(async () => {
      late = over.opened.then(() => box.add(Mails, { sku: 'tea' }))
    })
    over.open()
    await expect(late).rejects.toThrow('the transaction is over')
    expect(await rows()).toEqual([])
  })
})

test('messages that cannot be written fail the transaction, with an error that has no payload', async () => {
  const { shop } = await start()
  await client.exec('alter table outbox_messages rename to elsewhere')
  const error = await shop.place('secret').catch((error: unknown) => error)
  expect(error).toMatchObject({ message: expect.stringContaining('could not be written to the outbox') })
  expect(inspect(error, { depth: 9 })).toContain(onSqlite ? 'no such table' : '42P01')
  expect(inspect(error, { depth: 9 })).not.toContain('secret')
  expect(await count('orders')).toBe(0)
})

/**
 * Makes the statement fail that deletes what was sent. The outbox runs its statements as SQL through
 * Drizzle: with `execute()` on PostgreSQL, and with `all()` on SQLite.
 */
function failDeletes(db: object, message: string) {
  const method = 'all' in db ? 'all' : 'execute'
  const own = (db as any)[method].bind(db)
  const broken = vi.fn(() => {
    throw new Error(message)
  })
  const spy = vi
    .spyOn(db as any, method)
    .mockImplementation((query: any) =>
      JSON.stringify(query.queryChunks[0]).includes('delete from') ? broken() : own(query),
    )
  return { broken, restore: () => spy.mockRestore() }
}

test('a database that is not of defineDatabase() is refused at the start', async () => {
  class Double {}
  const own = outbox({ database: Double as never, table: outboxMessages })
  await expect(start({ plugins: [own], providers: [Double] })).rejects.toThrow(
    'that defineDatabase() returned',
  )
})

describe('job ids', () => {
  test.each(['42', '-1', 'order:42', ''])('BullMQ would refuse %j, so the transaction fails', async (id) => {
    const { shop, box } = await start()
    const failed = shop.transaction(async () => {
      await shop.insert({ sku: 'tea' })
      await box.add(Mails, { sku: 'tea' }, { id })
    })
    await expect(failed).rejects.toThrow('which BullMQ refuses')
    expect([await count('orders'), await rows()]).toEqual([0, []])
    // Without the outbox the call itself fails, or the queue in memory takes it as before.
    const adapter = bullmq({ connection: {} })
    expect(() => adapter.check!('mails', id)).toThrow('which BullMQ refuses')
  })

  test('a queue name with a colon fails too, and other ids are fine', async () => {
    const { shop, box } = await start({ overrides: [testOutbox()] })
    await expect(shop.transaction(() => box.add(createQueue('a:b'), 1))).rejects.toThrow(`'a:b'`)
    for (const id of ['order-42', '042', '4.2', 'a:b:c']) {
      await shop.transaction(() => box.add(Mails, { sku: 'tea' }, { id }))
    }
    expect(await rows()).toHaveLength(4)
  })
})

describe('payloads', () => {
  const add = async (payload: any, queue: any = Free) => {
    const { shop, box, queue: spy } = await start()
    await shop.transaction(() => box.add(queue, payload))
    await box.flush()
    return spy.added[0]!.payload
  }

  test('arrive as JSON has them, with their order and every character', async () => {
    const payload = { b: 1, a: 'line\0\u2028 "\ud800', at: new Date(0), gone: undefined, n: [null, 1.5] }
    const sent = await add(payload)
    expect(JSON.stringify(sent)).toBe(JSON.stringify(payload))
    expect(Object.keys(sent)).toEqual(['b', 'a', 'at', 'n'])
  })

  test('are what they were when the call was made', async () => {
    const { shop, box, queue } = await start()
    const payload = { sku: 'tea' }
    await shop.transaction(async () => {
      const written = box.add(Mails, payload)
      payload.sku = 'changed'
      await written
    })
    await box.flush()
    expect(queue.added[0]!.payload).toEqual({ sku: 'tea' })
  })

  test('that JSON cannot carry are refused in the transaction, where the bug is', async () => {
    await expect(add(12n)).rejects.toThrow(/BigInt/)
    await expect(add(() => 1)).rejects.toThrow('is a function')
    // The memory queue would take a Date; Redis would give the consumer a string.
    await expect(add({ at: new Date() }, createQueue('dates', z.object({ at: z.date() })))).rejects.toThrow(
      'invalid payload for queue dates',
    )
    const coerced = createQueue('dates', z.object({ at: z.coerce.date() }))
    expect(await add({ at: new Date(0) }, coerced)).toEqual({ at: '1970-01-01T00:00:00.000Z' })
  })
})

describe('sending', () => {
  test('a message of a process that died is sent by another, with the same id', async () => {
    const died = await start({ overrides: [testOutbox()] })
    const { id } = await died.shop.place('tea')
    await died.app.close()
    expect(await rows()).toHaveLength(1)

    const { queue } = await start()
    await until(async () => (await rows()).length === 0)
    expect(queue.added).toMatchObject([{ queue: 'mails', payload: { sku: 'tea' }, options: { id } }])
  })

  test('the poll finds what no commit here announced', async () => {
    const other = await start({ overrides: [testOutbox()] })
    fakeTimers()
    const { queue } = await start()
    await pause(50)
    await other.shop.place('tea')
    await pause(50)
    expect(queue.added).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(5_000)
    await until(() => queue.added.length === 1)
  })

  test('a message that another relay has taken is left alone until its claim ends', async () => {
    const { opened, open } = gate()
    const first = await start({ queue: spyQueue(() => opened) })
    await first.shop.place('tea')
    await until(() => first.queue.added.length === 1)
    const second = await start()
    await second.box.flush()
    expect(second.queue.added).toHaveLength(0)

    // Dead, or cut off: after its time another one takes it, and the first keeps its hands off it.
    await makeDue()
    await first.shop.transaction(() => first.box.add(Free, 'next'))
    await until(() => first.queue.added.length === 2)
    expect(first.queue.added.map((job) => job.queue)).toEqual(['mails', 'free'])
    await second.box.flush()
    expect(second.queue.added.map((job) => job.options.id)).toContain(first.queue.added[0]!.options.id)
    open()
    await first.box.flush()
    expect(await rows()).toEqual([])
  })

  test('one that cannot be sent does not hold up the others, and stays', async () => {
    const log = memoryLog()
    let broken = true
    const queue = spyQueue(({ payload }) => {
      if (broken && payload.sku === 'bad') throw new Error('refused')
    })
    const { shop, box } = await start({ queue, logger: log.logger })
    await shop.place('bad')
    await box.flush()
    for (const sku of ['a', 'b']) await shop.place(sku)
    await box.flush()
    expect(await rows()).toMatchObject([{ payload: '{"sku":"bad"}', attempts: 1 }])
    const wait = (await client.query<{ s: number }>(`select ${DUE_IN} s from outbox_messages`)).rows[0]!.s
    expect(wait).toBeGreaterThan(0)
    expect(wait).toBeLessThanOrEqual(1)

    // Tried again, and logged once in a minute.
    for (let i = 0; i < 9; i++) {
      await makeDue()
      await box.flush()
    }
    expect((await rows())[0]!.attempts).toBe(10)
    const long = (await client.query<{ s: number }>(`select ${DUE_IN} s from outbox_messages`)).rows[0]!.s
    expect(long).toBeGreaterThan(29)
    expect(long).toBeLessThanOrEqual(60)
    const logged = log.of('could not be sent')
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ level: 'warn', fields: { kind: 'job', name: 'mails', attempt: 1 } })

    broken = false
    await makeDue()
    await box.flush()
    expect(await rows()).toEqual([])
  })

  test('many that were tried before do not keep a new message waiting', async () => {
    const writer = await start({ overrides: [testOutbox()] })
    await writer.shop.transaction(async () => {
      for (let i = 0; i < 150; i++) await writer.box.add(Mails, { sku: 'bad' })
    })
    await client.exec(`update outbox_messages set attempts = 3, tried = true, due_at = ${at(-3600)}`)
    await writer.shop.place('good')
    // It never answers, so what it has is the first look.
    const { queue } = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await until(() => queue.added.length > 0)
    expect(queue.added.map(({ payload }) => payload.sku)).toContain('good')
    expect(queue.added).toHaveLength(51)
  })

  test('a flood of new messages does not keep one waiting that a dead process had', async () => {
    const died = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await died.shop.place('old')
    await until(() => died.queue.added.length === 1)
    const writer = await start({ overrides: [testOutbox()] })
    await writer.shop.transaction(async () => {
      for (let i = 0; i < 150; i++) await writer.box.add(Mails, { sku: 'new' })
    })
    // The claim has ended, later than the new ones were written.
    await client.exec(`update outbox_messages set due_at = ${at(-3600)} where attempts = 0`)
    await client.exec(`update outbox_messages set due_at = ${at()} where attempts = 1`)
    const { queue } = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await until(() => queue.added.length > 0)
    expect(queue.added.map(({ payload }) => payload.sku)).toContain('old')
    expect(queue.added).toHaveLength(100)
  })

  test('all that were tried before are sent in one go when there is nothing else', async () => {
    const { shop, box, queue } = await start({ overrides: [testOutbox()] })
    await shop.transaction(async () => {
      for (let i = 0; i < 150; i++) await box.add(Mails, { sku: String(i) })
    })
    await client.exec('update outbox_messages set attempts = 1, tried = true')
    await box.flush()
    expect(queue.added).toHaveLength(150)
  })

  test('the last place is not given away, for new and tried messages could not share it', async () => {
    const { shop, box, queue } = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await shop.transaction(async () => {
      for (let i = 0; i < 99; i++) await box.add(Mails, { sku: String(i) })
    })
    await until(() => queue.added.length === 99)
    await shop.place('more')
    await pause(50)
    expect(queue.added).toHaveLength(99)
  })

  test('a look at the table reads its batch from the index, however much waits', async () => {
    await client.exec(`insert into outbox_messages (message_id, kind, name, payload, options, tried)
      with recursive numbers(n) as (values (1) union all select n + 1 from numbers where n < 20000)
      select 'x' || n, 'job', 'mails', '{"sku":"tea"}', '{"attempts":1,"backoff":1}', n % 2 = 0
      from numbers`)
    // A libSQL server refuses it.
    if (!onServer) await client.exec('analyze outbox_messages')
    let claim: [text: string, params: unknown[]] | undefined
    client.watch((...statement) => {
      if (statement[0].startsWith(CLAIM)) claim ??= statement
    })
    const { queue } = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await until(() => queue.added.length > 0)
    const [text, params] = claim!
    if (onSqlite) {
      const steps = (await client.query<{ detail: string }>(`explain query plan ${text}`, params)).rows
      const plan = steps.map(({ detail }) => detail).join('\n')
      expect(plan.match(/USING COVERING INDEX .* \(kind=\? AND tried=\? AND due_at<\?\)/g)).toHaveLength(2)
      expect(plan).toMatch(/SEARCH outbox_messages USING INTEGER PRIMARY KEY/)
      expect(plan).not.toMatch(/SCAN outbox_messages|ORDER BY/)
      return
    }
    const plan = (await client.query<{ 'QUERY PLAN': string }>(`explain ${text}`, params)).rows
      .map((row) => row['QUERY PLAN'])
      .join('\n')
    for (const tried of [true, false]) {
      expect(plan).toContain(`Index Cond: ((kind = 'job'::text) AND (tried = ${tried}) AND (due_at <=`)
    }
    expect(plan).not.toMatch(/Seq Scan|Sort/)
  })

  test('a queue that never answers gives its places back when the claims have ended', async () => {
    const log = memoryLog()
    fakeTimers()
    let answers = false
    const queue = spyQueue(() => (answers ? undefined : new Promise(() => {})))
    const { shop, box } = await start({ queue, logger: log.logger })
    await shop.transaction(async () => {
      for (let i = 0; i < 120; i++) await box.add(Mails, { sku: String(i) })
    })
    await until(() => queue.added.length === 100)
    await vi.advanceTimersByTimeAsync(55_000)
    await pause(50)
    expect(queue.added).toHaveLength(100)
    answers = true
    await until(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
      await makeDue()
      return (await rows()).length === 0
    })
    expect(new Set(queue.added.map(({ options }) => options.id)).size).toBe(120)
    expect(queue.added).toHaveLength(220)
    const lines = log.of('could not be sent')
    expect(lines[0]!.fields.error).toMatchObject({ message: 'No answer in 60 seconds' })
  })

  test('an answer that comes later still counts when it is good, and only then', async () => {
    fakeTimers()
    const answers: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
    const queue = spyQueue(() => new Promise<void>((resolve, reject) => answers.push({ resolve, reject })))
    const { shop } = await start({ queue })
    await shop.place('good')
    await shop.place('bad')
    await until(() => answers.length === 2)
    await client.exec(`update outbox_messages set due_at = ${at(-1)}`)
    const claimed = (await rows()).map((row) => row.due_at)
    await vi.advanceTimersByTimeAsync(60_000)
    // Given up: it is due again after a wait. That wait is half a second to a second of the database's time,
    // which may be over before a busy machine reads the row, so what counts is that `due_at` has moved on.
    await until(async () => (await rows()).every((row, i) => row.due_at > claimed[i]!))
    const [, before] = await rows()
    answers[0]!.resolve()
    answers[1]!.reject(new Error('late'))
    await until(async () => (await rows()).length === 1)
    await pause(20)
    expect(await rows()).toEqual([before])
    expect(queue.added).toHaveLength(2)
  })

  test('while the queue is down everything is kept, tried a batch at a time, and sent afterwards', async () => {
    let down = true
    const queue = spyQueue(() => {
      if (down) throw new Error('ECONNREFUSED')
    })
    const writer = await start({ overrides: [testOutbox()] })
    await writer.shop.transaction(async () => {
      for (let i = 0; i < 250; i++) await writer.box.add(Mails, { sku: String(i) })
    })
    const { box } = await start({ queue })
    await until(() => queue.added.length > 0)
    await pause(100)
    expect(queue.added).toHaveLength(100)
    expect(await rows()).toHaveLength(250)
    down = false
    queue.added.length = 0
    await makeDue()
    await box.flush()
    expect(await rows()).toEqual([])
    expect(new Set(queue.added.map(({ payload }) => payload.sku)).size).toBe(250)
    expect(queue.added).toHaveLength(250)
  })

  test('a queue that never answers gets each message once, at most 100, and the events go on', async () => {
    const heard: unknown[] = []
    const { opened, open } = gate()
    const { shop, box, queue, app } = await start({ queue: spyQueue(() => opened) })
    app.get(EventBus).on(Placed, (order) => heard.push(order))
    await shop.transaction(async () => {
      for (let i = 0; i < 120; i++) await box.add(Mails, { sku: String(i) })
      await box.emit(Placed, { sku: 'tea' })
    })
    await until(() => queue.added.length === 100 && heard.length === 1)
    await makeDue()
    await shop.place('more')
    await pause(50)
    expect(queue.added).toHaveLength(100)
    open()
    await box.flush()
    expect(await rows()).toEqual([])
    expect(new Set(queue.added.map(({ options }) => options.id)).size).toBe(121)
    expect(queue.added).toHaveLength(121)
  })

  test('what was sent and could not be deleted is not sent again here, and deleted later', async () => {
    const log = memoryLog()
    fakeTimers()
    const { shop, db, queue } = await start({ logger: log.logger })
    await pause(50)
    const { broken, restore } = failDeletes(db, 'connection lost')
    await shop.place('tea')
    await until(() => broken.mock.calls.length === 1)
    await makeDue()
    await shop.place('milk')
    await until(() => queue.added.length === 2 && broken.mock.calls.length === 2)
    expect(await rows()).toHaveLength(2)
    expect(log.of('cannot be deleted yet')).toHaveLength(1)
    restore()
    await vi.advanceTimersByTimeAsync(5_000)
    await until(async () => (await rows()).length === 0)
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['tea', 'milk'])
  })

  test('a failure that is reported late does not touch a claim that another relay has now', async () => {
    const { opened, open } = gate()
    const slow = spyQueue(async () => {
      await opened
      throw new Error('late')
    })
    const first = await start({ queue: slow })
    await first.shop.place('tea')
    await until(() => slow.added.length === 1)
    await client.query(`update outbox_messages set attempts = 2, due_at = ${at(50)}`)
    open()
    await first.box.flush()
    const [row] = (await client.query<{ s: number }>(`select ${DUE_IN} s from outbox_messages`)).rows
    expect(row!.s).toBeGreaterThan(40)
  })

  test('the payload is not in the log, whatever the error carries', async () => {
    const written: string[] = []
    const console_ = vi.spyOn(console, 'error').mockImplementation((line: string) => void written.push(line))
    const log = memoryLog()
    const redis = Object.assign(
      new Error(`ERR unknown command 'x', with args beginning with: 'secret'`, {
        cause: Object.assign(new Error('Failed query: insert $1\nparams: secret'), { params: ['secret'] }),
      }),
      { code: 'EREDIS', command: { name: 'evalsha', args: ['secret'] } },
    )
    const all = new AggregateError([redis], 'all failed')
    for (const [error, logger] of [
      [redis, log.logger],
      [all, log.logger],
      [{ payload: 'secret' }, log.logger],
      [redis, new ConsoleLogger()],
    ] as const) {
      const queue = spyQueue(() => {
        throw error
      })
      const { app, shop, box } = await start({ queue, logger })
      await shop.place('secret')
      await box.flush()
      await app.close()
      await client.exec('delete from outbox_messages')
    }
    console_.mockRestore()
    const lines = log.of('could not be sent')
    expect(lines).toHaveLength(3)
    const seen = inspect(lines, { depth: 9, showHidden: true }) + written.join('\n')
    expect(seen).not.toContain('secret')
    expect(lines[0]!.fields.error).toMatchObject({
      name: 'Error',
      message: `ERR unknown command 'x'`,
      code: 'EREDIS',
      stack: expect.stringContaining('outbox.test.ts'),
      cause: { message: 'Failed query: insert $1' },
    })
    expect(written).toHaveLength(1)
    expect(JSON.parse(written[0]!)).toMatchObject({ error: { code: 'EREDIS', cause: { name: 'Error' } } })
  })

  test('a table that cannot be read is logged once, and read again', async () => {
    const log = memoryLog()
    await client.exec('alter table outbox_messages rename to elsewhere')
    fakeTimers()
    const { queue } = await start({ logger: log.logger })
    await until(() => log.of('cannot be read').length === 1)
    await vi.advanceTimersByTimeAsync(5_000)
    await pause(50)
    expect(log.of('cannot be read')).toHaveLength(1)
    await client.exec('alter table elsewhere rename to outbox_messages')
    await client.exec(`insert into outbox_messages (message_id, kind, name, payload, options)
      values ('x', 'job', 'mails', '{"sku":"tea"}', '{"attempts":1,"backoff":1}')`)
    await vi.advanceTimersByTimeAsync(5_000)
    await until(() => queue.added.length === 1)
  })

  test('messages that stay are reported once a minute, whatever the reason', async () => {
    const log = memoryLog()
    await client.exec(`insert into outbox_messages (message_id, kind, name, options, created_at)
      values ('x', 'nobody sends this', 'x', '{}', ${at(-90)})`)
    fakeTimers()
    await start({ logger: log.logger })
    const tick = async () => {
      await vi.advanceTimersByTimeAsync(5_000)
      await pause(15)
    }
    for (let i = 0; i < 11; i++) await tick()
    expect(log.of('waiting to be sent')).toHaveLength(0)
    for (let i = 0; i < 12; i++) await tick()
    const lines = log.of('waiting to be sent')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ level: 'warn', fields: { waiting: 1 } })
    expect(lines[0]!.fields.oldestSeconds).toBeGreaterThanOrEqual(90)
  })
})

describe('events', () => {
  test('a listener gets the payload and the id, once its transaction has committed', async () => {
    const heard: unknown[] = []
    @Injectable()
    class Listener {
      @OnEvent(Placed)
      placed(order: { sku: string }, message?: EventMessage) {
        heard.push([order, message])
      }
      @OnEvent(Tick)
      tick(...all: unknown[]) {
        heard.push(all)
      }
    }
    const { shop, box, app } = await start({ providers: [Listener] })
    await shop.transaction(async () => {
      await box.emit(Placed, { sku: 'tea' })
      await box.emit(Tick)
      expect(heard).toEqual([])
    })
    await box.flush()
    expect(heard).toEqual([
      [{ sku: 'tea' }, { id: expect.stringMatching(/^[0-9a-f-]{36}$/) }],
      [undefined, { id: expect.any(String) }],
    ])
    await app.get(EventBus).emit(Placed, { sku: 'milk' })
    expect(heard[2]).toEqual([{ sku: 'milk' }, undefined])
  })

  test('a listener that throws is logged, and the event is not repeated', async () => {
    const log = memoryLog()
    const { shop, box, app } = await start({ logger: log.logger })
    app.get(EventBus).on(Placed, () => {
      throw new Error('mine')
    })
    await shop.transaction(() => box.emit(Placed, { sku: 'tea' }))
    await box.flush()
    expect(await rows()).toEqual([])
    expect(log.of('Event listener failed')).toHaveLength(1)
  })

  test('without a listener in the app nothing is written; a process without it leaves the event', async () => {
    const log = memoryLog()
    const writer = await start({ overrides: [testOutbox()], logger: log.logger })
    await writer.shop.transaction(() => writer.box.emit(Placed, { sku: 'nobody' }))
    expect(await rows()).toEqual([])
    await writer.shop.transaction(async () => {
      await writer.box.emit(Placed, { sku: 'nobody' })
      await writer.box.emit(Tick)
    })
    // Once for each event.
    expect(log.of('no listener in this app').map(({ level, fields }) => [level, fields.event])).toEqual([
      ['warn', 'order.placed'],
      ['warn', 'tick'],
    ])
    writer.app.get(EventBus).on(Placed, () => {})
    await writer.shop.transaction(() => writer.box.emit(Placed, { sku: 'tea' }))

    const older = await start()
    await older.box.flush()
    expect(await rows()).toMatchObject([{ name: 'order.placed', attempts: 1 }])
    await older.app.close()

    const heard: unknown[] = []
    const newer = await start()
    newer.app.get(EventBus).on(Placed, (order) => heard.push(order))
    await makeDue()
    await newer.box.flush()
    expect(heard).toEqual([{ sku: 'tea' }])
  })

  test('the claim of an event goes on while its listener runs', async () => {
    const { opened, open } = gate()
    fakeTimers()
    const { shop, box, app } = await start()
    let runs = 0
    app.get(EventBus).on(Placed, () => {
      runs++
      return opened
    })
    await shop.transaction(() => box.emit(Placed, { sku: 'tea' }))
    await until(() => runs === 1)
    await makeDue()
    await vi.advanceTimersByTimeAsync(5_000)
    await until(async () => (await rows())[0]!.due_at > new Date(Date.now() + 50_000))
    // However long it takes.
    await vi.advanceTimersByTimeAsync(120_000)
    await makeDue()
    await vi.advanceTimersByTimeAsync(5_000)
    await pause(30)
    open()
    await until(async () => (await rows()).length === 0)
    expect(runs).toBe(1)
  })

  test('a broadcast reaches every instance with one id, and is tried again until it is published', async () => {
    const shared = memoryTransport()
    let down = true
    const transport: EventTransport = {
      publish: (message) => {
        if (down) throw new Error('down')
        return shared.publish(message)
      },
      subscribe: (receive) => shared.subscribe(receive),
    }
    const plugins = () => [events({ transport }), outbox({ database: Database, table: outboxMessages })]
    const heard: Array<[string, unknown, string | undefined]> = []
    const listen = (name: string, app: App) =>
      app.get(EventBus).on(Placed, (order, message) => heard.push([name, order, message?.id]))
    const a = await start({ plugins: plugins() })
    const b = await start({ plugins: plugins() })
    listen('a', a.app)
    listen('b', b.app)
    await a.shop.transaction(() => a.box.broadcast(Placed, { sku: 'tea' }))
    await a.box.flush()
    expect(heard).toEqual([])
    down = false
    await makeDue()
    await a.box.flush()
    await until(() => heard.length === 2)
    const id = heard[0]![2]
    expect(id).toEqual(expect.any(String))
    expect(heard.sort()).toEqual([
      ['a', { sku: 'tea' }, id],
      ['b', { sku: 'tea' }, id],
    ])
    expect(await rows()).toEqual([])
  })
})

describe('traces and context', () => {
  test('a job and an event go on with the trace of the request that wrote them', async () => {
    const sdk = startSdk()
    @Controller('orders')
    class Orders {
      private shop = inject(Shop)
      @Post()
      place() {
        return this.shop.transaction(async () => {
          await this.shop.outbox.emit(Placed, { sku: 'tea' })
          return this.shop.outbox.add(Mails, { sku: 'tea' })
        })
      }
    }
    @Injectable()
    class Workers {
      @Consume(Mails)
      send() {}
      @OnEvent(Placed)
      placed() {}
    }
    const queue = spyQueue()
    const plugins = () => [
      otel(),
      queues({ adapter: queue.adapter }),
      events(),
      outbox({ database: Database, table: outboxMessages }),
    ]
    const options = { controllers: [Orders], providers: [Workers] }
    const writer = await start({ ...options, plugins: plugins(), overrides: [testOutbox()] })
    expect((await writer.app.request('/orders', { method: 'POST' })).status).toBe(201)
    await writer.app.close()

    // Another process, in the middle of something else.
    const relay = await start({ ...options, plugins: plugins(), overrides: [testOutbox()] })
    await trace.getTracer('test').startActiveSpan('unrelated', async (span) => {
      await relay.box.flush()
      span.end()
    })
    await queue.idle()
    const request = idOf(sdk.span('POST /orders'))
    const send = sdk.span('send mails')
    expect(parentOf(send)).toBe(request)
    expect(parentOf(sdk.span('process mails'))).toBe(idOf(send))
    const written = sdk.span('event.emit order.placed')
    expect(parentOf(written)).toBe(request)
    expect(parentOf(sdk.span('on order.placed'))).toBe(idOf(written))
    await sdk.stop()
  })

  test('otel() reports how many messages wait, and how old the oldest is', async () => {
    const sdk = startSdk({ delta: true })
    const queue = spyQueue(() => {
      throw new Error('Redis is down')
    })
    const { app, shop, box } = await start({
      queue,
      logger: false,
      plugins: [
        otel(),
        queues({ adapter: queue.adapter }),
        outbox({ database: Database, table: outboxMessages, maxAttempts: 3 }),
      ],
    })
    const gauge = async (name: string) =>
      Object.fromEntries(
        (await sdk.gauge(`hino.outbox.message.${name}`)).map(({ attributes, value }) => [
          attributes['hino.outbox.message.kind'],
          value,
        ]),
      )
    const none = { job: 0, emit: 0, broadcast: 0 }
    expect(await gauge('count')).toEqual(none)
    expect(await gauge('oldest_age')).toEqual(none)

    await shop.place('tea')
    await until(async () => (await rows())[0]?.tried === true)
    await box.flush()
    // One that was tried, whose turn is moved on, one that is new, and one that was given up.
    await client.query(`update outbox_messages set created_at = ${at(-3600)},
      due_at = ${at(60)}`)
    await client.query(`insert into outbox_messages (message_id, kind, name, options, created_at, due_at, tried)
      values ('n', 'job', 'mails', '{}', ${at(3600)}, ${at(3600)}, false),
        ('b', 'broadcast', 'tick', '{}', ${at(-600)}, ${at(-600)}, false),
        ('g', 'job', 'mails', '{}', ${at(-86400)}, ${NEVER}, true)`)
    expect(await gauge('count')).toEqual({ job: 2, emit: 0, broadcast: 1 })
    const age = await gauge('oldest_age')
    expect(age.job).toBeGreaterThanOrEqual(3600)
    expect(age.job).toBeLessThan(3700)
    expect(age.broadcast).toBeGreaterThanOrEqual(600)
    expect(age.broadcast).toBeLessThan(700)
    expect(age.emit).toBe(0)

    await app.close()
    expect(await gauge('count')).toEqual({})
    await sdk.stop()
  })

  test('a listener does not see what the request had in an AsyncLocalStorage', async () => {
    const tenant = new AsyncLocalStorage<string>()
    const seen: unknown[] = []
    const { shop, box, app } = await start()
    app.get(EventBus).on(Placed, () => seen.push(tenant.getStore(), app.get(Database).inTransaction))
    await tenant.run('acme', () => shop.transaction(() => box.emit(Placed, { sku: 'tea' })))
    await until(() => seen.length === 2)
    expect(seen).toEqual([undefined, false])
    await box.flush()
  })
})

describe('closing', () => {
  test('sends what was just committed, whatever the order of the plugins', async () => {
    for (const first of [true, false]) {
      const queue = spyQueue(() => pause(30))
      const own = outbox({ database: Database, table: outboxMessages })
      const rest = [queues({ adapter: queue.adapter }), events()]
      const { app, shop } = await start({ queue, plugins: first ? [own, ...rest] : [...rest, own] })
      const closed = vi.spyOn(queue.adapter, 'close')
      await shop.place('tea')
      await app.close()
      expect(queue.added).toHaveLength(1)
      expect(closed).toHaveBeenCalledOnce()
      expect(await rows()).toEqual([])
    }
  })

  test('waits five seconds for a queue that does not answer, keeps the message, and ends the poll', async () => {
    fakeTimers()
    const { app, shop, queue } = await start({ queue: spyQueue(() => new Promise(() => {})) })
    await shop.place('tea')
    await until(() => queue.added.length === 1)
    let closed = false
    const closing = app.close().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(4_900)
    await pause(20)
    expect(closed).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await closing
    expect(await rows()).toHaveLength(1)
    expectNoTimers()
  })

  test('nothing is sent once the queues are closed; the message waits for the next start', async () => {
    const queue = spyQueue()
    @Injectable()
    class Late {
      private shop = inject(Shop)
      async onApplicationShutdown() {
        await this.shop.place('late')
        await pause(30)
      }
    }
    const { app } = await start({ queue, providers: [Late] })
    await app.close()
    expect(queue.added).toEqual([])
    expect(await rows()).toHaveLength(1)
  })

  test('what a consumer commits while the queues stop is not given to a queue that is closing', async () => {
    const { opened, open } = gate()
    const queue = spyQueue()
    @Injectable()
    class Mailer {
      private shop = inject(Shop)
      @Consume(Mails)
      async send(mail: { sku: string }) {
        if (mail.sku !== 'tea') return
        await opened
        await this.shop.place('milk')
        await pause(30)
      }
    }
    // Listed first, the outbox stops last.
    const { app, shop } = await start({
      queue,
      providers: [Mailer],
      plugins: [outbox({ database: Database, table: outboxMessages }), queues({ adapter: queue.adapter })],
    })
    await shop.place('tea')
    await until(async () => queue.added.length === 1 && (await rows()).length === 0)
    const closing = app.close()
    await pause(30)
    open()
    await closing
    expect(queue.added).toHaveLength(1)
    expect(await rows()).toMatchObject([{ payload: '{"sku":"milk"}', attempts: 0 }])
  })

  test('a poll that is under way does not start another one', async () => {
    fakeTimers()
    const { app } = await start()
    await pause(30)
    vi.advanceTimersByTime(5_000)
    await app.close()
    expectNoTimers()
  })

  test.each([
    ['last', false],
    ['first', true],
  ])('a listener that takes long is waited for, with the outbox listed %s', async (_, first) => {
    fakeTimers()
    const { opened, open } = gate()
    const own = outbox({ database: Database, table: outboxMessages })
    const { app, shop, box } = await start({ plugins: first ? [own, events()] : [events(), own] })
    // The database is closed after the plugins: what comes then is too late.
    closeDatabase = () => failDeletes(app.get(Database).root, 'closed')
    let runs = 0
    app.get(EventBus).on(Placed, () => {
      runs++
      return opened
    })
    await shop.transaction(() => box.emit(Placed, { sku: 'tea' }))
    await until(() => runs === 1)
    const closing = app.close()
    await vi.advanceTimersByTimeAsync(5_000)
    open()
    await closing
    expect(await rows()).toEqual([])
  })

  test('a boot that fails leaves nothing running', async () => {
    fakeTimers()
    @Injectable()
    class Broken {
      onApplicationBootstrap() {
        throw new Error('no boot')
      }
    }
    await expect(start({ providers: [Broken] })).rejects.toThrow('no boot')
    expectNoTimers()
  })
})

describe('tests of an application', () => {
  test('testOutbox() keeps what would be sent, until flush()', async () => {
    const { shop, box, queue, app } = await start({ overrides: [testOutbox()] })
    app.get(EventBus).on(Placed, () => {})
    const { id } = await shop.place('tea')
    await shop.transaction(() => box.emit(Placed, { sku: 'tea' }))
    await pause(30)
    expect(queue.added).toEqual([])
    expect(await box.messages()).toEqual([
      { id, kind: 'job', name: 'mails', payload: { sku: 'tea' }, attempts: 0 },
      { id: expect.any(String), kind: 'emit', name: 'order.placed', payload: { sku: 'tea' }, attempts: 0 },
    ])
    await box.flush()
    expect(queue.added).toHaveLength(1)
    expect(await box.messages()).toEqual([])
  })

  test('flush() inside a transaction is an error, for nothing of it is written yet', async () => {
    const { shop, box, queue } = await start({ overrides: [testOutbox()] })
    await shop.transaction(async () => {
      await box.add(Mails, { sku: 'tea' })
      await expect(box.flush()).rejects.toThrow('flush() inside transaction()')
    })
    await box.flush()
    expect(queue.added).toHaveLength(1)
  })

  test('the id lets a consumer do its work once', async () => {
    const done: string[] = []
    @Injectable()
    class Mailer extends Repository('handled') {
      @Consume(Mails)
      send(mail: { sku: string }, job: JobContext) {
        return this.transaction(async () => {
          const [first] = await this.db
            .insert(this.table)
            .values({ id: job.id })
            .onConflictDoNothing()
            .returning()
          if (first) done.push(mail.sku)
        })
      }
    }
    const { shop, box, queue, app } = await start({ providers: [Mailer] })
    const { id } = await shop.place('tea')
    await box.flush()
    await queue.idle()
    // The same message again, as after a crash between the sending and the delete.
    await app.get(Queues).add(Mails, { sku: 'tea' }, { id })
    await queue.idle()
    expect(done).toEqual(['tea'])
  })
})

test('the data and the message are one: an own id, and a query on the table', async () => {
  const { shop, box, db } = await start({ overrides: [testOutbox()] })
  await shop.transaction(async () => {
    const order = await shop.insert({ sku: 'tea' })
    expect(await box.add(Mails, { sku: 'tea' }, { id: `order-${order.id}`, delay: 50 })).toEqual({
      id: 'order-1',
    })
  })
  const [row] = await db.select().from(outboxMessages).where(eq(outboxMessages.messageId, 'order-1'))
  expect(JSON.parse(row!.options)).toEqual({ attempts: 3, backoff: 20, delay: 50 })
  expect(await db.$count(orders, sql`true`)).toBe(1)
})

test('an app that does not serve writes, and leaves the sending to the one that does', async () => {
  const { app, queue } = await start({ serve: false })
  const heard: string[] = []
  app.get(EventBus).on(Placed, ({ sku }) => void heard.push(sku))
  const outboxService = app.get(Outbox)
  await app.get(Shop).transaction(async () => {
    await outboxService.add(Mails, { sku: 'a' })
    await outboxService.emit(Placed, { sku: 'a' })
  })
  // Long enough for a relay that was woken. On a slow machine this can only miss a fault.
  await pause(200)
  await app.close()
  expect(await rows()).toHaveLength(2)
  expect(queue.added).toHaveLength(0)
  expect(heard).toEqual([])
})
