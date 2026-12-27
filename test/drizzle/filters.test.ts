// A write by filter: a condition that Drizzle would leave out stops it, wherever it stands. On SQLite in
// filters-on-sqlite.test.ts.
import { and, defineRelations, type SQL, sql } from 'drizzle-orm'
import { date, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import * as sqlite from 'drizzle-orm/sqlite-core'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { type App, createApp, Injectable } from '../../src/index.js'
import { connectTo, defineDatabase, exec, onSqlite } from './database.js'

const onPostgres = pgTable('people', {
  id: integer().primaryKey(),
  name: text().notNull(),
  tags: text().array(),
  meta: jsonb(),
  deletedAt: timestamp('deleted_at'),
  born: date({ mode: 'date' }).notNull(),
})
const inSqlite = sqlite.sqliteTable('people', {
  id: sqlite.integer().primaryKey(),
  name: sqlite.text().notNull(),
  tags: sqlite.text({ mode: 'json' }),
  meta: sqlite.text({ mode: 'json' }),
  deletedAt: sqlite.integer('deleted_at', { mode: 'timestamp_ms' }),
  born: sqlite.integer({ mode: 'timestamp' }).notNull(),
})
const people = (onSqlite ? inSqlite : onPostgres) as typeof onPostgres
const table = (onSqlite ? sqlite.sqliteTable : pgTable) as typeof pgTable
const key = (onSqlite ? sqlite.integer : integer) as typeof integer
const posts = table('posts', { id: key().primaryKey(), personId: key('person_id') })
const relations = defineRelations({ people, posts }, (r) => ({
  people: { posts: r.many.posts() },
  posts: { author: r.one.people({ from: r.posts.personId, to: r.people.id }) },
}))
const { Database, Repository } = defineDatabase(relations, () => connectTo(relations))

@Injectable()
class People extends Repository('people') {}

const EmptyFilter = Symbol.for('drizzle:EmptyFilter')
class Conditions {
  constructor(fields: object) {
    Object.assign(this, fields)
  }
}
const day = (n: number) => new Date(Date.UTC(2020, 0, n))

let app: App
let repo: People
const loose = () =>
  repo as unknown as {
    deleteMany(where: unknown): Promise<number>
    updateMany(where: unknown, patch: object): Promise<number>
    findById(id: unknown): Promise<unknown>
  }

beforeAll(async () => {
  app = await createApp({ providers: [Database, People], logger: false })
  const own = onSqlite
    ? 'tags text, meta text, deleted_at integer, born integer not null'
    : 'tags text[], meta jsonb, deleted_at timestamp, born date not null'
  await exec(
    app.get(Database).root,
    `create table people (id integer primary key, name text not null, ${own});
     create table posts (id integer primary key, person_id integer)`,
  )
  repo = app.get(People)
})
afterAll(() => app.close())
beforeEach(async () => {
  await repo.db.delete(people)
  await repo.db.delete(posts)
  await repo.insertMany([
    { id: 1, name: 'ada', born: day(1) },
    { id: 2, name: 'bob', born: day(1), deletedAt: day(5) },
    { id: 3, name: 'cy', born: day(2) },
  ])
  await repo.db.insert(posts).values({ id: 1, personId: 1 })
})

describe('a condition that Drizzle leaves out stops the write', () => {
  const alone: Array<[string, unknown]> = [
    ['isNull: false', { deletedAt: { isNull: false } }],
    ['isNotNull: false', { deletedAt: { isNotNull: false } }],
    ['EmptyFilter', EmptyFilter],
    ['EmptyFilter for a column', { id: EmptyFilter }],
    ['EmptyFilter for an operator', { id: { gt: EmptyFilter } }],
    ['RAW that gives EmptyFilter', { RAW: () => EmptyFilter }],
    ['RAW that gives nothing', { RAW: () => and(undefined) }],
    ['a Date without an operator', { deletedAt: day(5) }],
    ['a list without an operator', { tags: [] }],
    ['an object for a JSON column', { meta: {} }],
    ['a Map', { id: new Map() }],
    ['a class of conditions', { deletedAt: new Conditions({ isNull: false }) }],
    ['a class with nothing', new Conditions({})],
    ['in NOT', { NOT: { deletedAt: { isNull: false } } }],
    ['in AND', { AND: [{ deletedAt: { isNull: false } }] }],
    ['in NOT of a column', { deletedAt: { NOT: { isNull: false } } }],
    ['in OR of a column', { deletedAt: { OR: [{ isNull: false }, { gt: day(1) }] } }],
    ['in OR, beside one that stays', { OR: [{ id: 1 }, { deletedAt: day(5) }] }],
    ['a relation with nothing', { posts: {} }],
    ['a relation with EmptyFilter', { posts: { id: EmptyFilter } }],
    ['a relation and isNull: false', { posts: { personId: { isNull: false } } }],
    ['a relation of a relation', { posts: { author: { deletedAt: { isNull: false } } } }],
    ['an empty text for a relation', { posts: '' }],
    ['no object', true],
  ]
  test.each(alone)('%s', async (_name, where) => {
    // Beside a condition that is there, one that is left out widens the write as well.
    const beside = typeof where === 'object' ? { AND: [{ name: { ne: 'nobody' } }, where] } : where
    for (const filter of [where, beside]) {
      await expect(async () => loose().deleteMany(filter)).rejects.toThrow(/^hino: deleteMany\(\) on people/)
      await expect(async () => loose().updateMany(filter, { name: 'x' })).rejects.toThrow(/^hino: updateMany/)
    }
    expect(await repo.count({ name: { ne: 'x' } })).toBe(3)
  })

  test('the message says where it is, and what to write', async () => {
    await expect(async () =>
      loose().deleteMany({ OR: [{ id: 1 }, { deletedAt: { isNull: false } }] }),
    ).rejects.toThrow('where.OR[1].deletedAt.isNull is false; the opposite is { isNotNull: true }')
    await expect(async () => loose().deleteMany({ deletedAt: day(5) })).rejects.toThrow('{ eq: value }')
  })

  test('what Drizzle keeps still works', async () => {
    expect(await repo.updateMany({ deletedAt: { isNotNull: true } }, { name: 'gone' })).toBe(1)
    expect(await repo.updateMany({ born: { eq: day(1) } }, { tags: [] })).toBe(2)
    expect(await repo.updateMany({ tags: { eq: [] } }, { meta: {} })).toBe(2)
    expect(await repo.updateMany({ meta: { eq: {} } }, { name: 'm' })).toBe(2)
    expect(await repo.updateMany({ posts: true }, { name: 'writer' })).toBe(1)
    expect(await repo.updateMany({ posts: { author: { id: 1 } } }, { name: 'writer' })).toBe(1)
    expect(await repo.updateMany({ NOT: { posts: false } }, { name: 'writer' })).toBe(1)
    expect(await repo.updateMany({ RAW: (t: typeof people): SQL => sql`${t.id} = 3` }, { name: 'raw' })).toBe(
      1,
    )
    expect(await repo.updateMany({ RAW: sql`false` }, { name: 'raw' })).toBe(0)
    expect(await loose().updateMany(new Conditions({ id: 2 }), { name: 'c' })).toBe(1)
    expect(await repo.deleteMany({ id: { in: [] } })).toBe(0)
    expect(await repo.deleteMany({ OR: [{ id: 1 }, { name: 'raw' }] })).toBe(2)
  })
})

describe('reads', () => {
  test('an id that is an object finds no other row', async () => {
    for (const id of [{ ne: 1 }, { isNull: false }, {}]) {
      // The driver refuses it, or there is no such row.
      expect(
        await loose()
          .findById(id)
          .catch(() => undefined),
      ).toBeUndefined()
    }
  })

  test('paginate over a column whose values are dates', async () => {
    await repo.update(1, { born: day(9) })
    const seen: number[] = []
    let cursor: string | undefined
    for (let n = 0; n < 5; n++) {
      const page = await repo.paginate({ limit: 1, orderBy: 'born', direction: 'desc', cursor })
      seen.push(...page.items.map((row) => row.id))
      cursor = page.nextCursor ?? undefined
      if (!cursor) break
    }
    expect(seen).toEqual([1, 3, 2])
  })

  test('undefined is an error, and a condition that comes to nothing is left out', async () => {
    await expect(async () => repo.findMany({ where: { id: undefined } })).rejects.toThrow(/undefined/)
    await expect(async () => repo.count({ id: undefined })).rejects.toThrow(/undefined/)
    expect(await repo.findMany({ where: { deletedAt: { isNull: false } } as never })).toHaveLength(3)
  })
})
