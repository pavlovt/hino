// The relay by itself: what flush() says when the table cannot be read, and what is left after stop().
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { events } from '../../src/events/index.js'
import { createApp, type Logger } from '../../src/index.js'
import { drizzleStore } from '../../src/outbox/drizzle.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { Relay } from '../../src/outbox/relay.js'
import { queues } from '../../src/queue/index.js'
import { createTables, gate, memoryLog, outboxMessages, relations, spyQueue } from './fixture.js'

let client: PGlite
/** Waited for before each statement. */
let before: (statement: string) => Promise<void> | undefined
let done: string[]
beforeEach(async () => {
  client = new PGlite()
  await client.exec(createTables)
  before = () => undefined
  done = []
  const query = client.query.bind(client)
  client.query = (async (statement: string, ...rest: []) => {
    await before(statement)
    const answer = await query(statement, ...rest)
    done.push(statement)
    return answer
  }) as typeof client.query
})
afterEach(async () => {
  vi.useRealTimers()
  if (!client.closed) await client.close()
})

const write = (kind: string, id: string) =>
  client.exec(
    `insert into outbox_messages (message_id, kind, name, options) values ('${id}', '${kind}', 'x', '{}')`,
  )
const relayOf = (deliver: ConstructorParameters<typeof Relay>[2]) =>
  new Relay(
    drizzleStore(drizzle({ client, relations }), outboxMessages),
    memoryLog().logger as Logger,
    deliver,
  )
const isDown = () => Promise.reject(new Error('the database is down'))

test('flush() rejects when the table cannot be read, after the other kinds are done', async () => {
  const sent: string[] = []
  const { open, opened } = gate()
  const relay = relayOf({
    job: async ({ messageId }) => void sent.push(messageId),
    emit: async ({ messageId }) => {
      await opened
      sent.push(messageId)
    },
  })
  await write('job', 'a')
  await write('emit', 'b')
  let asked = 0
  // The first look is the one for jobs.
  before = (statement) => (/^\s*(with|update)/i.test(statement) && asked++ === 0 ? isDown() : undefined)
  let ended = false
  const flushed = relay.flush().then(
    () => 'resolved',
    (error: Error) => {
      ended = true
      return error
    },
  )
  await vi.waitFor(() => expect(asked).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(ended).toBe(false)
  open()
  const error = (await flushed) as Error
  expect(error).toBeInstanceOf(Error)
  expect(error.message).toContain('hino: flush(): the table could not be read')
  expect(String((error.cause as Error).cause)).toContain('the database is down')
  expect(sent).toEqual(['b'])
  // The next one is not told of what went wrong before it.
  await relay.flush()
  expect(sent).toEqual(['b', 'a'])
  await relay.stop()
})

test('an app whose table cannot be read closes without an error', async () => {
  const { Database } = defineDatabase(relations, () => drizzle({ client, relations }))
  const log = memoryLog()
  const app = await createApp({
    logger: log.logger,
    providers: [Database],
    plugins: [
      queues({ adapter: spyQueue().adapter }),
      events(),
      outbox({ database: Database, table: outboxMessages }),
    ],
  })
  before = isDown
  await expect(app.get(Outbox).flush()).rejects.toThrow('the table could not be read')
  await app.close()
  expect(log.lines.filter(({ level }) => level === 'error')).toEqual([])
})

test('stop() without drain() leaves no timer behind', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const relay = relayOf({ job: async () => {} })
  relay.start()
  await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1))
  await relay.stop()
  expect(vi.getTimerCount()).toBe(0)
  const asked = done.length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(done).toHaveLength(asked)
  // And when it stops in the middle of a look.
  const other = relayOf({ job: async () => {} })
  other.start()
  await other.stop()
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
})

test('stop() waits for an outcome that comes while it waits for something else', async () => {
  const answer = gate()
  const count = gate()
  const remove = gate()
  const relay = relayOf({ job: () => answer.opened })
  await write('job', 'a')
  void relay.flush()
  await vi.waitFor(() => expect(done).toHaveLength(1))
  let removing = false
  before = (statement) => {
    if (!/^\s*delete/i.test(statement)) return count.opened
    removing = true
    return remove.opened
  }
  const counted = relay.counts()
  let stopped = false
  const stopping = relay.stop().then(() => {
    stopped = true
  })
  answer.open()
  await vi.waitFor(() => expect(removing).toBe(true))
  count.open()
  await counted
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(stopped).toBe(false)
  remove.open()
  await stopping
  expect(done.at(-1)).toMatch(/^\s*delete/i)
})

test('flush() after stop() says that nothing was looked at', async () => {
  const sent: string[] = []
  const relay = relayOf({ job: async ({ messageId }) => void sent.push(messageId) })
  await relay.stop()
  await write('job', 'a')
  await expect(relay.flush()).rejects.toThrow('the app is closed')
  expect(sent).toEqual([])
})

// A relay that was not started has no looks of every 5 seconds: on demand, and under `testOutbox()`.
test('flush() of a relay that was not started gives up a queue that does not answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const relay = relayOf({ job: () => new Promise<void>(() => {}) })
  await write('job', 'a')
  let ended = false
  const flushed = relay.flush().then(() => {
    ended = true
  })
  await vi.waitFor(() => expect(done).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(ended).toBe(false)
  await vi.advanceTimersByTimeAsync(40_000)
  await flushed
  // It is in the table for the next try, and nothing is left behind.
  expect((await client.query('select attempts from outbox_messages')).rows).toEqual([{ attempts: 1 }])
  expect(vi.getTimerCount()).toBe(0)
  await relay.stop()
})

test('flush() of a relay that was not started keeps the claim of a listener that runs on', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const { open, opened } = gate()
  const relay = relayOf({ emit: () => opened })
  await write('emit', 'b')
  const flushed = relay.flush()
  await vi.waitFor(() => expect(done).toHaveLength(1))
  const due = async () =>
    ((await client.query('select due_at from outbox_messages')).rows[0] as { due_at: Date }).due_at.getTime()
  const first = await due()
  await new Promise((resolve) => setImmediate(resolve))
  await vi.advanceTimersByTimeAsync(5_000)
  await vi.waitFor(async () => expect(await due()).toBeGreaterThan(first))
  // And for as long as it runs: 70 seconds are more than a claim.
  await vi.advanceTimersByTimeAsync(70_000)
  open()
  await flushed
  expect((await client.query('select 1 from outbox_messages')).rows).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
  await relay.stop()
})
