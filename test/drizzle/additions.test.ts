// hinojs/drizzle, the additions of M26: a transaction that is run again, row locks, a version column,
// writes by filter, batches, pages by number and the query logger. On PostgreSQL in memory here, and on
// SQLite in on-*.test.ts. What needs two connections at once is in server.test.ts.
import { defineRelations, sql } from 'drizzle-orm'
import { bigint, doublePrecision, integer, pgTable, real } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { describe, expect, test } from 'vitest'
import { defineDatabase as onPostgres, queryLogger, StaleRowError } from '../../src/drizzle/index.js'
import { pageNumberQuery, pagesOf } from '../../src/drizzle/zod.js'
import {
  type App,
  type AppOptions,
  createApp,
  type HttpException,
  Injectable,
  inject,
  type LogFields,
  NotFoundException,
} from '../../src/index.js'
import {
  connect,
  createTables,
  databaseErrors,
  defineDatabase,
  emptyDatabase,
  exec,
  onSqlite,
  relations,
} from './database.js'

const { Database, Repository } = defineDatabase(relations, () => connect())

@Injectable()
class AccountService extends Repository('accounts', { version: 'version' }) {}
@Injectable()
class NoteService extends Repository('notes') {}
@Injectable()
class UserService extends Repository('users') {}
@Injectable()
class MembershipService extends Repository('memberships', { key: ['userId', 'orgSlug'] }) {}
@Injectable()
class LogService extends Repository('logs') {}
@Injectable()
class TagService extends Repository('tags') {}

async function build(options: AppOptions = {}) {
  const app = await createApp({
    logger: false,
    ...options,
    providers: [...(options.providers ?? []), await emptyDatabase(Database)],
  })
  await exec(app.get(Database).root, createTables)
  return app
}

const thrown = async (fn: () => unknown) => {
  try {
    await fn()
  } catch (error) {
    return error as Error
  }
  throw new Error('Expected it to throw')
}

/** What the driver throws, wrapped as Drizzle wraps it. */
const refusal = (code: string) =>
  new Error('Failed query', { cause: Object.assign(new Error('refused'), { code }) })
/** What the database says to the transaction that lost: a serialization failure, or a file that is in use. */
const LOST = onSqlite ? 'SQLITE_BUSY' : '40001'

const user = (email: string) => ({ email, name: email.split('@')[0]!, passwordHash: 'x' })

