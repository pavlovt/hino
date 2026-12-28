// The values at the edge of a type, in the cursor that paginate() makes itself and in one made by hand.
import { PGlite } from '@electric-sql/pglite'
import { type AnyColumn, defineRelations } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { databaseErrors, defineDatabase, InvalidCursorError } from '../../src/drizzle/index.js'
import { type App, createApp, type HttpException, Injectable } from '../../src/index.js'

const mood = pg.pgEnum('mood', ['sad', 'happy'])
const edges = pg.pgTable('edges', {
  id: pg.integer().primaryKey(),
  small: pg.smallint().notNull(),
  whole: pg.integer().notNull(),
  big: pg.bigint({ mode: 'bigint' }).notNull(),
  bigText: pg.bigint({ mode: 'string' }).notNull(),
  exact: pg.numeric().notNull(),
  double: pg.doublePrecision().notNull(),
  mood: mood().notNull(),
  address: pg.inet().notNull(),
  span: pg.interval().notNull(),
  day: pg.date().notNull(),
  clock: pg.time().notNull(),
})
const relations = defineRelations({ edges })
let client: PGlite
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client, relations }))

@Injectable()
class Edges extends Repository('edges') {}

let app: App
beforeAll(async () => {
  client = new PGlite()
  await client.exec(`create type mood as enum ('sad', 'happy');
    create table edges (id integer primary key, small smallint not null, whole integer not null, big bigint not null,
      "bigText" bigint not null, exact numeric not null, double float8 not null, mood mood not null,
      address inet not null, span interval not null, day date not null, clock time not null);
    insert into edges values
      (1, -32768, -2147483648, -9223372036854775808, -9223372036854775808, '-Infinity', '-Infinity', 'sad',
        '10.0.0.1', '1 day', '2024-02-29', '00:00'),
      (2, 0, 0, 0, 0, 1.5, 1.5, 'sad', '10.0.0.2', '2 days', '2024-03-01', '10:00:00.123456'),
      (3, 32767, 2147483647, 9223372036854775807, 9223372036854775807, 'Infinity', 'Infinity', 'happy',
        '::1', '1 year', '9999-12-31', '24:00'),
      (4, 32767, 2147483647, 9223372036854775807, 9223372036854775807, 'NaN', 'NaN', 'happy',
        '::1', '1 year', '9999-12-31', '24:00')`)
  app = await createApp({ providers: [Database, Edges], logger: false })
}, 60_000)
afterAll(() => app.close())

const columns = pg
  .getTableConfig(edges)
  .columns.map(({ name }) => name)
  .filter((name) => name !== 'id') as 'whole'[]

test.each(columns)('the pages by %s have every row once, in both directions', async (orderBy) => {
  for (const direction of ['asc', 'desc'] as const) {
    const ids: number[] = []
    for await (const rows of app.get(Edges).batches({ orderBy, direction, size: 1 })) {
      ids.push(...rows.map(({ id }) => id))
    }
    expect(ids).toEqual(direction === 'asc' ? [1, 2, 3, 4] : [4, 3, 2, 1])
  }
})

test.each(columns)('a cursor by hand for %s is a page or a 400', async (orderBy) => {
  const values = [
    ...[null, 0, 40000, 3e9, 1e300, 1.5, 'x', '', '99999999999999999999999', '2024-99-99', '2024-02-30'],
    ...[
      '2024-01-01 25:99:99',
      true,
      [1],
      'a\0b',
      { $date: 'zz' },
      { $bigint: '9'.repeat(30) },
      { $number: 'x' },
    ],
  ]
  const answers = new Set<unknown>()
  for (const value of values) {
    const cursor = Buffer.from(JSON.stringify([value, 1])).toString('base64url')
    const answer = await app
      .get(Edges)
      .paginate({ orderBy, limit: 1, cursor })
      .then(
        () => 'a page',
        (error: unknown) =>
          (databaseErrors()(error, undefined as never) as HttpException | undefined)?.status,
      )
    answers.add(answer)
    if (value === null) expect(answer).toBe(400)
  }
  expect([...answers].filter((answer) => answer !== 'a page')).toEqual([400])
})

