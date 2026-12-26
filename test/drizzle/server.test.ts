// hinojs/drizzle against a PostgreSQL server: what needs two connections at once. PGlite has one
// connection, so two transactions never run at the same time in it, and it has no statement
// timeout.
// Needs a server: POSTGRES_URL=postgres://postgres:hino@127.0.0.1:5432/postgres pnpm test
import { eq, type SQL, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { databaseErrors, defineDatabase } from '../../src/drizzle/index.js'
import { type App, createApp, type HttpException, Injectable } from '../../src/index.js'
import { relations } from './schema.js'

const url = process.env.POSTGRES_URL

// The connection is made lazily: without POSTGRES_URL nothing connects.
const { Database, Repository } = defineDatabase(relations, () => drizzle(url!, { relations }))

@Injectable()
class AccountService extends Repository('accounts', { version: 'version' }) {}

/** A promise that the test resolves by hand, to put two transactions in an order. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const codeOf = (error: unknown) => ((error as Error).cause as { code?: string } | undefined)?.code
const statusOf = (error: unknown) =>
  (databaseErrors()(error, undefined as never) as HttpException | undefined)?.status

describe.skipIf(!url)('hinojs/drizzle on a PostgreSQL server', () => {
  let app: App
  let accounts: AccountService
  let ada: number
  let bob: number

  beforeAll(async () => {
    app = await createApp({ logger: false, providers: [Database, AccountService] })
    accounts = app.get(AccountService)
  })

  beforeEach(async () => {
    const { root } = app.get(Database)
    await root.execute(sql`drop table if exists accounts`)
    await root.execute(sql`create table accounts (id integer primary key generated always as identity,
      owner text not null unique, balance integer not null default 0, version integer not null default 0,
      note text)`)
    const rows = await accounts.insertMany([
      { owner: 'ada', balance: 100 },
      { owner: 'bob', balance: 100 },
    ])
    ada = rows[0]!.id
    bob = rows[1]!.id
  })

  test('an idle connection that the server cuts is a line in the log, and the next query has a new one', async () => {
    const lines: string[] = []
    const at = (message: string) => void lines.push(message)
    const other = await createApp({
      logger: { debug: at, info: at, warn: at, error: at },
      providers: [Database],
    })
    const { root } = other.get(Database)
    const pidOf = async () => {
      const { rows } = (await root.execute(sql`select pg_backend_pid() as pid`)) as {
        rows: { pid: number }[]
      }
      return rows[0]!.pid
    }
    const pid = await pidOf()
    await app.get(Database).root.execute(sql`select pg_terminate_backend(${pid})`)
    await expect.poll(() => lines, { timeout: 10_000 }).toEqual(['An idle database connection was lost'])
    expect(await pidOf()).not.toBe(pid)
    await other.close()
  })

  test('an app that closed no longer listens to a pool that lives on', async () => {
    const shared = drizzle(url!, { relations })
    const own = defineDatabase(relations, () => shared, { close: () => {} })
    const other = await createApp({ logger: false, providers: [own.Database] })
    expect(shared.$client.listenerCount('error')).toBe(1)
    await other.close()
    expect(shared.$client.listenerCount('error')).toBe(0)
    await shared.$client.end()
  })

  afterAll(async () => {
    await app?.get(Database).root.execute(sql`drop table if exists accounts`)
    await app?.close()
  })

  test('a locked row makes the second transaction wait, so no write is lost', async () => {
    const events: string[] = []
    const firstHasLock = gate()

    const withdraw = (name: string, hold?: () => Promise<void>) =>
      accounts.transaction(async () => {
        const account = await accounts.getById(ada, { lock: 'update' })
        events.push(`${name} read ${account.balance}`)
        if (hold) await hold()
        await accounts.update(ada, { balance: account.balance - 30 })
      })

    const first = withdraw('first', async () => {
      firstHasLock.open()
      await pause(150)
    })
    await firstHasLock.opened
    await Promise.all([first, withdraw('second')])

    expect(events).toEqual(['first read 100', 'second read 70'])
    expect((await accounts.getById(ada)).balance).toBe(40)
  })

  test('without a lock the same two transactions lose a write, which a version catches', async () => {
    const bothRead = [gate(), gate()]
    const withdraw = (mine: number, other: number) =>
      accounts.transaction(async () => {
        const account = await accounts.getById(ada)
        bothRead[mine]!.open()
        await bothRead[other]!.opened
        return accounts.update(ada, { balance: account.balance - 30 }, { version: account.version })
      })

    const results = await Promise.allSettled([withdraw(0, 1), withdraw(1, 0)])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    const failed = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect((failed.reason as Error).name).toBe('StaleRowError')
    expect(statusOf(failed.reason)).toBe(409)
    expect(await accounts.getById(ada)).toMatchObject({ balance: 70, version: 1 })
  })

  /** Two serializable transactions that each read both rows and then write one: a write skew. */
  const skew = (retry: number) => {
    const bothRead = [gate(), gate()]
    const attempts = [0, 0]
    const committed: number[] = []
    const run = (mine: number, other: number, id: number) =>
      accounts.transaction(
        async () => {
          const first = attempts[mine]!++ === 0
          const total = (await accounts.findMany()).reduce((sum, account) => sum + account.balance, 0)
          if (first) {
            bothRead[mine]!.open()
            await bothRead[other]!.opened
          }
          await accounts.update(id, { balance: total })
          accounts.afterCommit(() => committed.push(mine))
        },
        { isolationLevel: 'serializable', retry },
      )
    return { attempts, committed, done: Promise.allSettled([run(0, 1, ada), run(1, 0, bob)]) }
  }

  test('a serialization failure without `retry` is an error that the mapper makes a 409', async () => {
    const { done, committed } = skew(0)
    const results = await done

    const failed = results.filter((result) => result.status === 'rejected') as PromiseRejectedResult[]
    expect(failed).toHaveLength(1)
    expect(codeOf(failed[0]!.reason)).toBe('40001')
    expect(statusOf(failed[0]!.reason)).toBe(409)
    expect(committed).toHaveLength(1)
  })

  test('with `retry` the transaction that lost runs again, on what the other one committed', async () => {
    // More than a request would ask for: on a busy machine the two can fail on each other
    // more than once before one of them is through.
    const { done, attempts, committed } = skew(10)
    const results = await done

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled'])
    // The one that lost ran again; it may lose once more if the other has not committed yet.
    expect(attempts[0]! + attempts[1]!).toBeGreaterThanOrEqual(3)
    // Each callback ran once, though one transaction ran twice.
    expect(committed.sort()).toEqual([0, 1])
    // As if one had run after the other: 200, then 200 + 100.
    const balances = (await accounts.findMany()).map((account) => account.balance).sort()
    expect(balances).toEqual([200, 300])
  })

  test('a deadlock is run again too', async () => {
    const bothLocked = [gate(), gate()]
    const attempts = [0, 0]
    const move = (mine: number, other: number, from: number, to: number) =>
      accounts.transaction(
        async () => {
          const first = attempts[mine]!++ === 0
          await accounts.getById(from, { lock: 'update' })
          if (first) {
            bothLocked[mine]!.open()
            await bothLocked[other]!.opened
          }
          await accounts.getById(to, { lock: 'update' })
          await accounts.updateMany({ id: from }, { balance: sql`${accounts.table.balance} - 10` })
          await accounts.updateMany({ id: to }, { balance: sql`${accounts.table.balance} + 10` })
        },
        { retry: 2 },
      )

    await Promise.all([move(0, 1, ada, bob), move(1, 0, bob, ada)])

    expect(attempts[0]! + attempts[1]!).toBe(3)
    expect(await accounts.findMany({ orderBy: { id: 'asc' } })).toMatchObject([
      { balance: 100, version: 2 },
      { balance: 100, version: 2 },
    ])
  })

  test('a statement that a timeout stops, and a lock that is not given, are a 503', async () => {
    const stopped = await accounts
      .transaction(async () => {
        await accounts.db.execute(sql`set local statement_timeout = 50`)
        await accounts.db.execute(sql`select pg_sleep(2)`)
      })
      .catch((error: unknown) => error)
    expect(codeOf(stopped)).toBe('57014')
    expect(statusOf(stopped)).toBe(503)

    const held = gate()
    const release = gate()
    const holder = accounts.transaction(async () => {
      await accounts.getById(ada, { lock: 'update' })
      held.open()
      await release.opened
    })
    await held.opened
    const refused = await accounts
      .transaction(() =>
        accounts.db
          .select()
          .from(accounts.table)
          .where(eq(accounts.table.id, ada))
          .for('update', { noWait: true }),
      )
      .catch((error: unknown) => error)
    // A table that is used as a queue: the rows that nobody else is working on.
    const free = await accounts.transaction(() =>
      accounts.db.select().from(accounts.table).for('update', { skipLocked: true }),
    )
    release.open()
    await holder

    expect(codeOf(refused)).toBe('55P03')
    expect(statusOf(refused)).toBe(503)
    expect(free.map((account) => account.id)).toEqual([bob])
  })

  test('what a parameter cannot be is a 400; what the SQL or the table refuses is the application’s', async () => {
    const { db } = accounts
    const refusal = (query: SQL) =>
      db
        .transaction((tx) => tx.execute(query))
        .then(
          () => undefined,
          (error: unknown) => error,
        )
    await db.execute(sql`drop table if exists hino_values`)
    await db.execute(sql`create table hino_values (
      small smallint, amount numeric(5, 2), short varchar(3), day date, uid uuid, data jsonb,
      needed text not null default '', stock int constraint hino_stock check (stock >= 0)
    )`)
    await db.execute(sql`insert into hino_values (stock) values (2147483647)`)
    try {
      const set = (column: string, value: unknown) =>
        refusal(sql`update hino_values set ${sql.identifier(column)} = ${value}`)
      const clients: [string, unknown, string][] = [
        ['small', 40_000, '22003'],
        ['small', 'abc', '22P02'],
        ['uid', 'abc', '22P02'],
        ['day', 'abc', '22007'],
        ['day', '2024-02-31', '22008'],
        ['needed', 'a\0b', '22021'],
        ['data', JSON.stringify('a\0b'), '22P05'],
      ]
      for (const [column, value, code] of clients) {
        const error = await set(column, value)
        expect([column, value, codeOf(error), statusOf(error)]).toEqual([column, value, code, 400])
      }
      const applications: [unknown, string][] = [
        [await refusal(sql`update hino_values set stock = stock + ${1}`), '22003'],
        [await refusal(sql`select 'abc $1'::int`), '22P02'],
        [await set('amount', '12345'), '22003'],
        [await set('short', 'too long'), '22001'],
        [await set('needed', null), '23502'],
        [await set('stock', -1), '23514'],
      ]
      for (const [error, code] of applications) {
        expect([codeOf(error), statusOf(error)]).toEqual([code, undefined])
      }
      const named = databaseErrors({ hino_stock: 'Not enough' })(await set('stock', -1), undefined as never)
      expect(named).toMatchObject({ status: 409, message: 'Not enough' })
    } finally {
      await db.execute(sql`drop table hino_values`)
    }
  })
})