describe('a transaction that is run again', () => {
  test('a serialization failure runs the function again, and only the last attempt counts', async () => {
    const app = await build()
    const users = app.get(UserService)
    const committed: number[] = []
    let attempts = 0

    const result = await users.transaction(
      async () => {
        const attempt = ++attempts
        await users.insert(user(`attempt${attempt}@example.com`))
        users.afterCommit(() => committed.push(attempt))
        if (attempt < 3) throw refusal(attempt === 1 || onSqlite ? LOST : '40P01')
        return attempt
      },
      { retry: 3 },
    )

    expect(result).toBe(3)
    expect(attempts).toBe(3)
    // The rows of the failed attempts are rolled back, and their callbacks dropped.
    expect((await users.findMany()).map((row) => row.email)).toEqual(['attempt3@example.com'])
    expect(committed).toEqual([3])
    await app.close()
  })

  test('after the last attempt the error goes on, and by default there is one attempt', async () => {
    const app = await build()
    const users = app.get(UserService)
    let attempts = 0
    const failing = async () => {
      attempts++
      throw refusal(LOST)
    }

    const error = await thrown(() => users.transaction(failing, { retry: 2 }))
    expect((error.cause as { code: string }).code).toBe(LOST)
    expect(attempts).toBe(3)

    attempts = 0
    await thrown(() => users.transaction(failing))
    expect(attempts).toBe(1)
    await app.close()
  })

  test('another error is not a reason to run again', async () => {
    const app = await build()
    const users = app.get(UserService)
    let attempts = 0

    const error = await thrown(() =>
      users.transaction(
        async () => {
          attempts++
          await users.insert(user('ada@example.com'))
          await users.insert(user('ada@example.com')) // 23505
        },
        { retry: 3 },
      ),
    )

    expect(attempts).toBe(1)
    expect(databaseErrors()(error, undefined as never)).toMatchObject({ status: 409 })
    await app.close()
  })

  test('inside another transaction `retry` does nothing: the outermost one is run again', async () => {
    const app = await build()
    const users = app.get(UserService)
    let outer = 0
    let inner = 0

    await users.transaction(
      async () => {
        outer++
        await users.transaction(
          async () => {
            inner++
            if (inner === 1) throw refusal(LOST)
          },
          { retry: 5 },
        )
      },
      { retry: 1 },
    )

    expect([outer, inner]).toEqual([2, 2])
    await app.close()
  })

  test('it keeps the options of Drizzle, and refuses a `retry` that is no count', async () => {
    const app = await build()
    const database = app.get(Database)

    if (!onSqlite) {
      const level = await database.transaction(
        async (tx) => {
          const result = await tx.execute(sql`show transaction_isolation`)
          return (result as unknown as { rows: Array<{ transaction_isolation: string }> }).rows[0]
        },
        { isolationLevel: 'serializable', retry: 1 },
      )
      expect(level).toEqual({ transaction_isolation: 'serializable' })
    }

    const error = await thrown(() => database.transaction(async () => 1, { retry: -1 }))
    expect(error.message).toMatch(/`retry` is a whole number/)
    expect(database.inTransaction).toBe(false)
    expect(await database.transaction(async () => database.inTransaction)).toBe(true)
    await app.close()
  })

  test('the error mapper: what is left is a 409, a stopped query a 503', () => {
    const map = databaseErrors()
    const status = (error: unknown) => (map(error, undefined as never) as HttpException | undefined)?.status

    if (onSqlite) {
      // Nobody loses a transaction to another one here: who cannot have the database is told that it is busy.
      expect(status(refusal('SQLITE_BUSY'))).toBe(503)
      expect(status(refusal('SQLITE_LOCKED'))).toBe(503)
    } else {
      expect(status(refusal('40001'))).toBe(409)
      expect(status(refusal('40P01'))).toBe(409)
      expect(status(refusal('57014'))).toBe(503)
      expect(status(refusal('55P03'))).toBe(503)
    }
    expect(status(new StaleRowError('accounts'))).toBe(409)
    expect(status(refusal('42601'))).toBeUndefined()
    // No detail names the table or a code.
    const conflict = map(new StaleRowError('accounts'), undefined as never) as HttpException
    expect(conflict.message).not.toMatch(/accounts|40001/)
  })
})

describe('row locks', () => {
  test('a locked read returns the row that a plain read returns', async () => {
    const app = await build()
    const notes = app.get(NoteService)
    const users = app.get(UserService)
    const ada = await users.insert(user('ada@example.com'))
    const note = await notes.insert({ userId: ada.id, text: 'Hello' })

    const [locked, shared, plain] = await notes.transaction(async () => [
      await notes.getById(note.id, { lock: 'update' }),
      await notes.findById(note.id, { lock: 'share' }),
      await notes.findById(note.id),
    ])

    expect(locked).toEqual(plain)
    expect(shared).toEqual(plain)
    expect(locked.createdAt).toBeInstanceOf(Date)
    await app.close()
  })

  test('a key of several columns, and a row that is not there', async () => {
    const app = await build()
    const memberships = app.get(MembershipService)
    await memberships.insert({ userId: 1, orgSlug: 'acme', role: 'owner' })

    await memberships.transaction(async () => {
      expect(await memberships.findById({ userId: 1, orgSlug: 'acme' }, { lock: 'update' })).toEqual({
        userId: 1,
        orgSlug: 'acme',
        role: 'owner',
      })
      expect(await memberships.findById({ userId: 2, orgSlug: 'acme' }, { lock: 'update' })).toBeUndefined()
      const error = await thrown(() =>
        memberships.getById({ userId: 2, orgSlug: 'acme' }, { lock: 'update' }),
      )
      expect(error).toBeInstanceOf(NotFoundException)
    })
    await app.close()
  })

  test('outside a transaction a lock is an error, because it would hold nothing', async () => {
    const app = await build()
    const users = app.get(UserService)
    const ada = await users.insert(user('ada@example.com'))

    const error = await thrown(() => users.getById(ada.id, { lock: 'update' }))
    expect(error.message).toMatch(/outside a transaction: the lock would be given back at once/)
    expect(await thrown(() => users.findById(ada.id, { lock: 'share' }))).toBeInstanceOf(Error)
    await app.close()
  })
})

