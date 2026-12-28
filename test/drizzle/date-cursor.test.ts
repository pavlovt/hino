// A `date()` column holds more than a `Date` does, and a page of it gets a cursor like any other.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { defineDatabase, InvalidCursorError } from '../../src/drizzle/index.js'
import { createApp, Injectable } from '../../src/index.js'

const days = pg.pgTable('days', { id: pg.integer().primaryKey(), day: pg.date().notNull() })
const relations = defineRelations({ days })
let client: PGlite
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client, relations }))

@Injectable()
class Days extends Repository('days') {}

const make = () => createApp({ providers: [Database, Days], logger: false })
let app: Awaited<ReturnType<typeof make>>
beforeAll(async () => {
  client = new PGlite()
  await client.exec(`create table days (id integer primary key, day date not null);
    insert into days values (1, '-infinity'), (2, '4714-11-24 BC'), (3, '0044-03-15 BC'), (4, '2024-02-29'),
      (5, '10000-01-01'), (6, '5874897-12-31'), (7, 'infinity')`)
  app = await make()
}, 60_000)
afterAll(() => app.close())

test('the pages have every day once, in both directions', async () => {
  for (const direction of ['asc', 'desc'] as const) {
    const ids: number[] = []
    for await (const rows of app.get(Days).batches({ orderBy: 'day', direction, size: 1 })) {
      ids.push(...rows.map(({ id }) => id))
    }
    expect(ids).toEqual(direction === 'asc' ? [1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1])
  }
})

test('a day that PostgreSQL cannot hold is no cursor', async () => {
  const first = await app.get(Days).paginate({ orderBy: 'day', limit: 1 })
  const at = (day: string) => {
    const made = JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString())
    const swapped = JSON.stringify(made).replace('"-infinity"', JSON.stringify(day))
    return app
      .get(Days)
      .paginate({ orderBy: 'day', limit: 1, cursor: Buffer.from(swapped).toString('base64url') })
  }
  for (const day of ['4714-11-23 BC', '5874898-01-01', '0000-01-01', '2023-02-29', '99999999-01-01', 'now']) {
    await expect(at(day), day).rejects.toThrow(InvalidCursorError)
  }
})
