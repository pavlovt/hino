// What SQLite adds to the repository layer: one connection and one queue, other processes on the same
// file, and the databases that are refused. What it has in common with PostgreSQL is in on-*.test.ts.

import { AsyncLocalStorage } from 'node:async_hooks'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import { defineRelations, sql } from 'drizzle-orm'
import { drizzle as onD1 } from 'drizzle-orm/d1'
import { drizzle as onLibsql } from 'drizzle-orm/libsql'
import { drizzle as synchronous } from 'drizzle-orm/node-sqlite'
import { drizzle as onPglite } from 'drizzle-orm/pglite'
import { check, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { drizzle as proxy } from 'drizzle-orm/sqlite-proxy'
import { build } from 'esbuild'
import { afterAll, afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { keepBackground } from '../../src/background.js'
import { Gate } from '../../src/drizzle/gate.js'
import { memoryDatabase, nodeSqlite } from '../../src/drizzle/node-sqlite.js'
import {
  DatabaseBusyError,
  type DatabaseOptions,
  databaseErrors,
  defineDatabase,
  InvalidCursorError,
} from '../../src/drizzle/sqlite.js'
import {
  type App,
  BadRequestException,
  createApp,
  type HttpException,
  type LogFields,
} from '../../src/index.js'
import { gate } from '../outbox/fixture.js'
import { relations as postgresRelations } from './schema.js'
import { type Driver, drivers, newFile, open, removeFiles, script } from './sqlite.connect.js'
import { createTables, relations, tags } from './sqlite.schema.js'
import { mixed, type SqliteDb, type Store, setUp, sleep } from './sqlite.shared.js'

/** The driver under `@libsql/client`, which is a dependency of that package. */
const Libsql = createRequire(createRequire(import.meta.url).resolve('@libsql/client'))('libsql') as {
  new (path: string): { close(): void }
  prototype: { exec(text: string): unknown }
}

const apps: App[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const child of children.splice(0)) child.kill()
  for (const app of apps.splice(0)) await app.close()
})
afterAll(removeFiles)

const lines: [level: string, message: string, fields: LogFields | undefined][] = []
const write = (level: string) => (message: string, fields?: LogFields) =>
  void lines.push([level, message, fields])
const logger = { debug() {}, info() {}, warn: write('warn'), error: write('error') }

async function start(connect: () => SqliteDb, options?: DatabaseOptions<typeof relations>) {
  lines.length = 0
  const { Database, Tags } = setUp(connect, options)
  const app = await createApp({ providers: [Database, Tags], logger })
  apps.push(app)
  return { app, database: app.get(Database), store: app.get(Tags) as Store }
}
/** An app on a new database that has the tables. */
async function fresh(driver: Driver, path?: string, options?: DatabaseOptions<typeof relations>) {
  const made = await start(() => open(driver, path), options)
  await script(made.database.root, createTables)
  return made
}

const thrown = async (work: PromiseLike<unknown> | (() => unknown)): Promise<Error> => {
  try {
    await (typeof work === 'function' ? work() : work)
  } catch (error) {
    return error as Error
  }
  throw new Error('Expected it to throw')
}
/** The errors of a query are in the `cause` of Drizzle's. */
const root = (error: unknown): Error =>
  (error as Error).cause ? root((error as Error).cause) : (error as Error)
const status = (error: unknown) =>
  (databaseErrors()(error, undefined as never) as HttpException | undefined)?.status
const never = () => new Promise<never>(() => {})
const labels = async (store: Store) =>
  (await store.findMany({ orderBy: { id: 'asc' } })).map(({ label }) => label)

const kinds = drivers.flatMap((driver) => [
  { name: `${driver} in memory`, driver, path: () => undefined },
  { name: `${driver} in a file`, driver, path: newFile },
])

