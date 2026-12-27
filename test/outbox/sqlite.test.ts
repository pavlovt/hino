// What SQLite adds to the outbox: the table it needs, several processes on one file, and what a transaction
// that has the database for long means. What it has in common with PostgreSQL is in on-*.test.ts.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { drizzle as onPglite } from 'drizzle-orm/pglite'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { defineDatabase as onPostgres } from '../../src/drizzle/index.js'
import { type DatabaseService, defineDatabase } from '../../src/drizzle/sqlite.js'
import { type App, type AppOptions, createApp } from '../../src/index.js'
import { Outbox, outbox, outboxTable, sqliteOutboxTable, testOutbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { relations as postgresRelations } from '../drizzle/schema.js'
import { type Driver, drivers, newFile, open, removeFiles, script } from '../drizzle/sqlite.connect.js'
import { gate, memoryLog, spyQueue } from './fixture.js'
import { createTables, NOW, orders, outboxMessages, relations } from './sqlite.fixture.js'

const Mails = createQueue<{ sku: string }>('mails')
const apps: App[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const child of children.splice(0)) child.kill('SIGKILL')
  await Promise.all(apps.splice(0).map((app) => app.close()))
})
afterAll(removeFiles)

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(what: () => unknown | Promise<unknown>, ms = 5_000) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`Never came true: ${what}`)
    await pause(10)
  }
}

interface Setup extends AppOptions {
  tables?: string
  path?: string
  queue?: ReturnType<typeof spyQueue>
  maxAttempts?: number
}
async function start(driver: Driver, setup: Setup = {}) {
  const { tables = createTables, path, queue = spyQueue(), maxAttempts, ...options } = setup
  const log = memoryLog()
  const db = open(driver, path, { relations })
  if (tables) await script(db, tables)
  const { Database } = defineDatabase(relations, () => db)
  const app = await createApp({
    logger: log.logger,
    ...options,
    providers: [Database, ...(options.providers ?? [])],
    plugins: [
      queues({ adapter: queue.adapter }),
      outbox({ database: Database, table: outboxMessages, ...(maxAttempts && { maxAttempts }) }),
    ],
  })
  apps.push(app)
  const box = app.get(Outbox)
  const database: DatabaseService<typeof relations> = app.get(Database)
  return {
    app,
    box,
    queue,
    log,
    database,
    place: (sku: string) =>
      database.transaction(async (tx) => {
        await tx.insert(orders).values({ sku })
        return box.add(Mails, { sku })
      }),
    exec: (text: string) => database.root.run(sql.raw(text)),
    skus: async () => (await box.messages()).map(({ payload }) => (payload as { sku: string }).sku),
  }
}

describe.each(drivers)('the table, on %s', (driver) => {
  // Each of these gives the id of a deleted row again, whatever words are around it.
  const plain = createTables.replace(
    'outbox_messages (id integer primary key autoincrement,',
    `outbox_messages (id integer primary key, -- no autoincrement
      "autoincrement" text default 'autoincrement', /* autoincrement */`,
  )

  test('without autoincrement the app does not start, and says what to do', async () => {
    expect(plain).toContain('-- no autoincrement')
    await expect(start(driver, { tables: plain })).rejects.toThrow(
      /the id of outbox_messages is not `autoincrement`.*never sent.*sqliteOutboxTable\(\)/,
    )
  })

  test('nor does flush() send from it, where nothing starts by itself', async () => {
    for (const options of [{ serve: 'on-demand' }, { providers: [testOutbox()] }] as const) {
      const { box, place, queue, skus } = await start(driver, { tables: plain, ...options } as Setup)
      await place('tea')
      await expect(box.flush()).rejects.toThrow('is not `autoincrement`')
      expect(queue.added).toEqual([])
      expect(await skus()).toEqual(['tea'])
    }
  })

  test('one that is made later is looked at before a message is taken from it', async () => {
    const { log, place, queue, skus, database } = await start(driver, { tables: '' })
    await until(() => log.of('cannot be read').length === 1)
    await script(database.root, plain)
    await place('tea')
    await pause(100)
    expect(queue.added).toEqual([])
    expect(await skus()).toEqual(['tea'])
  })

  test('a migration has autoincrement, in any case', async () => {
    const { place, queue } = await start(driver, {
      tables: createTables.replaceAll('autoincrement', 'AUTOINCREMENT'),
    })
    await place('tea')
    await until(() => queue.added.length === 1)
  })

  test('what was sent is deleted, and not another message that has its id now', async () => {
    for (const result of ['sent', 'failed', 'given up']) {
      const { opened, open: answer } = gate()
      const queue = spyQueue(async ({ payload }) => {
        if (payload.sku !== 'old') return new Promise(() => {})
        await opened
        if (result !== 'sent') throw new Error('no')
      })
      const { exec, place, box, database } = await start(driver, {
        queue,
        providers: [testOutbox()],
        ...(result === 'given up' && { maxAttempts: 1 }),
      })
      await place('old')
      const flushed = box.flush()
      await until(() => queue.added.length === 1)
      // A table that is made anew counts from the ids that it has: an outbox that was empty from 1.
      await exec('delete from outbox_messages')
      await exec('delete from sqlite_sequence')
      await place('new')
      // Taken by another relay meanwhile.
      await exec(`update outbox_messages set attempts = 1, tried = true, due_at = ${NOW} + 50000`)
      const before = await database.root.select().from(outboxMessages)
      expect(before).toMatchObject([{ id: 1, attempts: 1 }])
      answer()
      await flushed
      expect([result, await database.root.select().from(outboxMessages)]).toEqual([result, before])
    }
  })

  test('a commit is on the disk before its message is sent', async () => {
    const { database } = await start(driver, { path: newFile() })
    const [row] = await database.root.all<{ synchronous: number }>(sql`pragma synchronous`)
    expect(row).toMatchObject({ synchronous: 2 })
  })
})