describe('a version column', () => {
  test('every write through the repository adds one', async () => {
    const app = await build()
    const accounts = app.get(AccountService)

    const account = await accounts.insert({ owner: 'ada' })
    expect(account.version).toBe(0)
    expect((await accounts.update(account.id, { balance: 5 }))?.version).toBe(1)
    expect(await accounts.updateMany({ owner: 'ada' }, { balance: 6 })).toBe(1)
    expect((await accounts.getById(account.id)).version).toBe(2)
    // A version in the patch does not win.
    expect((await accounts.update(account.id, { version: 40 }))?.version).toBe(3)
    await app.close()
  })

  test('`{ version }` changes the row only while it still has that version', async () => {
    const app = await build()
    const accounts = app.get(AccountService)
    const account = await accounts.insert({ owner: 'ada' })

    const first = await accounts.update(account.id, { balance: 10 }, { version: account.version })
    expect(first).toMatchObject({ balance: 10, version: 1 })

    // A second writer that read the row before the first one wrote.
    const error = await thrown(() =>
      accounts.update(account.id, { balance: 99 }, { version: account.version }),
    )
    expect(error).toBeInstanceOf(StaleRowError)
    expect(error.message).toMatch(/accounts was changed by someone else/)
    expect((await accounts.getById(account.id)).balance).toBe(10)

    // No such row is `undefined`, as without a version.
    expect(await accounts.update(9999, { balance: 1 }, { version: 0 })).toBeUndefined()
    await app.close()
  })

  test('upsert adds one when it changes a row', async () => {
    const app = await build()
    const accounts = app.get(AccountService)
    const account = await accounts.insert({ owner: 'ada' })

    const again = await accounts.upsert({ owner: 'ada', balance: 3 }, { target: 'owner' })
    expect(again).toMatchObject({ id: account.id, balance: 3, version: 1 })
    const other = await accounts.upsert(
      { owner: 'bob', balance: 1 },
      { target: 'owner', set: { balance: 2 } },
    )
    expect(other).toMatchObject({ balance: 1, version: 0 })
    await app.close()
  })

  test('a wrong column fails when the class is defined, and says what to write', () => {
    const define = Repository as unknown as (name: string, options: object) => unknown
    expect(() => define('accounts', { version: 'nope' })).toThrow(/accounts has no column nope/)
    expect(() => define('accounts', { version: 'owner' })).toThrow(/integer\(\)\.notNull\(\)\.default\(0\)/)
    expect(() => define('tags', { version: 'id' })).toThrow(/not be part of the primary key/)
    const rows = pgTable('rows', {
      id: integer().primaryKey(),
      a: real().notNull(),
      b: doublePrecision().notNull(),
      c: bigint({ mode: 'number' }).notNull(),
    })
    const Rows = onPostgres(defineRelations({ rows }), () => drizzle()).Repository as unknown as typeof define
    for (const version of ['a', 'b']) {
      expect(() => Rows('rows', { version })).toThrow(/must hold a whole number/)
    }
    expect(() => Rows('rows', { version: 'c' })).not.toThrow()
  })

  test('`{ version }` in a repository without a version column is an error', async () => {
    const app = await build()
    const users = app.get(UserService)
    const update = users.update.bind(users) as unknown as (
      id: number,
      patch: object,
      options: object,
    ) => unknown

    const error = await thrown(() => update(1, { name: 'x' }, { version: 0 }))
    expect(error.message).toMatch(/Repository\('users'\) has no version column/)
    await app.close()
  })
})

