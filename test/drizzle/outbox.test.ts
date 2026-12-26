// hinojs/outbox against a PostgreSQL server: several connections at once, and a process that is
// killed. The rest is in test/outbox, on PGlite.
// Needs a server: POSTGRES_URL=postgres://postgres:hino@127.0.0.1:5432/postgres pnpm test
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { type App, createApp } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { Outbox, outbox, testOutbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { startSdk } from '../otel/sdk.js'
import {
  createTables,
  dropTables,
  gate,
  orders,
  outboxMessages,
  relations,
  spyQueue,
} from '../outbox/fixture.js'
import { savepointTests } from '../outbox/savepoints.js'

const url = process.env.POSTGRES_URL
const { Database } = defineDatabase(relations, () => drizzle(url!, { relations }))
const Mails = createQueue<{ sku: string }>('mails')
const root = fileURLToPath(new URL('../../', import.meta.url))

/** Runs test/outbox/crash.ts until it is dead, and returns the id it printed. */
function crash(moment: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'test/outbox/crash.ts', moment], {
      cwd: root,
      env: { ...process.env, POSTGRES_URL: url },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let out = ''
    child.stdout.on('data', (data) => {
      out += String(data)
    })
    child.on('error', reject)
    child.on('close', () => resolve(out))
  })
}

