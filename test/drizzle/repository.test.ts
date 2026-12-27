// hinojs/drizzle: the Database provider, repositories, transactions, paging, the error mapper and the
// database in memory. On PostgreSQL in memory here, and on SQLite in on-*.test.ts.
import { sql } from 'drizzle-orm'
import { describe, expect, expectTypeOf, test } from 'vitest'
import { z } from 'zod'
import {
  InvalidCursorError,
  type MemoryDatabaseOptions,
  memoryDatabase,
  type TestDatabaseOptions,
  testDatabase,
} from '../../src/drizzle/index.js'
import { pageOf, pageQuery } from '../../src/drizzle/zod.js'
import { createEvent, EventBus, events, OnEvent } from '../../src/events/index.js'
import {
  type App,
  type AppOptions,
  BadRequestException,
  ConflictException,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type LogFields,
  NotFoundException,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import {
  connect,
  createTables,
  databaseErrors,
  defineDatabase,
  emptyDatabase,
  exec,
  execute,
  onSqlite,
  relations,
} from './database.js'

let connected = 0
const { Database, Repository } = defineDatabase(relations, () => {
  connected++
  return connect()
})

@Injectable()
class NoteService extends Repository('notes') {}

const UserRegistered = createEvent<{ email: string }>('user.registered')

@Injectable()
class UserService extends Repository('users') {
  private notes = inject(NoteService)
  private bus = inject(EventBus, { optional: true })
  readonly committed: string[] = []

  byEmail(email: string) {
    return this.findFirst({ where: { email } })
  }

  /** A user and a first note, in one transaction. `fail` throws after both are written. */
  register(email: string, fail = false) {
    return this.transaction(async () => {
      const user = await this.insert({ email, name: email.split('@')[0]!, passwordHash: 'x' })
      await this.notes.insert({ userId: user.id, text: 'Welcome' }) // no `tx` argument
      this.afterCommit(() => this.committed.push(email))
      this.afterCommit(() => this.bus?.emit(UserRegistered, { email }))
      if (fail) throw new Error('on purpose')
      return user
    })
  }
}

@Injectable()
class OrgService extends Repository('orgs', { key: 'slug' }) {}
@Injectable()
class MembershipService extends Repository('memberships', { key: ['userId', 'orgSlug'] }) {}
@Injectable()
class LogService extends Repository('logs') {}
@Injectable()
class TagService extends Repository('tags') {}

/** An app on a new, empty database that has the tables. */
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

describe('Database', () => {
  test.skipIf(onSqlite)(
    'the test database takes the place of the real connection, and each app gets its own',
    async () => {
      const before = connected
      const first = await build()
      const second = await build()
      await first.get(UserService).register('ada@example.com')

      expect(connected).toBe(before)
      expect(await first.get(UserService).count()).toBe(1)
      expect(await second.get(UserService).count()).toBe(0)
      await first.close()
      await second.close()
    },
  )

  test('health asks the database, and close() closes the client', async () => {
    const app = await build()
    const { root } = app.get(Database)

    expect(await app.health()).toEqual({
      status: 'ok',
      checks: { [onSqlite ? 'Database' : 'MemoryDatabase']: { status: 'up' } },
    })
    await app.close()
    expect(String((await thrown(() => root.select().from(relations.users.table))).cause)).toMatch(/closed/)
  })

  test('the `close` option replaces the default', async () => {
    let closed = 0
    const own = defineDatabase(relations, () => connect(), {
      close: () => {
        closed++
      },
    })
    const app = await createApp({ logger: false, providers: [own.Database] })

    await app.close()
    expect(closed).toBe(1)
    await clientOf2(app, own.Database).close()
  })

  test('memoryDatabase() refuses a class that defineDatabase() did not make', async () => {
    class Other {}
    await expect(memoryDatabase(Other as never)).rejects.toThrow(
      /memoryDatabase\(\) takes .* defineDatabase\(\) returned/,
    )
  })

  test('testDatabase(), its old name, is the same function', () => {
    expect(testDatabase).toBe(memoryDatabase)
    const options: TestDatabaseOptions = { migrations: 'x' }
    expectTypeOf(options).toEqualTypeOf<MemoryDatabaseOptions>()
  })
})

const clientOf2 = (app: App, token: typeof Database) =>
  (app.get(token).root as unknown as { $client: { close(): Promise<void> } }).$client

describe('Repository: reads and writes', () => {
  test('insert returns the row, and reads follow `with` and `columns`', async () => {
    const app = await build()
    const users = app.get(UserService)

    const ada = await users.register('ada@example.com')
    expect(ada).toEqual({ id: 1, email: 'ada@example.com', name: 'ada', passwordHash: 'x' })

    const [withNotes] = await users.findMany({ with: { notes: true } })
    expect(withNotes?.notes).toHaveLength(1)
    expect(withNotes?.notes[0]?.createdAt).toBeInstanceOf(Date)

    expect(await users.findFirst({ columns: { id: true, email: true } })).toEqual({
      id: 1,
      email: 'ada@example.com',
    })
    expect(await users.byEmail('ada@example.com')).toEqual(ada)
    expect(await users.query.findMany()).toEqual([ada])
    await app.close()
  })

  test('by id: found, undefined, or a 404', async () => {
    const app = await build()
    const users = app.get(UserService)
    const ada = await users.register('ada@example.com')

    expect(await users.findById(ada.id)).toEqual(ada)
    expect(await users.findById(99)).toBeUndefined()
    expect(await users.getById(ada.id)).toEqual(ada)

    const missing = await thrown(() => users.getById(99))
    expect(missing).toBeInstanceOf(NotFoundException)
    expect(missing.message).toBe('No row in users with id 99')
    expect(await thrown(() => users.findOrThrow({ where: { email: 'nobody' } }))).toBeInstanceOf(
      NotFoundException,
    )
    expect(
      await users.findOrThrow({ where: { email: 'ada@example.com' }, with: { notes: true } }),
    ).toMatchObject({
      id: 1,
      notes: [{ text: 'Welcome' }],
    })
    await app.close()
  })

  test('update, upsert, delete, insertMany', async () => {
    const app = await build()
    const users = app.get(UserService)
    const orgs = app.get(OrgService)
    const ada = await users.register('ada@example.com')

    expect(await users.update(ada.id, { name: 'Ada L.' })).toMatchObject({ id: 1, name: 'Ada L.' })
    expect(await users.update(99, { name: 'x' })).toBeUndefined()

    expect(await orgs.insertMany([])).toEqual([])
    expect(
      await orgs.insertMany([
        { slug: 'acme', title: 'Acme' },
        { slug: 'beta', title: 'Beta' },
      ]),
    ).toHaveLength(2)
    expect(await orgs.upsert({ slug: 'acme', title: 'Acme Ltd' })).toEqual({
      slug: 'acme',
      title: 'Acme Ltd',
    })
    expect(await orgs.upsert({ slug: 'gamma', title: 'Gamma' })).toEqual({ slug: 'gamma', title: 'Gamma' })
    // Another unique column decides, and only one column is changed.
    expect(
      await users.upsert(
        { email: 'ada@example.com', name: 'ignored', passwordHash: 'ignored' },
        { target: 'email', set: { name: 'Ada again' } },
      ),
    ).toEqual({ id: 1, email: 'ada@example.com', name: 'Ada again', passwordHash: 'x' })
    expect(await orgs.count()).toBe(3)

    expect(await orgs.delete('beta')).toEqual({ slug: 'beta', title: 'Beta' })
    expect(await orgs.delete('beta')).toBeUndefined()
    await app.close()
  })

  test('count and exists take the filter of findMany, also across a relation', async () => {
    const app = await build()
    const users = app.get(UserService)
    const notes = app.get(NoteService)
    const ada = await users.register('ada@example.com')
    await users.insert({ email: 'bob@example.com', name: 'bob', passwordHash: 'x' })
    await notes.insert({ userId: ada.id, text: 'Second' })

    expect(await users.count()).toBe(2)
    expect(await users.count({ email: 'ada@example.com' })).toBe(1)
    expect(await users.count({ email: 'nobody' })).toBe(0)
    expect(await users.count({ notes: { text: 'Second' } })).toBe(1)
    expect(await notes.count({ author: { email: 'ada@example.com' } })).toBe(2)

    expect(await users.exists()).toBe(true)
    expect(await users.exists({ email: 'bob@example.com' })).toBe(true)
    expect(await users.exists({ email: 'nobody' })).toBe(false)
    expect(await app.get(OrgService).exists()).toBe(false)
    await app.close()
  })

  test('`this.db` and `this.table` are there for every other query', async () => {
    const app = await build()
    const users = app.get(UserService)
    await users.register('ada@example.com')

    const rows = await users.db.select({ email: users.table.email }).from(users.table)
    expect(rows).toEqual([{ email: 'ada@example.com' }])
    await app.close()
  })
})

describe('Repository: the primary key', () => {
  test('a key that is not `id`, and a key of two columns', async () => {
    const app = await build()
    const orgs = app.get(OrgService)
    const memberships = app.get(MembershipService)
    await orgs.insert({ slug: 'acme', title: 'Acme' })
    await memberships.insert({ userId: 1, orgSlug: 'acme', role: 'owner' })
    await memberships.insert({ userId: 2, orgSlug: 'acme', role: 'member' })

    expect(await orgs.getById('acme')).toEqual({ slug: 'acme', title: 'Acme' })
    expect((await thrown(() => orgs.getById('nope'))).message).toBe('No row in orgs with slug nope')

    const id = { userId: 2, orgSlug: 'acme' }
    expect(await memberships.findById(id)).toMatchObject({ role: 'member' })
    expect(await memberships.update(id, { role: 'admin' })).toMatchObject({ role: 'admin' })
    expect(await memberships.upsert({ ...id, role: 'guest' })).toMatchObject({ role: 'guest' })
    expect(await memberships.delete(id)).toMatchObject({ role: 'guest' })
    expect(await memberships.count()).toBe(1)
    expect((await thrown(() => memberships.getById(id))).message).toBe(
      'No row in memberships with {"userId":2,"orgSlug":"acme"}',
    )
    await app.close()
  })

  test('a table without a key has the other methods, and none by id', async () => {
    const app = await build()
    const logs = app.get(LogService)

    expect(await logs.insert({ id: 1, line: 'started' })).toEqual({ id: 1, line: 'started' })
    expect(await logs.findMany({ where: { id: 1 } })).toHaveLength(1)
    expect((await thrown(() => logs.findById(1))).message).toMatch(/logs has no primary key/)
    expect((await thrown(() => logs.paginate({ limit: 1 }))).message).toMatch(/cannot be paged by key/)
    await app.close()
  })

  test('a wrong key or table stops the class from being defined, with what to write', () => {
    expect(() => Repository('orgs')).toThrow(
      "hino: Repository('orgs'): the primary key of orgs is 'slug', not 'id'. " +
        "Write Repository('orgs', { key: 'slug' }).",
    )
    expect(() => Repository('memberships', { key: 'userId' })).toThrow(
      "Write Repository('memberships', { key: ['userId', 'orgSlug'] }).",
    )
    expect(() => Repository('logs', { key: 'id' })).toThrow(
      /logs has no primary key, so `key` cannot be given/,
    )
    expect(() => Repository('nope' as never)).toThrow(
      /there is no "nope" in the relations given to defineDatabase. Known: users, notes, orgs/,
    )
  })
})

describe('transactions', () => {
  test('a second service takes part without a `tx` argument, and a failure rolls both back', async () => {
    const app = await build()
    const users = app.get(UserService)
    const notes = app.get(NoteService)

    await users.register('ada@example.com')
    expect((await thrown(() => users.register('bob@example.com', true))).message).toBe('on purpose')

    expect(await users.count()).toBe(1)
    expect(await notes.count()).toBe(1)
    await app.close()
  })

  test('a transaction inside one is a savepoint', async () => {
    const app = await build()
    const users = app.get(UserService)

    await users.transaction(async () => {
      await users.insert({ email: 'outer@example.com', name: 'outer', passwordHash: 'x' })
      await thrown(() => users.register('inner@example.com', true))
    })

    expect((await users.findMany()).map((user) => user.email)).toEqual(['outer@example.com'])
    expect(await app.get(NoteService).count()).toBe(0)
    await app.close()
  })

  test('transactions that run at once stay apart', async () => {
    const app = await build()
    const users = app.get(UserService)

    await Promise.all([
      users.register('a@example.com'),
      thrown(() => users.register('b@example.com', true)),
      users.register('c@example.com'),
    ])

    expect((await users.findMany({ orderBy: { email: 'asc' } })).map((user) => user.email)).toEqual([
      'a@example.com',
      'c@example.com',
    ])
    await app.close()
  })

  test.skipIf(onSqlite)("Drizzle's transaction options are passed on", async () => {
    const app = await build()
    const users = app.get(UserService)

    const level = await users.transaction(
      async () => {
        const result = await users.db.execute(sql`show transaction_isolation`)
        return (result as unknown as { rows: Array<{ transaction_isolation: string }> }).rows[0]
      },
      { isolationLevel: 'serializable' },
    )

    expect(level).toEqual({ transaction_isolation: 'serializable' })
    await app.close()
  })

  test('`db` is the transaction inside one and the connection outside', async () => {
    const app = await build()
    const database = app.get(Database)
    const users = app.get(UserService)

    expect(users.db).toBe(database.root)
    await database.transaction(async (tx) => {
      expect(database.db).toBe(tx)
      expect(users.db).toBe(tx)
      expect(database.root).not.toBe(tx)
    })
    expect(database.db).toBe(database.root)
    await app.close()
  })

  test('afterCommit runs after the commit, never after a rollback, and at once outside', async () => {
    const app = await build()
    const users = app.get(UserService)

    let seenInside: number | undefined
    await users.transaction(async () => {
      await users.register('ada@example.com') // a savepoint: its callbacks wait for the outer commit
      seenInside = users.committed.length
      await thrown(() => users.register('bob@example.com', true))
    })
    expect(seenInside).toBe(0)
    expect(users.committed).toEqual(['ada@example.com'])

    await thrown(() =>
      users.transaction(async () => {
        await users.register('cy@example.com')
        throw new Error('the outer one fails')
      }),
    )
    expect(users.committed).toEqual(['ada@example.com'])

    users.afterCommit(() => users.committed.push('outside'))
    expect(users.committed).toEqual(['ada@example.com', 'outside'])
    await app.close()
  })

  test('an afterCommit callback that throws is logged, and the transaction still succeeds', async () => {
    const errors: Array<[string, LogFields | undefined]> = []
    const quiet = () => {}
    const app = await build({
      logger: {
        debug: quiet,
        info: quiet,
        warn: quiet,
        error: (message, fields) => errors.push([message, fields]),
      },
    })
    const database = app.get(Database)

    const result = await database.transaction(async () => {
      database.afterCommit(() => {
        throw new Error('mail server down')
      })
      return 'done'
    })

    expect(result).toBe('done')
    expect(errors).toHaveLength(1)
    expect(errors[0]?.[0]).toBe('afterCommit callback failed')
    await app.close()
  })

  test('an event is emitted after the commit and not for a rollback', async () => {
    const heard: Array<{ email: string; stored: boolean }> = []

    @Injectable()
    class Mailer {
      private users = inject(UserService)

      @OnEvent(UserRegistered)
      async welcome({ email }: { email: string }) {
        // The listener runs outside the transaction and finds the row: it is committed.
        heard.push({ email, stored: await this.users.exists({ email }) })
      }
    }
    const app = await build({ plugins: [events()], providers: [Mailer] })
    const users = app.get(UserService)

    await users.register('ada@example.com')
    await thrown(() => users.register('bob@example.com', true))

    expect(heard).toEqual([{ email: 'ada@example.com', stored: true }])
    await app.close()
  })
})

describe('paginate', () => {
  const seed = async (app: App, count: number) => {
    const users = app.get(UserService)
    await users.insertMany(
      Array.from({ length: count }, (_, index) => ({
        // Names repeat, so ordering by name has ties that the key must break.
        email: `user${String(index + 1).padStart(2, '0')}@example.com`,
        name: `name${index % 3}`,
        passwordHash: 'x',
      })),
    )
    return users
  }

  test('by key: every row once, and the last page has no cursor', async () => {
    const app = await build()
    const users = await seed(app, 7)

    const first = await users.paginate({ limit: 3 })
    const second = await users.paginate({ limit: 3, cursor: first.nextCursor ?? undefined })
    const third = await users.paginate({ limit: 3, cursor: second.nextCursor ?? undefined })

    expect(first.items.map((user) => user.id)).toEqual([1, 2, 3])
    expect(second.items.map((user) => user.id)).toEqual([4, 5, 6])
    expect(third.items.map((user) => user.id)).toEqual([7])
    expect(third.nextCursor).toBeNull()
    expect(first.total).toBeUndefined()
    await app.close()
  })

  test('by another column with ties, descending, with a filter and a total', async () => {
    const app = await build()
    const users = await seed(app, 8)
    const all = await users.findMany({ where: { id: { gt: 1 } }, orderBy: { name: 'desc', id: 'desc' } })

    const seen: number[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await users.paginate({
        where: { id: { gt: 1 } },
        orderBy: 'name',
        direction: 'desc',
        limit: 3,
        cursor,
        total: true,
      })
      expect(page.total).toBe(7)
      seen.push(...page.items.map((user) => user.id))
      cursor = page.nextCursor ?? undefined
      pages++
    } while (cursor)

    expect(pages).toBe(3)
    expect(seen).toEqual(all.map((user) => user.id))
    await app.close()
  })

  test('a date column orders a page, and its value survives the cursor', async () => {
    const app = await build()
    const users = app.get(UserService)
    const notes = app.get(NoteService)
    const ada = await users.insert({ email: 'ada@example.com', name: 'ada', passwordHash: 'x' })
    for (const day of [3, 1, 2, 1]) {
      await notes.insert({ userId: ada.id, text: `day ${day}`, createdAt: new Date(Date.UTC(2026, 0, day)) })
    }

    const first = await notes.paginate({ orderBy: 'createdAt', limit: 2 })
    const second = await notes.paginate({
      orderBy: 'createdAt',
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    })

    expect([...first.items, ...second.items].map((note) => note.text)).toEqual([
      'day 1',
      'day 1',
      'day 2',
      'day 3',
    ])
    expect(new Set([...first.items, ...second.items].map((note) => note.id)).size).toBe(4)
    await app.close()
  })

  test.skipIf(onSqlite)('a timestamp with microseconds: every row once, in both directions', async () => {
    const app = await build()
    const notes = app.get(NoteService)
    const ada = await app
      .get(UserService)
      .insert({ email: 'ada@example.com', name: 'ada', passwordHash: 'x' })
    // What `now()` stores, and a `Date` cannot hold: three moments within one millisecond.
    await exec(
      app.get(Database).root,
      `insert into notes (user_id, text, created_at) values
      (${ada.id}, 'b', '2026-01-01 00:00:00.000200+00'),
      (${ada.id}, 'a', '2026-01-01 00:00:00.000100+00'),
      (${ada.id}, 'c', '2026-01-01 00:00:00.000300+00'),
      (${ada.id}, 'd', '2026-01-01 00:00:00.000300+00')`,
    )

    for (const direction of ['asc', 'desc'] as const) {
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const page = await notes.paginate({ orderBy: 'createdAt', direction, limit: 1, cursor })
        expect(page.items.every((note) => Object.keys(note).join() === 'id,userId,text,createdAt')).toBe(true)
        seen.push(...page.items.map((note) => note.text))
        cursor = page.nextCursor ?? undefined
      } while (cursor && seen.length < 10)
      expect(seen).toEqual(direction === 'asc' ? ['a', 'b', 'c', 'd'] : ['d', 'c', 'b', 'a'])
    }
    await app.close()
  })

  test('a cursor that holds a date, as before 0.21.1, still pages; another value does not', async () => {
    const app = await build()
    const notes = app.get(NoteService)
    const ada = await app
      .get(UserService)
      .insert({ email: 'ada@example.com', name: 'ada', passwordHash: 'x' })
    for (const day of [1, 2]) {
      await notes.insert({ userId: ada.id, text: `day ${day}`, createdAt: new Date(Date.UTC(2026, 0, day)) })
    }
    const cursorOf = (values: unknown[]) => Buffer.from(JSON.stringify(values)).toString('base64url')

    const page = await notes.paginate({
      orderBy: 'createdAt',
      limit: 5,
      cursor: cursorOf([{ $date: '2026-01-01T00:00:00.000Z' }, 1]),
    })
    expect(page.items.map((note) => note.text)).toEqual(['day 2'])
    for (const value of ["2026-01-01'; drop table notes; --", 5, { $date: 'never' }]) {
      expect(
        await thrown(() => notes.paginate({ orderBy: 'createdAt', limit: 5, cursor: cursorOf([value, 1]) })),
      ).toBeInstanceOf(InvalidCursorError)
    }
    await app.close()
  })

  test('a column that can be NULL cannot order a page', async () => {
    const app = await build()
    const tags = app.get(TagService)
    await tags.insertMany([{ id: 1, label: 'a' }, { id: 2 }])

    expect((await thrown(() => tags.paginate({ orderBy: 'label', limit: 1 }))).message).toMatch(
      /tags\.label can be NULL/,
    )
    expect((await tags.paginate({ limit: 5 })).items).toHaveLength(2)
    await app.close()
  })

  test('a cursor it did not make is an InvalidCursorError', async () => {
    const app = await build()
    const users = await seed(app, 3)
    const byName = await users.paginate({ orderBy: 'name', limit: 1 })

    expect(await thrown(() => users.paginate({ limit: 1, cursor: 'nonsense' }))).toBeInstanceOf(
      InvalidCursorError,
    )
    // A cursor of another ordering has the wrong number of values.
    expect(await thrown(() => users.paginate({ limit: 1, cursor: byName.nextCursor ?? '' }))).toBeInstanceOf(
      InvalidCursorError,
    )
    expect((await thrown(() => app.get(MembershipService).paginate({ limit: 1 }))).message).toMatch(
      /needs a primary key of one column/,
    )
    await app.close()
  })

  test('a cursor with values that the columns cannot hold is an InvalidCursorError', async () => {
    const app = await build()
    const users = await seed(app, 3)
    // A cursor is not signed: anyone can make one of the right shape.
    const cursor = (...values: unknown[]) => Buffer.from(JSON.stringify(values)).toString('base64url')

    for (const made of [
      cursor('abc'),
      cursor(1.5),
      // An `integer` of SQLite holds this one.
      ...(onSqlite ? [] : [cursor(2 ** 40)]),
      cursor(true),
      cursor({ $bigint: '1' }),
    ]) {
      expect(await thrown(() => users.paginate({ limit: 1, cursor: made }))).toBeInstanceOf(
        InvalidCursorError,
      )
    }
    for (const made of [cursor(5, 1), cursor('ada', 'x'), cursor('a\u0000', 1)]) {
      expect(await thrown(() => users.paginate({ orderBy: 'name', limit: 1, cursor: made }))).toBeInstanceOf(
        InvalidCursorError,
      )
    }
    // One of the right types is a place to go on from, whoever made it.
    expect((await users.paginate({ limit: 5, cursor: cursor(1) })).items).toHaveLength(2)
    await app.close()
  })
})