describe('writes by filter', () => {
  async function seeded() {
    const app = await build()
    const users = app.get(UserService)
    const notes = app.get(NoteService)
    const [ada, bob] = await users.insertMany([user('ada@example.com'), user('bob@example.com')])
    await notes.insertMany([
      { userId: ada!.id, text: 'one' },
      { userId: ada!.id, text: 'two' },
      { userId: bob!.id, text: 'three' },
    ])
    return { app, users, notes, ada: ada!, bob: bob! }
  }

  test('updateMany changes what matches and returns how many', async () => {
    const { app, notes, ada } = await seeded()

    expect(await notes.updateMany({ userId: ada.id }, { text: 'changed' })).toBe(2)
    expect(await notes.updateMany({ text: 'nothing has this' }, { text: 'x' })).toBe(0)
    expect((await notes.findMany({ orderBy: { id: 'asc' } })).map((note) => note.text)).toEqual([
      'changed',
      'changed',
      'three',
    ])
    // A patch may hold SQL.
    expect(await notes.updateMany({ id: { gt: 0 } }, { text: sql`upper(${notes.table.text})` })).toBe(3)
    expect((await notes.findFirst({ where: { text: 'THREE' } }))?.text).toBe('THREE')
    await app.close()
  })

  test('the filter is the one of findMany, also over a relation', async () => {
    const { app, users, notes, bob } = await seeded()

    expect(await notes.deleteMany({ author: { email: 'ada@example.com' } })).toBe(2)
    expect(await notes.count()).toBe(1)
    expect(await users.updateMany({ notes: { text: 'three' } }, { name: 'Robert' })).toBe(1)
    expect((await users.getById(bob.id)).name).toBe('Robert')
    await app.close()
  })

  test('a key of several columns', async () => {
    const app = await build()
    const memberships = app.get(MembershipService)
    await memberships.insertMany([
      { userId: 1, orgSlug: 'acme', role: 'owner' },
      { userId: 1, orgSlug: 'globex', role: 'guest' },
      { userId: 2, orgSlug: 'acme', role: 'guest' },
    ])

    expect(await memberships.updateMany({ role: 'guest' }, { role: 'member' })).toBe(2)
    expect(await memberships.deleteMany({ userId: 1 })).toBe(2)
    expect(await memberships.findMany()).toEqual([{ userId: 2, orgSlug: 'acme', role: 'member' }])
    await app.close()
  })

  test('it takes part in the transaction', async () => {
    const { app, notes } = await seeded()

    await thrown(() =>
      notes.transaction(async () => {
        expect(await notes.deleteMany({ id: { gt: 0 } })).toBe(3)
        throw new Error('on purpose')
      }),
    )
    expect(await notes.count()).toBe(3)
    await app.close()
  })

  test('a filter that would match every row by accident is refused', async () => {
    const { app, notes } = await seeded()
    const loose = notes as unknown as {
      deleteMany(where?: unknown): Promise<number>
      updateMany(where: unknown, patch: object): Promise<number>
    }
    const missing: { userId?: number } = {}

    expect((await thrown(() => loose.deleteMany())).message).toMatch(/needs a filter/)
    expect((await thrown(() => loose.deleteMany({}))).message).toMatch(/needs a filter/)
    expect((await thrown(() => loose.updateMany({}, { text: 'x' }))).message).toMatch(/query on this\.db/)
    // Drizzle would leave this condition out, and the rest matches everything.
    expect((await thrown(() => loose.deleteMany({ userId: missing.userId }))).message).toMatch(
      /a value that is undefined/,
    )
    expect(
      (await thrown(() => loose.deleteMany({ OR: [{ id: 1 }, { userId: undefined }] }))).message,
    ).toMatch(/a value that is undefined/)
    // And an object with nothing in it, which is what optional input comes to when none is given.
    for (const where of [
      { text: {} },
      { NOT: {} },
      { OR: [{ id: 1 }, { text: {} }] },
      { author: { email: {} } },
    ]) {
      expect((await thrown(() => loose.deleteMany(where))).message).toMatch(/is an empty object/)
      expect((await thrown(() => loose.updateMany(where, { text: 'x' }))).message).toMatch(
        /is an empty object/,
      )
    }
    expect(await notes.count()).toBe(3)
    // A list with nothing in it is a value: no row has an id among none.
    expect(await loose.deleteMany({ id: { in: [] } })).toBe(0)
    expect(await notes.count()).toBe(3)

    for (const limit of [0, -1, 1.5, Number.NaN]) {
      // A page of 0 rows is one for `total` alone.
      if (limit !== 0) {
        expect((await thrown(() => notes.paginate({ limit }))).message).toBe(
          'hino: paginate(): `limit` is a whole number from 0.',
        )
      }
      expect(
        (
          await thrown(async () => {
            for await (const _ of notes.batches({ size: limit })) break
          })
        ).message,
      ).toBe('hino: batches(): `size` is a whole number from 1.')
    }

    const logs = app.get(LogService) as unknown as typeof loose
    expect((await thrown(() => logs.deleteMany({ id: 1 }))).message).toMatch(/logs has no primary key/)
    await app.close()
  })
})