describe.each(kinds)('the queue, on $name', ({ driver, path }) => {
  test('a plain write beside a transaction that is rolled back stays', async () => {
    const { store } = await fresh(driver, path())
    expect(await mixed(store, 0)).toEqual({ stored: 40, failed: [] })
    expect(new Set(await labels(store))).toEqual(new Set(['plain']))
    expect(await store.count()).toBe(40)
  })

  test('transactions at once that read, wait and write lose no update', async () => {
    const { store } = await fresh(driver, path())
    await store.insert({ id: 1, label: '0' })
    await Promise.all(
      Array.from({ length: 50 }, () =>
        store.transaction(async () => {
          const { label } = await store.getById(1, { lock: 'update' })
          await sleep(1)
          await store.update(1, { label: String(Number(label) + 1) })
        }),
      ),
    )
    expect(await labels(store)).toEqual(['50'])
  })

  test('a transaction that never ends: a 503 in time, health answers, and the app closes', async () => {
    const { app, database, store } = await fresh(driver, path(), { wait: 400 })
    const stuck = store.transaction(async () => {
      await store.insert({ id: 1 })
      await never()
    })
    stuck.catch(() => {})
    await sleep(20)

    const began = performance.now()
    expect(await app.health()).toMatchObject({ status: 'ok' })
    expect(performance.now() - began).toBeLessThan(200)
    const errors = await Promise.all([
      thrown(store.count()),
      thrown(store.insert({ id: 2 })),
      thrown(store.transaction(() => store.insert({ id: 3 }), { retry: 5 })),
    ])
    expect(performance.now() - began).toBeGreaterThan(300)
    // `retry` is no reason to wait again.
    expect(performance.now() - began).toBeLessThan(1_500)
    for (const error of errors) {
      expect(root(error)).toBeInstanceOf(DatabaseBusyError)
      expect(root(error).message).toMatch(/not free for 400 ms, because a transaction has it/)
      expect(status(error)).toBe(503)
    }
    expect(lines).toContainEqual(['warn', expect.stringMatching(/for a long time/), { ms: 200 }])
    // Now every query is refused, and the health says so.
    expect(await app.health()).toMatchObject({ status: 'error' })

    const waiting = thrown(store.count())
    apps.length = 0
    await app.close()
    expect(root(await waiting).message).toBe('hino: the SQLite database is closed.')
    expect(root(await thrown(() => database.root.select().from(tags))).message).toMatch(/closed/)
  })

  test('a health check does not queue behind a transaction that begins in the same moment', async () => {
    const { database, store } = await fresh(driver, path(), { wait: 400 })
    for (const isFirst of [true, false]) {
      for (let ticks = 0; ticks < 12; ticks++) {
        const go = gate()
        const hold = () => store.transaction(() => go.opened)
        const early = isFirst ? undefined : hold()
        const checks = [database.checkHealth()]
        const held = early ?? hold()
        // And at each step on the way of the transaction to the queue.
        for (let n = 0; n < ticks; n++) await Promise.resolve()
        checks.push(database.checkHealth())
        const late = sleep(200).then(() => 'late')
        expect(await Promise.race([Promise.all(checks).then(() => 'up'), late])).toBe('up')
        go.open()
        await held
      }
    }
  })

  test('`root` in a transaction throws, and where the context is lost it is refused in time', async () => {
    const { database, store } = await fresh(driver, path(), { wait: 200 })
    const all = () => database.root.select().from(tags)

    const inside = await thrown(store.transaction(async () => await all()))
    expect(root(inside).message).toMatch(/`root` was used inside transaction\(\).*Use `db`/)

    const elsewhere = AsyncLocalStorage.snapshot()
    const lost = await thrown(
      store.transaction(async () => {
        await store.insert({ id: 1 })
        await elsewhere(async () => await all())
      }),
    )
    expect(root(lost)).toBeInstanceOf(DatabaseBusyError)
    // It was rolled back, and the database is free again.
    expect(await all()).toEqual([])
  })

  test('no transaction stays open, however one ends', async () => {
    const { database, store } = await fresh(driver, path())
    await script(
      database.root,
      `create table lines (id integer primary key,
         tag_id integer references tags(id) deferrable initially deferred);
       create table refusing (id integer);
       create trigger refuse before insert on refusing begin select raise(rollback, 'refused'); end`,
    )
    const isFree = async () => {
      // A savepoint would be made and released in a transaction that was left open.
      await store.transaction(() => store.insert({ id: 1 }))
      await store.delete(1)
      expect(await store.count()).toBe(0)
    }

    await thrown(store.transaction(() => Promise.reject(new Error('no'))))
    await isFree()
    // The commit itself fails.
    const commit = await thrown(
      store.transaction(async () => {
        await store.insert({ id: 9 })
        await store.db.run(sql`insert into lines values (1, 77)`)
      }),
    )
    expect(root(commit).message).toMatch(/FOREIGN KEY/)
    await isFree()
    // An inner one that nobody waits for.
    let left: Promise<unknown> = Promise.resolve()
    const go = gate()
    await thrown(
      store.transaction(async () => {
        left = store.transaction(async () => {
          await store.insert({ id: 8 })
          await go.opened
        })
        left.catch(() => {})
        await sleep(5)
        throw new Error('the outer one')
      }),
    )
    go.open()
    await thrown(left)
    await isFree()
    // SQLite ends the whole transaction by itself: what comes after it must not be stored alone.
    let after: Error | undefined
    await thrown(
      store.transaction(async () => {
        await store.insert({ id: 7 })
        await thrown(() => store.db.run(sql`insert into refusing values (1)`))
        after = await thrown(store.insert({ id: 6 }))
      }),
    )
    expect(root(after).message).toMatch(/rolled this transaction back|transaction is closed/i)
    await isFree()
  })

  test('reads come through while transactions go on and on', async () => {
    const { store } = await fresh(driver, path(), { wait: 2_000 })
    let isOver = false
    let written = 0
    const steady = Array.from({ length: 5 }, async () => {
      while (!isOver) {
        await store.transaction(async () => {
          await store.upsert({ id: 1, label: String(++written) })
          await sleep(1)
        })
      }
    })
    const longest: number[] = []
    for (let n = 0; n < 30; n++) {
      const before = written
      await store.count()
      longest.push(written - before)
    }
    isOver = true
    await Promise.all(steady)
    // In the order of asking: the five that were there, and the one that each asked for meanwhile.
    expect(Math.max(...longest)).toBeLessThanOrEqual(10)
  })

  test('a write counts in one statement, and a cursor holds what the driver can send', async () => {
    const { store } = await fresh(driver, path())
    await store.insertMany([{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(await store.updateMany({ id: { gt: 1 } }, { label: 'x' })).toBe(2)
    expect(await store.deleteMany({ id: 1 })).toBe(1)
    const cursor = (text: string) => Buffer.from(text).toString('base64url')
    for (const made of ['[1e999]', '["1"]', '[{"$bigint":"1"}]', '[1.5]']) {
      expect(await thrown(store.paginate({ limit: 1, cursor: cursor(made) }))).toBeInstanceOf(
        InvalidCursorError,
      )
    }
  })

  test('an integer that a number cannot hold is an error, and `sql` can read it', async () => {
    const { database, store } = await fresh(driver, path())
    await store.insert({ id: Number.MAX_SAFE_INTEGER })
    expect(await store.findFirst()).toEqual({ id: Number.MAX_SAFE_INTEGER, label: null })
    await database.root.run(sql`insert into tags (id) values (1152921504606846976)`)
    expect(root(await thrown(store.findMany()))).toBeInstanceOf(RangeError)
    const [row] = await database.root.all<{ id: string }>(sql`select cast(max(id) as text) id from tags`)
    expect(row?.id).toBe('1152921504606846976')
  })
})

describe.each(drivers)('one file and several connections, on %s', (driver) => {
  /** Another process that does `mixed()`. */
  function beside(path: string, first: number) {
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('./sqlite.process.ts', import.meta.url)),
        driver,
        path,
        `${first}`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    children.push(child)
    let failure = ''
    child.stderr.on('data', (data) => {
      failure += data
    })
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const next = async () => {
      const { value, done } = await output.next()
      if (done) throw new Error(`The other process ended: ${failure}`)
      return value
    }
    return { ready: next, done: async () => JSON.parse(await next()) }
  }

  test('two processes: no plain write is lost, and none is undone', { timeout: 60_000 }, async () => {
    const path = newFile()
    const { store } = await fresh(driver, path)
    const others = [beside(path, 10_000), beside(path, 20_000)]
    for (const other of others) expect(await other.ready()).toBe('ready')
    const results = await Promise.all([mixed(store, 0), ...others.map((other) => other.done())])
    expect(results).toEqual(results.map(() => ({ stored: 40, failed: [] })))
    expect(await store.count()).toBe(120)
    expect(await store.count({ label: 'plain' })).toBe(120)
  })

  test('a process that starts during a write transaction waits for it', { timeout: 60_000 }, async () => {
    const path = newFile()
    const { store } = await fresh(driver, path)
    let other: ReturnType<typeof beside> | undefined
    await store.transaction(async () => {
      await store.insert({ id: 1, label: 'here' })
      other = beside(path, 10_000)
      expect(await other.ready()).toBe('ready')
      await sleep(300)
    })
    expect(await other!.done()).toEqual({ stored: 40, failed: [] })
    expect(await store.count()).toBe(41)
  })

  test('a second connection of the same process waits without holding it up', async () => {
    const path = newFile()
    const first = await fresh(driver, path)
    const second = await start(() => open(driver, path))
    const held = first.store.transaction(async () => {
      await first.store.insert({ id: 1, label: 'first' })
      // The timer comes: the driver of the second one does not wait by itself.
      await sleep(150)
    })
    await sleep(20)
    const read = await second.store.count()
    const write = second.store.insert({ id: 2, label: 'second' })
    const both = second.store.transaction(() => second.store.insert({ id: 3, label: 'third' }))
    await Promise.all([held, write, both])
    expect(read).toBe(0)
    expect(await labels(first.store)).toEqual(['first', 'second', 'third'])
    // The connection that was refused is as good as new.
    for (let id = 4; id < 20; id++) await second.store.insert({ id })
    expect(await first.store.count()).toBe(19)
  })

  test('what another one does not give back in time is a 503, and nothing was done', async () => {
    const path = newFile()
    const first = await fresh(driver, path)
    const second = await start(() => open(driver, path), { wait: 150 })
    let ran = 0
    const errors: Error[] = []
    await first.store.transaction(async () => {
      await first.store.insert({ id: 1 })
      errors.push(await thrown(second.store.insert({ id: 2 })))
      errors.push(
        await thrown(
          second.store.transaction(async () => {
            ran++
          }),
        ),
      )
    })
    for (const error of errors) {
      expect(root(error).message).toMatch(/BUSY|locked/i)
      expect(status(error)).toBe(503)
    }
    expect(ran).toBe(0)
    await second.store.insert({ id: 3 })
    expect(await first.store.count()).toBe(2)
  })
})

describe('libSQL', () => {
  type Client = ReturnType<typeof createClient>
  const refusal = () =>
    Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY', rawCode: 5 })

  test.each([
    ['a file gets a new connection', newFile, 1],
    ['a database in memory keeps its own, and its tables', () => ':memory:', 0],
  ])('after a refusal %s', async (_name, path, reconnected) => {
    const file = path()
    const client: Client = createClient({
      url: file === ':memory:' ? file : `file:${file.replaceAll('\\', '/')}`,
    })
    await client.executeMultiple(createTables)
    const execute = client.execute.bind(client) as (statement: any) => Promise<any>
    const reconnect = vi.spyOn(client, 'reconnect')
    let refusals = 1
    client.execute = (async (statement: any) => {
      if (String(statement.sql).startsWith('insert') && refusals-- > 0) throw refusal()
      return execute(statement)
    }) as never
    const { store } = await start(() => onLibsql({ client, relations }))
    await store.insert({ id: 1 })
    expect(reconnect).toHaveBeenCalledTimes(reconnected)
    expect(await store.count()).toBe(1)
  })

  test('a script that was busy halfway is not done again, and says that a part may be stored', async () => {
    const path = newFile()
    const first = await fresh('libSQL', path)
    const { database, store } = await start(() => open('libSQL', path))
    const { $client } = database.root as unknown as { $client: Client }
    const script = `insert into logs values (1, 'one'); update tags set label = 'two'`
    // The second statement is refused once: another process came between the two.
    const exec = Libsql.prototype.exec
    const spy = vi.spyOn(Libsql.prototype, 'exec').mockImplementationOnce(function (this: any, text: string) {
      const [one, two] = text.split(';')
      exec.call(this, one!)
      const other = new Libsql(path)
      exec.call(other, 'begin immediate')
      try {
        return exec.call(this, two!)
      } finally {
        exec.call(other, 'rollback')
        other.close()
      }
    })
    try {
      const error = await thrown($client.executeMultiple(script))
      expect(error).toBeInstanceOf(DatabaseBusyError)
      expect(error.message).toMatch(/during executeMultiple\(\)\. What came before that may be stored/)
      expect(error.message).not.toMatch(/nothing/i)
      expect(status(error)).toBe(503)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
    expect(await first.database.root.all(sql`select id from logs`)).toHaveLength(1)
    // The connection and the queue are as good as new.
    await store.insert({ id: 1 })
    await $client.executeMultiple(script)
    expect(await labels(store)).toEqual(['two'])
  })

  test('nor is a sync()', async () => {
    const client = createClient({ url: `file:${newFile().replaceAll('\\', '/')}` })
    const sync = vi.fn(async () => {
      throw refusal()
    })
    client.sync = sync
    await start(() => onLibsql({ client, relations }))
    await expect(client.sync()).rejects.toThrow(/during sync\(\)/)
    expect(sync).toHaveBeenCalledTimes(1)
  })

  test('two databases on one client share one queue', async () => {
    const client = createClient({ url: ':memory:' })
    const one = await start(() => onLibsql({ client, relations }))
    const two = await start(() => onLibsql({ client, relations }))
    await script(one.database.root, createTables)
    await Promise.all([mixed(one.store, 0), mixed(two.store, 10_000)])
    expect(await one.store.count({ label: 'plain' })).toBe(80)
    expect(await one.store.count()).toBe(80)
  })

  test('a transaction past the queue is refused, and so is a client without what the queue needs', async () => {
    const { database } = await fresh('libSQL')
    const { $client } = database.root as unknown as { $client: Client }
    await expect($client.transaction()).rejects.toThrow(/transaction\(\) of the `Database`/)

    const old = createClient({ url: ':memory:' })
    ;(old as { reconnect?: unknown }).reconnect = undefined
    expect(root(await thrown(start(() => onLibsql({ client: old, relations })))).message).toMatch(
      /has no reconnect\(\)\. For a file it needs @libsql\/client 0\.18/,
    )
    // One that is left to the garbage collector can crash the process: see the guide on libSQL.
    old.close()
  })
})

describe('nodeSqlite()', () => {
  const pragma = (db: { $client: DatabaseSync }, name: string) =>
    Object.values(db.$client.prepare(`pragma ${name}`).get()!)[0]

  test('sets WAL and keeps what is safe', () => {
    const db = nodeSqlite({ path: newFile(), relations })
    expect(['journal_mode', 'synchronous', 'foreign_keys'].map((name) => pragma(db, name))).toEqual([
      'wal',
      2,
      1,
    ])
    db.$client.close()
    const own = nodeSqlite({ path: newFile(), relations, wal: false })
    expect(pragma(own, 'journal_mode')).toBe('delete')
    own.$client.close()
  })

  test('says so when the file cannot be set to WAL', () => {
    const path = newFile()
    const other = new DatabaseSync(path)
    other.exec('create table t (id integer)')
    other.close()
    const prepare = DatabaseSync.prototype.prepare
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (
      this: DatabaseSync,
      text,
    ) {
      return prepare.call(this, text === 'pragma journal_mode = wal' ? 'pragma journal_mode' : text)
    })
    try {
      expect(() => nodeSqlite({ path, relations })).toThrow(/could not be set to WAL, it is "delete"/)
    } finally {
      spy.mockRestore()
    }
  })

  test('a transaction that is begun with SQL is refused, and ended', async () => {
    const { database, store } = await fresh('node:sqlite')
    expect(root(await thrown(() => database.root.run(sql`begin`))).message).toMatch(/Use transaction\(\)/)
    await store.insert({ id: 1 })
    expect((database.root as unknown as { $client: DatabaseSync }).$client.isTransaction).toBe(false)
  })

  test('a transaction that cannot be ended closes the connection, and the log says so', async () => {
    const { database, store } = await fresh('node:sqlite')
    const { $client } = database.root as unknown as { $client: DatabaseSync }
    const exec = $client.exec.bind($client)
    $client.exec = (text) => {
      if (text === 'rollback') throw new Error('disk I/O error')
      exec(text)
    }
    const prepare = $client.prepare.bind($client)
    $client.prepare = (text) => {
      if (text === 'rollback') throw new Error('disk I/O error')
      return prepare(text)
    }
    await thrown(store.transaction(() => Promise.reject(new Error('no'))))
    expect(lines).toContainEqual([
      'error',
      expect.stringMatching(/was closed: Error: disk I\/O error/),
      undefined,
    ])
    expect(root(await thrown(store.count())).message).toMatch(/closed/)
  })
})

describe('what is refused', () => {
  const d1 = { prepare() {}, batch() {}, exec() {}, dump() {} }
  const databases: [string, () => unknown, RegExp][] = [
    ['D1', () => onD1(d1 as never, { relations }), /D1 has no transactions that stay open/],
    ['a synchronous driver', () => synchronous({ relations }), /synchronous SQLite drivers.*nodeSqlite\(\)/],
    ['PostgreSQL', () => onPglite({ relations: postgresRelations }), /not one of Drizzle for SQLite/],
    ['another driver', () => proxy({} as never, { relations }), /This is another driver/],
  ]
  afterEach(() => keepBackground(() => {}))

  test.each(databases)('%s, when the app boots', async (_name, connect, message) => {
    const { Database } = defineDatabase(relations, connect as () => SqliteDb)
    expect(root(await thrown(createApp({ providers: [Database], logger: false }))).message).toMatch(message)
  })

  test.each(databases)('%s, where each request has a connection', async (_name, connect, message) => {
    const request = {}
    keepBackground(
      () => {},
      () => request,
    )
    const { Database } = defineDatabase(relations, connect as () => SqliteDb)
    const app = await createApp({ providers: [Database], logger: false })
    expect(root(await thrown(() => app.get(Database).root.select())).message).toMatch(message)
  })

  test('tables of PostgreSQL, and a `wait` that is no time', async () => {
    const own = defineDatabase(postgresRelations as never, never as never) as unknown as {
      Repository: (name: string) => unknown
    }
    expect(() => own.Repository('users')).toThrow(/for tables of `sqliteTable\(\)`/)
    for (const wait of [0, -1, Number.NaN, Infinity]) {
      expect(root(await thrown(start(() => open('node:sqlite'), { wait }))).message).toMatch(
        /`wait` is a number/,
      )
    }
  })
})

describe('databaseErrors: what SQLite says, and the names that Drizzle gives', () => {
  const seats = sqliteTable(
    'seats',
    {
      id: integer().primaryKey(),
      code: text().unique(),
      badge: text().unique('seats_own_badge'),
      hall: text(),
      row: integer(),
      place: integer(),
      title: text(),
      price: integer(),
      owner: text().notNull(),
    },
    (t) => [
      unique().on(t.hall, t.row),
      uniqueIndex('seats_place_index').on(t.place),
      uniqueIndex('seats_title_lower').on(sql`lower(${t.title})`),
      check('seats_price_positive', sql`${t.price} > 0`),
    ],
  )
  const pairs = sqliteTable('pairs', { a: integer(), b: integer() }, (t) => [
    primaryKey({ columns: [t.a, t.b] }),
  ])
  const holds = sqliteTable('holds', {
    seat: integer().references(() => seats.id, { onDelete: 'restrict' }),
  })
  const own = defineRelations({ seats, pairs, holds })
  defineDatabase(own, () => nodeSqlite({ relations: own }))

  const tables = `
    create table seats (id integer primary key, code text unique, badge text, hall text, row integer,
      place integer, title text, price integer, owner text not null,
      constraint seats_own_badge unique (badge), constraint seats_hall_row_unique unique (hall, row),
      constraint seats_price_positive check (price > 0));
    create unique index seats_place_index on seats (place);
    create unique index seats_title_lower on seats (lower(title));
    create table pairs (a integer, b integer, constraint pairs_pk primary key (a, b));
    create table holds (seat integer references seats (id) on delete restrict);
    create trigger seats_keep before delete on seats when old.owner = 'kept'
      begin select raise(abort, 'it is kept'); end;
    insert into seats values (1, 'c', 'b', 'h', 1, 1, 'Front', 5, 'ada');
    insert into seats (id, owner) values (2, 'kept');
    insert into pairs values (1, 2);
    insert into holds values (1);
  `
  const NAMES = [
    'seats_pk',
    'seats_code_unique',
    'seats_own_badge',
    'seats_hall_row_unique',
    'seats_place_index',
    'seats_title_lower',
    'seats_price_positive',
    'pairs_pk',
  ]
  const map = databaseErrors(Object.fromEntries(NAMES.map((name) => [name, name])))
  const answer = (error: unknown, mapper = map) => mapper(error, undefined as never) as HttpException

  test.each(drivers)('each constraint by its name, on %s', async (driver) => {
    const db = open(driver, ':memory:', { relations: own })
    onTestFinished(() => (db as unknown as { $client: { close(): void } }).$client.close())
    await script(db, `pragma foreign_keys = on; ${tables}`)
    const refused = (statement: string) => thrown(db.run(sql.raw(statement)))
    const insert = (columns: string, values: string) =>
      refused(`insert into seats (${columns}, owner) values (${values}, 'x')`)

    for (const [name, error] of [
      ['seats_pk', await insert('id', '1')],
      ['seats_code_unique', await insert('code', "'c'")],
      ['seats_own_badge', await insert('badge', "'b'")],
      ['seats_hall_row_unique', await insert('hall, row', "'h', 1")],
      ['seats_place_index', await insert('place', '1')],
      ['seats_title_lower', await insert('title', "'FRONT'")],
      ['seats_price_positive', await insert('price', '0')],
      ['pairs_pk', await refused('insert into pairs values (1, 2)')],
    ] as const) {
      expect([name, answer(error).status, answer(error).message]).toEqual([name, 409, name])
    }

    const check = await insert('price', '0')
    expect(answer(check, databaseErrors())).toBeUndefined()
    const made = databaseErrors({ seats_price_positive: () => new BadRequestException('Too cheap') })
    expect(answer(check, made)).toMatchObject({ status: 400, message: 'Too cheap' })

    // A missing row, and a row that others still refer to, which SQLite calls a trigger.
    for (const statement of ['insert into holds values (99)', 'delete from seats where id = 1']) {
      expect(answer(await refused(statement))).toMatchObject({
        status: 409,
        message: 'The row refers to a row that does not exist, or other rows still refer to it',
      })
    }
    // Not null, a trigger of one's own and a value of the wrong type stay a 500.
    for (const statement of [
      'insert into seats (id) values (9)',
      'delete from seats where id = 2',
      "insert into seats (id, owner) values ('nine', 'x')",
    ]) {
      expect([statement, answer(await refused(statement))]).toEqual([statement, undefined])
    }
  })

  test('by the message where a server gives no number, and a code that is not known stays a 500', () => {
    const failed = (fields: object, message: string) =>
      new Error('Failed query', { cause: Object.assign(new Error(message), fields) })
    const served = (message: string) =>
      answer(failed({ code: 'SQLITE_CONSTRAINT' }, `SQLITE_CONSTRAINT: SQLite error: ${message}`))

    expect(served('UNIQUE constraint failed: seats.hall, seats.row')).toMatchObject({
      status: 409,
      message: 'seats_hall_row_unique',
    })
    expect(served("UNIQUE constraint failed: index 'seats_title_lower'").message).toBe('seats_title_lower')
    expect(served('CHECK constraint failed: seats_price_positive').message).toBe('seats_price_positive')
    expect(served('FOREIGN KEY constraint failed').status).toBe(409)
    expect(served('NOT NULL constraint failed: seats.owner')).toBeUndefined()
    expect(served('it is kept')).toBeUndefined()
    // A server may send the name with its kind: the message says which.
    for (const [code, message, detail] of [
      [
        'SQLITE_CONSTRAINT_UNIQUE',
        'UNIQUE constraint failed: seats.hall, seats.row',
        'seats_hall_row_unique',
      ],
      ['SQLITE_CONSTRAINT_CHECK', 'CHECK constraint failed: seats_price_positive', 'seats_price_positive'],
      [
        'SQLITE_CONSTRAINT_PRIMARYKEY',
        'UNIQUE constraint failed: elsewhere.id',
        'A row with these values already exists',
      ],
    ] as const) {
      expect([code, answer(failed({ code }, message)).message]).toEqual([code, detail])
    }
    expect(
      answer(failed({ code: 'SQLITE_CONSTRAINT_NOTNULL' }, 'NOT NULL constraint failed: seats.owner')),
    ).toBeUndefined()
    // A table that no `defineDatabase()` has: there is no name, and it is still a conflict.
    expect(served('UNIQUE constraint failed: elsewhere.id').message).toBe(
      'A row with these values already exists',
    )
    for (const errcode of [19, 531, 1043, 1299, 1811, 2323, 3091]) {
      expect([errcode, answer(failed({ errcode }, 'refused'))]).toEqual([errcode, undefined])
    }
  })
})

describe('memoryDatabase', () => {
  const folder = mkdtempSync(join(tmpdir(), 'hino-migrations-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  mkdirSync(join(folder, '20260101000000_first'))
  writeFileSync(
    join(folder, '20260101000000_first', 'migration.sql'),
    'CREATE TABLE `tags` (`id` integer PRIMARY KEY, `label` text);--> statement-breakpoint\n' +
      "INSERT INTO `tags` VALUES (1, 'from the migration');",
  )

  test('a new database in memory for each app, with the migrations, and `connect` is not called', async () => {
    const { Database, Tags } = setUp(() => {
      throw new Error('connect was called')
    })
    const started = async () => {
      const override = await memoryDatabase(Database, { migrations: folder })
      const app = await createApp({ providers: [Database, Tags, override], logger })
      apps.push(app)
      return { database: app.get(Database), store: app.get(Tags) as Store }
    }
    const first = await started()
    await first.store.insert({ id: 2, label: 'only here' })
    const undone = first.database.transaction(async () => {
      await first.store.insert({ id: 3, label: 'undone' })
      throw new Error('on purpose')
    })
    expect((await thrown(undone)).message).toBe('on purpose')
    const second = await started()

    expect((await first.store.findMany()).map((tag) => tag.id)).toEqual([1, 2])
    expect((await second.store.findMany()).map((tag) => tag.label)).toEqual(['from the migration'])
    await first.database.checkHealth()
  })

  test('without migrations it is empty, and a class of its own is refused', async () => {
    const { Database, Tags } = setUp(() => open('node:sqlite'))
    const app = await createApp({
      providers: [Database, Tags, await memoryDatabase(Database)],
      logger,
    })
    apps.push(app)
    expect((await thrown(app.get(Tags).findMany())).cause).toMatchObject({
      message: 'no such table: tags',
    })
    class Other {}
    await expect(memoryDatabase(Other as never)).rejects.toThrow(/takes the `Database` class/)
  })
})

test('the entries: neither driver is loaded by hinojs/drizzle and hinojs/drizzle/sqlite', async () => {
  const importsOf = async (entry: string) => {
    const { metafile } = await build({
      entryPoints: [fileURLToPath(new URL(`../../src/drizzle/${entry}.ts`, import.meta.url))],
      bundle: true,
      packages: 'external',
      platform: 'node',
      format: 'esm',
      write: false,
      metafile: true,
      logLevel: 'silent',
    })
    return Object.values(metafile.outputs).flatMap(({ imports }) => imports.map(({ path }) => path))
  }
  const drivers = /^node:sqlite$|libsql|node-sqlite/
  expect((await importsOf('index')).filter((path) => drivers.test(path))).toEqual([])
  expect((await importsOf('sqlite')).filter((path) => drivers.test(path))).toEqual([])
  expect(await importsOf('node-sqlite')).toContain('node:sqlite')
})

test('the codes: busy and locked with their kinds, and the names that a server gives', () => {
  const failed = (fields: object) =>
    new Error('Failed query', { cause: Object.assign(new Error('refused'), fields) })
  for (const fields of [
    ...[5, 6, 261, 517, 773].flatMap((code) => [{ errcode: code }, { rawCode: code, code: 'SQLITE_X' }]),
    { code: 'SQLITE_BUSY' },
    { code: 'SQLITE_BUSY_SNAPSHOT' },
    { code: 'SQLITE_LOCKED' },
    { code: 'SQLITE_LOCKED_SHAREDCACHE' },
    { code: 'TRANSACTION_TIMEOUT' },
    { code: 'STREAM_EXPIRED' },
  ]) {
    expect([fields, status(failed(fields))]).toEqual([fields, 503])
  }
  expect(status(failed({ errcode: 1 }))).toBeUndefined()
  expect(status(failed({ code: '40001' }))).toBeUndefined()
})

test('the queue: `first` is done again when it failed, and who waits is served in order', async () => {
  let firsts = 0
  const queue = new Gate({
    probe() {},
    first() {
      if (++firsts === 1) throw new Error('not yet')
    },
  })
  await expect(queue.run(() => 1)).rejects.toThrow('not yet')
  const order: number[] = []
  await Promise.all([1, 2, 3].map((n) => queue.run(async () => void order.push(n))))
  expect([firsts, order]).toEqual([2, [1, 2, 3]])
})
