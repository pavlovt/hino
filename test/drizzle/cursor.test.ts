// The values at the edge of a type, in the cursor that paginate() makes itself and in one made by hand.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, expect, test } from 'vitest'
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