describe('batches', () => {
  test('the whole table, a batch at a time', async () => {
    const app = await build()
    const tags = app.get(TagService)
    await tags.insertMany([1, 2, 3, 4, 5].map((id) => ({ id, label: id % 2 ? 'odd' : 'even' })))

    const sizes: number[] = []
    const ids: number[] = []
    for await (const rows of tags.batches({ size: 2 })) {
      sizes.push(rows.length)
      ids.push(...rows.map((row) => row.id))
    }
    expect(sizes).toEqual([2, 2, 1])
    expect(ids).toEqual([1, 2, 3, 4, 5])

    const odd: number[] = []
    for await (const rows of tags.batches({ size: 2, where: { label: 'odd' }, direction: 'desc' })) {
      odd.push(...rows.map((row) => row.id))
    }
    expect(odd).toEqual([5, 3, 1])
    await app.close()
  })

  test('an empty table gives no batch, and the default size holds a small table', async () => {
    const app = await build()
    const tags = app.get(TagService)

    let batches = 0
    for await (const _ of tags.batches()) batches++
    expect(batches).toBe(0)

    await tags.insertMany([{ id: 1 }, { id: 2 }])
    for await (const rows of tags.batches()) expect(rows).toHaveLength(2)
    await app.close()
  })
})

describe('pages by number', () => {
  test('a page, the count of all rows and the count of pages', async () => {
    const app = await build()
    const tags = app.get(TagService)
    await tags.insertMany(
      [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, label: id <= 4 ? 'low' : id === 7 ? null : 'high' })),
    )

    const second = await tags.paginateByOffset({ page: 2, limit: 3 })
    expect(second.items.map((tag) => tag.id)).toEqual([4, 5, 6])
    expect(second).toMatchObject({ total: 7, page: 2, pages: 3 })

    // Rows with the same order value keep their places, because the key breaks ties.
    const byLabel = await tags.paginateByOffset({ limit: 4, orderBy: 'label', direction: 'desc' })
    // NULL is the greatest value for PostgreSQL, and the least one for SQLite.
    expect(byLabel.items.map((tag) => tag.id)).toEqual(onSqlite ? [4, 3, 2, 1] : [7, 4, 3, 2])

    const filtered = await tags.paginateByOffset({ limit: 10, where: { label: 'high' } })
    expect(filtered).toMatchObject({ total: 2, page: 1, pages: 1 })
    expect(filtered.items.map((tag) => tag.id)).toEqual([5, 6])

    const past = await tags.paginateByOffset({ page: 9, limit: 3 })
    expect(past).toMatchObject({ items: [], total: 7, pages: 3 })
    await app.close()
  })

  test('a page or a limit that is no count is an error, and a table without a key needs `orderBy`', async () => {
    const app = await build()
    const tags = app.get(TagService)
    const logs = app.get(LogService)

    expect((await thrown(() => tags.paginateByOffset({ page: 0, limit: 3 }))).message).toMatch(/`page`/)
    expect((await thrown(() => tags.paginateByOffset({ limit: 1.5 }))).message).toMatch(/`limit`/)
    expect((await thrown(() => logs.paginateByOffset({ limit: 3 }))).message).toMatch(/Give `orderBy`/)

    await logs.insertMany([
      { id: 2, line: 'b' },
      { id: 1, line: 'a' },
    ])
    const page = await logs.paginateByOffset({ limit: 3, orderBy: 'line' })
    expect(page.items.map((log) => log.line)).toEqual(['a', 'b'])
    await app.close()
  })

  test('the two schemas: what a request may ask for, and what the route returns', async () => {
    const query = pageNumberQuery({ default: 10, max: 50 })
    expect(query.parse({})).toEqual({ page: 1, limit: 10 })
    expect(query.parse({ page: '3', limit: '50' })).toEqual({ page: 3, limit: 50 })
    expect(query.safeParse({ page: '0' }).success).toBe(false)
    expect(query.safeParse({ limit: '51' }).success).toBe(false)

    const app = await build()
    const tags = app.get(TagService)
    await tags.insert({ id: 1, label: 'x' })
    const page = await tags.paginateByOffset(query.parse({}))
    const { z } = await import('zod')
    expect(pagesOf(z.object({ id: z.number() })).parse(page)).toEqual({
      items: [{ id: 1 }],
      total: 1,
      page: 1,
      pages: 1,
    })
    await app.close()
  })
})