describe('databaseErrors and the page schemas, in an app', () => {
  const User = z.object({ id: z.number(), email: z.string(), name: z.string() })
  const listUsers = { query: pageQuery({ default: 2, max: 5 }), response: pageOf(User) }
  const byId = { params: z.object({ id: z.coerce.number().int() }), response: User }

  @Controller('users')
  class UserController {
    private users = inject(UserService)
    private notes = inject(NoteService)

    @Get('', listUsers)
    list({ query }: Input<typeof listUsers>) {
      return this.users.paginate({ ...query, orderBy: 'email' })
    }

    @Get('again/:email')
    again({ params }: { params: { email: string } }) {
      return this.users.insert({ email: params.email, name: 'again', passwordHash: 'x' })
    }

    @Get('orphan-note')
    orphan() {
      return this.notes.insert({ userId: 999, text: 'nobody wrote this' })
    }

    // Not `async`: what is returned is Drizzle's query, a thenable that is not a promise.
    @Get('emails')
    emails() {
      return this.users.findMany({ columns: { email: true }, orderBy: { email: 'asc' } })
    }

    @Get('broken')
    broken() {
      return execute(this.users.db, sql`select * from no_such_table`)
    }

    @Get('named/:name')
    named({ params }: { params: { name: string } }) {
      return this.users.findMany({ where: { name: params.name } })
    }

    @Get('sum')
    sum() {
      return execute(this.users.db, sql`select 2147483647 + id from users`)
    }

    @Get('cast')
    cast() {
      return execute(this.users.db, sql`select name::int from users`)
    }

    @Get('no-name')
    noName() {
      return this.users.insert({ email: 'd@example.com', name: null as never, passwordHash: 'x' })
    }

    @Get(':id', byId)
    get({ params }: Input<typeof byId>) {
      return this.users.getById(params.id)
    }
  }

  const appWith = async (mapError: AppOptions['mapError']) => {
    const app = await build({ controllers: [UserController], mapError })
    await app
      .get(UserService)
      .insertMany(
        ['a', 'b', 'c'].map((name) => ({ email: `${name}@example.com`, name, passwordHash: 'secret' })),
      )
    return app
  }
  const json = async (app: App, path: string) => {
    const response = await app.request(path)
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  test('a page through a route: the contract validates the query and filters the response', async () => {
    const app = await appWith(databaseErrors())

    const first = await json(app, '/users')
    expect(first.status).toBe(200)
    expect(first.body).toEqual({
      items: [
        { id: 1, email: 'a@example.com', name: 'a' },
        { id: 2, email: 'b@example.com', name: 'b' },
      ],
      nextCursor: expect.any(String),
    })
    const second = await json(app, `/users?limit=5&cursor=${String(first.body.nextCursor)}`)
    expect(second.body).toEqual({ items: [{ id: 3, email: 'c@example.com', name: 'c' }], nextCursor: null })

    expect((await json(app, '/users?limit=6')).status).toBe(400)
    expect((await json(app, '/users?limit=0')).status).toBe(400)
    const bad = await json(app, '/users?cursor=nonsense')
    expect(bad.status).toBe(400)
    expect(bad.body).toMatchObject({ title: 'Bad Request', detail: 'The cursor is not valid' })
    await app.close()
  })

  test('a missing row is a 404, and what the database refuses is a 409 that names nothing', async () => {
    const app = await appWith(databaseErrors())

    expect(await json(app, '/users/99')).toMatchObject({
      status: 404,
      body: { detail: 'No row in users with id 99' },
    })
    const unique = await json(app, '/users/again/a@example.com')
    expect(unique).toMatchObject({
      status: 409,
      body: { detail: 'A row with these values already exists' },
    })
    const foreign = await json(app, '/users/orphan-note')
    expect(foreign.status).toBe(409)
    expect(JSON.stringify([unique.body, foreign.body])).not.toMatch(
      /users_email_unique|users\.email|notes_user_id_fk|constraint|insert/,
    )
    // Any other error of the database stays a 500 without detail.
    expect(await json(app, '/users/broken')).toMatchObject({ status: 500 })
    await app.close()
  })

  // SQLite reads each of these parameters.
  test.skipIf(onSqlite)(
    'a parameter that cannot be read is a 400 and a warning, and a mistake in the SQL stays a 500',
    async () => {
      const warnings: unknown[] = []
      const failures: unknown[] = []
      const app = await build({
        controllers: [UserController],
        mapError: databaseErrors(),
        logger: {
          debug() {},
          info() {},
          warn: (...line: unknown[]) => void warnings.push(line),
          error: (...line: unknown[]) => void failures.push(line),
        },
      })
      await app.get(UserService).insert({ email: 'a@example.com', name: 'a', passwordHash: 'x' })

      for (const path of ['/users/99999999999', '/users/named/a%00b']) {
        const { status, body } = await json(app, path)
        expect([path, status]).toEqual([path, 400])
        expect(JSON.stringify(body)).not.toMatch(/99999999999|integer|UTF8|select/)
      }
      expect(warnings).toHaveLength(2)
      expect(failures).toHaveLength(0)

      for (const path of ['/users/sum', '/users/cast', '/users/no-name']) {
        expect([path, (await json(app, path)).status]).toEqual([path, 500])
      }
      expect(warnings).toHaveLength(2)
      expect(failures).toHaveLength(3)
      await app.close()
    },
  )

  test('a constraint gets its own error by name: a detail, or a function', async () => {
    const app = await appWith([
      databaseErrors({
        users_email_unique: 'That email is already registered',
        notes_user_id_fk: () => new NotFoundException('No such user'),
      }),
    ])

    expect(await json(app, '/users/again/a@example.com')).toMatchObject({
      status: 409,
      body: { detail: 'That email is already registered' },
    })
    expect(await json(app, '/users/orphan-note')).toMatchObject(
      // SQLite does not say which foreign key failed.
      onSqlite ? { status: 409 } : { status: 404, body: { detail: 'No such user' } },
    )
    await app.close()
  })

  test('a handler may return a query of the repository without awaiting it', async () => {
    const app = await appWith(undefined)

    const response = await app.request('/users/emails')
    expect(await response.json()).toEqual([
      { email: 'a@example.com' },
      { email: 'b@example.com' },
      { email: 'c@example.com' },
    ])
    await app.close()
  })

  test('without the mapper the same errors are a 500', async () => {
    const app = await appWith(undefined)

    expect((await json(app, '/users/again/a@example.com')).status).toBe(500)
    expect((await json(app, '/users?cursor=nonsense')).status).toBe(500)
    await app.close()
  })

  test('the mapper leaves other errors alone', () => {
    const map = databaseErrors()
    const c = undefined as never

    expect(map(new Error('anything'), c)).toBeUndefined()
    expect(map(Object.assign(new Error('syntax'), { code: '42601' }), c)).toBeUndefined()
    expect(
      map(
        new Error('wrapped', {
          cause: Object.assign(new Error('dup'), onSqlite ? { errcode: 2067 } : { code: '23505' }),
        }),
        c,
      ),
    ).toBeInstanceOf(ConflictException)
    expect(map(new InvalidCursorError(), c)).toBeInstanceOf(BadRequestException)
  })

  test('the page schemas are in the OpenAPI document', async () => {
    const app = await appWith(undefined)
    const document = createOpenApiDocument(app, { info: { title: 'Test', version: '1' } })
    const operation = document.paths['/users']?.get as {
      parameters: Array<{ name: string }>
      responses: Record<string, unknown>
    }

    expect(operation.parameters.map((parameter) => parameter.name).sort()).toEqual(['cursor', 'limit'])
    expect(JSON.stringify(operation.responses)).toContain('nextCursor')
    await app.close()
  })

  test('pageQuery: defaults and limits', () => {
    expect(pageQuery().parse({})).toEqual({ limit: 20 })
    expect(pageQuery().parse({ limit: '100', cursor: 'abc' })).toEqual({ limit: 100, cursor: 'abc' })
    expect(pageQuery().safeParse({ limit: '101' }).success).toBe(false)
    expect(pageQuery({ default: 50, max: 10 }).parse({})).toEqual({ limit: 10 })
    expect(pageQuery().safeParse({ limit: '1.5' }).success).toBe(false)
  })
})