test('a cursor whose value is null is no cursor', async () => {
  const cursor = Buffer.from('[null]').toString('base64url')
  await expect(app.get(Edges).paginate({ limit: 1, cursor })).rejects.toThrow(InvalidCursorError)
})

const moments = pg.pgTable('moments', {
  id: pg.integer().primaryKey(),
  plain: pg.timestamp().notNull(),
  zoned: pg.timestamp({ withTimezone: true }).notNull(),
  json: pg.jsonb().notNull(),
  bytes: pg.bytea().notNull(),
  list: pg.integer().array().notNull(),
})
const momentRelations = defineRelations({ moments })
const db = defineDatabase(momentRelations, () => drizzle({ client, relations: momentRelations }))
@Injectable()
class Moments extends db.Repository('moments') {}

describe('a value that the cast in the SQL would refuse', () => {
  let own: App
  let rows: Moments
  const times = ['4714-11-24 00:00:00 BC', '0001-01-01 00:00:00 BC', '2024-02-29 12:00:00.123456']
  times.push('294276-12-31 23:59:59.999999', 'infinity')
  beforeAll(async () => {
    await client.exec(`create table moments (id integer primary key, plain timestamp not null,
      zoned timestamptz not null, json jsonb not null, bytes bytea not null, list integer[] not null)`)
    for (const [n, time] of times.entries()) {
      const zoned = time === 'infinity' ? time : time.replace(/(?= BC)|$/, '+00')
      await client.query(`insert into moments values ($1, $2, $3::text::timestamptz, $4, '\\x01', '{1}')`, [
        n + 1,
        time,
        zoned,
        n,
      ])
    }
    own = await createApp({ providers: [db.Database, Moments], logger: false })
    rows = own.get(Moments)
  })

  const status = (orderBy: string, value: unknown, id: unknown = 1) =>
    rows
      .paginate({
        orderBy: orderBy as 'plain',
        limit: 1,
        cursor: Buffer.from(JSON.stringify([value, id])).toString('base64url'),
      })
      .then(
        () => 'a page',
        (error: unknown) =>
          (databaseErrors()(error, undefined as never) as HttpException | undefined)?.status,
      )

  test.each(['UTC', 'America/New_York', 'Asia/Tokyo'])(
    'the edges of a timestamp are pages in %s',
    async (zone) => {
      await client.exec(`set timezone = '${zone}'`)
      for (const orderBy of ['plain', 'zoned'] as const) {
        const ids: number[] = []
        for await (const page of rows.batches({ orderBy, size: 1 })) ids.push(...page.map(({ id }) => id))
        expect(ids).toEqual([1, 2, 3, 4, 5])
      }
    },
  )

  test.each(['UTC', 'America/New_York', 'Asia/Tokyo'])(
    'a timestamp is a page or a 400 in %s',
    async (zone) => {
      await client.exec(`set timezone = '${zone}'`)
      const good = [
        ...['2024-01-01 00:00:00+15:59', '2024-01-01 00:00:00-15:59:59', '2024-01-01 00:00:00+1559'],
        ...['2024-01-01 24:00:00', '2024-01-01 24:00:00.000', '2024-01-01 23:59:60', '2024-01-01 12:00:60.5'],
        ...['4713-01-01 00:00:00 BC', '4714-11-24 00:00:00+00 BC', '294276-12-31 23:59:59.999999+00'],
        ...['2024-01-01T00:00:00.000Z', '-infinity'],
      ]
      const bad = [
        ...['2024-01-01 00:00:00+99:99', '2024-01-01 00:00:00+16:00', '2024-01-01 00:00:00-16'],
        ...['2024-01-01 00:00:00+15:60', '2024-01-01 00:00:00+15:59:60', '2024-01-01 00:00:00+155959'],
        ...['10000-01-01 00:00:00 BC', '4714-11-23 23:59:59 BC', '4714-11-23 23:59:59.999999+00 BC'],
        ...['2024-01-01 24:00:00.5', '2024-01-01 24:00:01', '2024-01-01 23:59:60.5', '0000-01-01 00:00:00'],
        ...['294276-12-31 24:00:00+00', '294276-12-31 23:59:60+00', '294277-01-01 00:00:00+00'],
      ]
      const sql = (type: 'timestamp' | 'timestamptz') => ({
        type,
        expression: (t: { plain: AnyColumn; zoned: AnyColumn }) => (type === 'timestamp' ? t.plain : t.zoned),
      })
      for (const orderBy of ['plain', 'zoned']) {
        for (const value of good) expect([value, await status(orderBy, value)]).toEqual([value, 'a page'])
        for (const value of bad) expect([value, await status(orderBy, value)]).toEqual([value, 400])
      }
      // The zone moves the first over the edge of what can be held, and the second back into it.
      expect(await status('zoned', '294276-12-31 23:59:59-01')).toBe(400)
      expect(await status('zoned', '4714-11-24 00:30:00+01 BC')).toBe(400)
      expect(await status('zoned', '294277-01-01 00:00:00+01')).toBe('a page')
      expect(await status('zoned', '4714-11-23 23:00:00-02 BC')).toBe('a page')
      expect(await status('plain', '294276-12-31 23:59:59-01')).toBe('a page')
      // Without a zone it depends on that of the connection.
      expect(await status('zoned', '294276-12-31 23:59:59')).toBe(400)
      // An expression has its name in the cursor, so the page makes one first.
      for (const type of ['timestamp', 'timestamptz'] as const) {
        const { nextCursor } = await rows.paginate({ orderBy: sql(type), limit: 1 })
        const [name] = JSON.parse(Buffer.from(nextCursor!, 'base64url').toString()) as [string]
        for (const value of bad) {
          const cursor = Buffer.from(JSON.stringify([name, value, 1])).toString('base64url')
          await expect(rows.paginate({ orderBy: sql(type), limit: 1, cursor })).rejects.toThrow(
            InvalidCursorError,
          )
        }
      }
    },
  )

  test('a number with more digits than PostgreSQL holds', async () => {
    const orderBy = { type: 'numeric', expression: (t: { id: AnyColumn }) => t.id } as const
    const { nextCursor } = await rows.paginate({ orderBy, limit: 1 })
    const [name] = JSON.parse(Buffer.from(nextCursor!, 'base64url').toString()) as [string]
    const page = (value: string) =>
      rows.paginate({
        orderBy,
        limit: 1,
        cursor: Buffer.from(JSON.stringify([name, value, 1])).toString('base64url'),
      })
    for (const value of ['1'.repeat(131_073), `0.${'1'.repeat(16_384)}`]) {
      await expect(page(value)).rejects.toThrow(InvalidCursorError)
    }
    for (const value of ['1'.repeat(131_072), `0.${'1'.repeat(16_383)}`, `${'0'.repeat(131_073)}1`]) {
      await expect(page(value)).resolves.toBeDefined()
    }
  })

  test('bytes and what JSON has no word for are no value of an object column', async () => {
    const ids: number[] = []
    for await (const page of rows.batches({ orderBy: 'json', size: 2 })) ids.push(...page.map(({ id }) => id))
    expect(ids).toEqual([1, 2, 3, 4, 5])
    expect(await status('json', null)).toBe('a page')
    for (const value of [{ $bigint: '5' }, { $date: '2024-01-01' }, { $number: 'NaN' }]) {
      expect([value, await status('json', value)]).toEqual([value, 400])
    }
    for (const orderBy of ['bytes', 'list']) {
      for (const value of [null, 1, 'x', true, { $bigint: '5' }, { $date: '2024-01-01' }]) {
        expect([orderBy, value, await status(orderBy, value)]).toEqual([orderBy, value, 400])
      }
    }
  })
})