describe.skipIf(!url)('hinojs/outbox on a PostgreSQL server', () => {
  let client: Client
  let apps: App[] = []

  async function start(options: { queue?: ReturnType<typeof spyQueue>; held?: boolean } = {}) {
    const { queue = spyQueue() } = options
    const app = await createApp({
      logger: false,
      providers: [Database, ...(options.held ? [testOutbox()] : [])],
      plugins: [queues({ adapter: queue.adapter }), outbox({ database: Database, table: outboxMessages })],
    })
    apps.push(app)
    return { app, queue, box: app.get(Outbox), database: app.get(Database) }
  }
  const left = async () => (await client.query('select * from outbox_messages order by id')).rows

  beforeAll(async () => {
    client = new Client({ connectionString: url })
    await client.connect()
  })
  beforeEach(async () => {
    await client.query(dropTables)
    await client.query(createTables)
  })
  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()))
    apps = []
  })
  afterAll(async () => {
    await client?.query(dropTables)
    await client?.end()
  })

  test('a process is killed after the commit: the data is there, and another process sends the job', async () => {
    const id = await crash('committed')
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await client.query('select sku from orders')).rows).toEqual([{ sku: 'tea' }])
    expect(await left()).toMatchObject([{ message_id: id, attempts: 0 }])

    const { queue } = await start()
    await expect.poll(left, { timeout: 10_000 }).toEqual([])
    expect(queue.added).toMatchObject([{ queue: 'mails', payload: { sku: 'tea' }, options: { id } }])
  }, 60_000)

  test.each(['taken', 'sent'])(
    'a process is killed with the message %s: it comes free, and comes with its id',
    async (moment) => {
      const id = await crash(moment)
      expect(await left()).toMatchObject([{ message_id: id, attempts: 1 }])

      const { queue, box } = await start()
      await box.flush()
      expect(queue.added).toEqual([]) // the claim still holds: nobody knows that the process is dead
      const free = await client.query(
        'select extract(epoch from due_at - now())::int as s from outbox_messages',
      )
      expect(free.rows[0].s).toBeLessThanOrEqual(60)
      await client.query(`update outbox_messages set due_at = due_at - interval '60 seconds'`)
      await box.flush()
      expect(queue.added).toMatchObject([{ options: { id } }])
      expect(await left()).toEqual([])
    },
    60_000,
  )

  test('four relays on one table send each message once', async () => {
    const all = await Promise.all([start(), start(), start(), start()])
    await Promise.all(
      all.flatMap(({ database, box }, app) =>
        Array.from({ length: 50 }, (_, n) =>
          database.transaction(async () => {
            for (const part of ['a', 'b', 'c']) await box.add(Mails, { sku: `${app}-${n}-${part}` })
          }),
        ),
      ),
    )
    // Everybody looks, again and again, while it is sent.
    while ((await left()).length > 0) await Promise.all(all.map(({ box }) => box.flush()))
    const sent = all.flatMap(({ queue }) => queue.added.map(({ payload }) => payload.sku))
    expect(sent).toHaveLength(600)
    expect(new Set(sent).size).toBe(600)
  }, 60_000)

  test('otel() counts a long backlog up to a limit, by the index', async () => {
    const sdk = startSdk()
    const statements: { query: string; params: unknown[] }[] = []
    const { Database: Watched } = defineDatabase(relations, () =>
      drizzle(url!, {
        relations,
        logger: { logQuery: (query, params) => void statements.push({ query, params }) },
      }),
    )
    // Due in an hour, so that no relay takes them.
    await client.query(`insert into outbox_messages (message_id, kind, name, options, created_at, due_at, tried)
      select n, 'job', 'mails', '{}', now() - n * interval '1 second', now() + interval '1 hour', true
      from generate_series(1, 30000) n`)
    await client.query('analyze outbox_messages')
    const app = await createApp({
      logger: false,
      providers: [Watched],
      plugins: [otel(), queues(), outbox({ database: Watched, table: outboxMessages })],
    })
    apps.push(app)
    const points = await sdk.gauge('hino.outbox.message.count')
    expect(points.find(({ attributes }) => attributes['hino.outbox.message.kind'] === 'job')?.value).toBe(
      10_000,
    )
    const [statement, ...more] = statements.filter(({ query }) => query.includes('least(count'))
    expect(more).toEqual([])
    const { rows } = await client.query(`explain ${statement!.query}`, statement!.params)
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n')
    expect(plan).not.toContain('Seq Scan')
    expect(plan.match(/using outbox_messages_kind_tried_due_at_id_index/g)).toHaveLength(6)
    await sdk.stop()
  }, 60_000)

  test('relays that wake up on one backlog share it', async () => {
    const writer = await start({ held: true })
    await writer.database.transaction(async () => {
      for (let n = 0; n < 1000; n++) await writer.box.add(Mails, { sku: String(n) })
    })
    const relays = await Promise.all([start(), start(), start()])
    while ((await left()).length > 0) await Promise.all(relays.map(({ box }) => box.flush()))
    const sent = relays.flatMap(({ queue }) => queue.added.map(({ payload }) => payload.sku))
    expect(sent).toHaveLength(1000)
    expect(new Set(sent).size).toBe(1000)
    expect(relays.filter(({ queue }) => queue.added.length > 0).length).toBeGreaterThan(1)
  }, 60_000)

  test('a transaction that commits late is sent, though later ids are gone already', async () => {
    const { database, box, queue } = await start()
    await client.query('begin')
    await client.query(`insert into outbox_messages (message_id, kind, name, payload, options)
      values ('x', 'job', 'mails', '{"sku":"written first"}', '{"attempts":1,"backoff":1}')`)
    await database.transaction(() => box.add(Mails, { sku: 'written second' }))
    await box.flush()
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['written second'])
    await client.query('commit')
    await box.flush()
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['written second', 'written first'])
  })

  test('it is sent when the transaction commits, not at the next look at the table', async () => {
    const { database, box, queue } = await start()
    await database.transaction(async () => {
      await box.add(Mails, { sku: 'tea' })
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(queue.added).toEqual([])
    })
    await expect.poll(() => queue.added.length, { timeout: 2_000 }).toBe(1)
  })

  test('a call that is not awaited leaves no message behind, whenever the transaction fails', async () => {
    const { database, box } = await start({ held: true })
    // The error comes a little later each time: before, while and after the insert is given to
    // the connection. One that ran after the rollback would stay.
    for (let steps = 0; steps < 60; steps++) {
      const failed = database.transaction(async () => {
        void box.add(Mails, { sku: 'orphan' })
        for (let step = 0; step < steps; step++) await undefined
        throw new Error('no')
      })
      await expect(failed).rejects.toThrow('no')
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await left()).toEqual([])
  })

  savepointTests(() => start({ held: true }))

  test('more messages than one statement can take are written in several', async () => {
    const { database, box } = await start({ held: true })
    await database.transaction(async () => {
      for (let n = 0; n < 14_001; n++) void box.add(Mails, { sku: String(n) })
    })
    const found = await client.query(
      `select count(*)::int as n from outbox_messages where payload = '{"sku":"' || id - 1 || '"}'`,
    )
    expect(found.rows).toEqual([{ n: 14_001 }])
  }, 60_000)

  test('a row that someone has locked is passed over, and does not hold up the others', async () => {
    const writer = await start({ held: true })
    await writer.database.transaction(async () => {
      for (const sku of ['a', 'b']) await writer.box.add(Mails, { sku })
    })
    await client.query('begin')
    await client.query('select 1 from outbox_messages order by id limit 1 for update')
    const { box, queue } = await start()
    await box.flush()
    await expect.poll(() => queue.added.map(({ payload }) => payload.sku)).toEqual(['b'])
    await client.query('commit')
    await box.flush()
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['b', 'a'])
  })

  test('no transaction is open while the queue is asked', async () => {
    const { opened, open } = gate()
    const { database, box, queue } = await start({ queue: spyQueue(() => opened) })
    await database.transaction(async (tx) => {
      await tx.insert(orders).values({ sku: 'tea' })
      await box.add(Mails, { sku: 'tea' })
    })
    await expect.poll(() => queue.added.length).toBe(1)
    const found = await client.query(
      `select state from pg_stat_activity where datname = current_database() and xact_start is not null
        and pid <> pg_backend_pid() and query like '%outbox_messages%'`,
    )
    expect(found.rows).toEqual([])
    open()
    await box.flush()
    expect(await left()).toEqual([])
  })
})