test('a table of the other database is refused', async () => {
  const sqlite = defineDatabase(relations, () => open('node:sqlite', undefined, { relations }))
  const postgres = onPostgres(postgresRelations, () => onPglite({ relations: postgresRelations }))
  const boot = (database: unknown, table: unknown) =>
    createApp({
      logger: false,
      providers: [database as never],
      plugins: [outbox({ database, table } as never)],
    })
  await expect(boot(sqlite.Database, outboxTable())).rejects.toThrow('Use sqliteOutboxTable()')
  await expect(boot(postgres.Database, sqliteOutboxTable())).rejects.toThrow('Use outboxTable()')
})

describe.each(drivers)('a transaction that has the database for long, on %s', (driver) => {
  test('one relay sends each message once: it knows what it has taken', async () => {
    const { opened, open: answer } = gate()
    const { place, queue, database, exec, skus } = await start(driver, { queue: spyQueue(() => opened) })
    await place('tea')
    await until(() => queue.added.length === 1)
    const long = gate()
    const held = database.transaction(async (tx) => {
      // The claim runs out meanwhile.
      await tx.run(sql.raw(`update outbox_messages set due_at = ${NOW} - 1`))
      answer()
      await long.opened
    })
    await pause(100)
    long.open()
    await held
    await place('milk')
    await until(async () => (await skus()).length === 0)
    expect(queue.added.map(({ payload }) => payload.sku)).toEqual(['tea', 'milk'])
    await exec('select 1')
  })

  test('with another process the message may come twice, with one id, and it is not lost', async () => {
    const path = newFile()
    const { opened, open: answer } = gate()
    const first = await start(driver, { path, queue: spyQueue(() => opened) })
    const { id } = await first.place('tea')
    await until(() => first.queue.added.length === 1)
    await first.database.transaction(async (tx) => {
      await tx.run(sql.raw(`update outbox_messages set due_at = ${NOW} - 1`))
    })
    const second = await start(driver, { path, tables: '' })
    await until(() => second.queue.added.length === 1)
    answer()
    await until(async () => (await first.skus()).length === 0)
    expect([...first.queue.added, ...second.queue.added].map(({ options }) => options.id)).toEqual([id, id])
  })
})

describe.each(drivers)('two processes on one file, on %s', (driver) => {
  function run(path: string, name: string, count: number, kind: 'flaky' | 'sure') {
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('./sqlite.process.ts', import.meta.url)),
        ...[driver, path, name, String(count), kind],
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    )
    children.push(child)
    let failure = ''
    child.stderr.on('data', (data) => {
      failure += data
    })
    const ended = new Promise<string>((resolve) =>
      child.on('close', (code, signal) => resolve(signal ?? (code ? failure : 'done'))),
    )
    return { child, ended }
  }
  const sentIn = (path: string) =>
    existsSync(`${path}.sent`)
      ? readFileSync(`${path}.sent`, 'utf8')
          .trim()
          .split('\n')
          .map((line) => line.split(' ')[0]!)
      : []
  /** The database of the test, which sends nothing. */
  async function watcher() {
    const path = newFile()
    const { database, exec, skus } = await start(driver, { path, serve: false })
    const ordered = async () => (await database.root.select().from(orders)).map(({ sku }) => sku)
    return { path, exec, skus, ordered }
  }

  test('each message is sent once while nothing goes wrong', { timeout: 60_000 }, async () => {
    const { path, skus, ordered } = await watcher()
    const both = [run(path, 'a', 150, 'sure'), run(path, 'b', 150, 'sure')]
    expect(await Promise.all(both.map(({ ended }) => ended))).toEqual(['done', 'done'])
    const sent = sentIn(path)
    expect(sent).toHaveLength(300)
    expect([...sent].sort()).toEqual((await ordered()).sort())
    expect(await skus()).toEqual([])
  })

  test('with a queue that fails and a process that is killed none is lost', { timeout: 60_000 }, async () => {
    const { path, exec, skus, ordered } = await watcher()
    const dies = run(path, 'a', 400, 'flaky')
    const stays = run(path, 'b', 200, 'flaky')
    await until(() => sentIn(path).filter((sku) => sku.startsWith('a')).length > 50, 30_000)
    dies.child.kill('SIGKILL')
    await dies.ended
    // As if the minute of its claims were over.
    await exec(`update outbox_messages set due_at = ${NOW} where tried`)
    expect(await stays.ended).toBe('done')

    const sent = new Set(sentIn(path))
    const all = await ordered()
    expect(all.length).toBeGreaterThan(250)
    // At least once for what was committed, and never for what was rolled back.
    expect(all.filter((sku) => !sent.has(sku))).toEqual([])
    expect([...sent].filter((sku) => !all.includes(sku))).toEqual([])
    expect(await skus()).toEqual([])
  })
})