describe('queryLogger', () => {
  async function logged(options?: { params?: boolean }) {
    const lines: Array<[string, string, LogFields | undefined]> = []
    const own = defineDatabase(relations, () => connect(queryLogger(options)))

    @Injectable()
    class Tags extends own.Repository('tags') {
      readonly database = inject(own.Database)
    }

    const write = (level: string) => (message: string, fields?: LogFields) => {
      lines.push([level, message, fields])
    }
    const app: App = await createApp({
      logger: { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') },
      providers: [own.Database, Tags],
    })
    const tags = app.get(Tags)
    await exec(tags.database.root, createTables)
    lines.length = 0
    return { app, tags, lines }
  }

  test('every query goes to the logger at debug level, without its parameters', async () => {
    const { app, tags, lines } = await logged()

    await tags.insert({ id: 1, label: 'secret' })
    await tags.transaction(() => tags.getById(1, { lock: 'update' }))

    const queries = lines.filter(([, message]) => message === 'query')
    expect(queries.every(([level]) => level === 'debug')).toBe(true)
    const text = queries.map(([, , fields]) => String(fields?.sql))
    expect(text.some((query) => /^insert into "tags"/.test(query))).toBe(true)
    // The lock of the test above, as PostgreSQL gets it. In SQLite the transaction is one.
    expect(text.some((query) => /from "tags" where .* for update$/.test(query))).toBe(!onSqlite)
    expect(JSON.stringify(queries)).not.toContain('secret')
    expect(queries.every(([, , fields]) => !('params' in (fields ?? {})))).toBe(true)
    await app.close()
  })

  test('`params: true` writes them too', async () => {
    const { app, tags, lines } = await logged({ params: true })

    await tags.insert({ id: 1, label: 'visible' })

    const insert = lines.find(([, , fields]) => String(fields?.sql).startsWith('insert'))
    expect(insert?.[2]?.params).toEqual([1, 'visible'])
    await app.close()
  })
})
