// The pages of paginate() against the plain sorted list, over random rows, and what the plan of a page far
// down the list reads. On PGlite, and on a server too with POSTGRES_URL.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { drizzle as onServer } from 'drizzle-orm/node-postgres'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { defineDatabase, InvalidCursorError } from '../../src/drizzle/index.js'
import { type App, createApp, Injectable } from '../../src/index.js'

const pages = pg.pgTable('page_rows', {
  id: pg.integer().primaryKey(),
  owner: pg.integer().notNull(),
  note: pg.text(),
  rank: pg.smallint().notNull(),
  at: pg.timestamp({ withTimezone: true }).notNull(),
  // The rows are sorted by the column's own collation: here two that differ from the database's.
  code: pg.text().notNull(),
  label: pg.text().notNull(),
  price: pg.numeric().notNull(),
  // Their values are other ones in JavaScript, in the cursor and in the database.
  big: pg.bigint({ mode: 'bigint' }).notNull(),
  uid: pg.uuid().notNull(),
  day: pg.date({ mode: 'date' }).notNull(),
})
const named = pg.pgTable('page_names', { key: pg.text().primaryKey(), rank: pg.integer().notNull() })
const relations = defineRelations({ pages, named })

const url = process.env.POSTGRES_URL
/** 1, 2, 3 ... mixed up, the same each time: a failure can be run again. */
function random(seed: number) {
  let state = seed
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return (state >> 8) % below
  }
}

describe.each([{ name: 'PGlite' }, ...(url ? [{ name: 'a server' }] : [])])('pages on $name', ({ name }) => {
  const statements: { query: string; params: unknown[] }[] = []
  const logger = { logQuery: (query: string, params: unknown[]) => void statements.push({ query, params }) }
  let run: (query: string, params?: unknown[]) => Promise<any[]>
  let end: () => Promise<unknown>
  let connect: () => any
  let app: App

  const { Database, Repository } = defineDatabase(relations, () => connect())

  @Injectable()
  class Pages extends Repository('pages') {}
  @Injectable()
  class Named extends Repository('named', { key: 'key' }) {}

  beforeAll(async () => {
    if (name === 'PGlite') {
      const client = new PGlite()
      run = async (query, params) => (await client.query(query, params)).rows
      connect = () => drizzle({ client, relations, logger })
      end = async () => {}
    } else {
      const client = new Client(url)
      await client.connect()
      run = async (query, params) => (await client.query(query, params)).rows
      connect = () => onServer(url!, { relations, logger })
      end = () => client.end()
    }
    await run('drop table if exists page_rows, page_names')
    await run(`create table page_rows (id integer primary key, owner integer not null, note text,
      rank smallint not null, at timestamptz not null, code text collate "C" not null,
      label text collate "POSIX" not null, price numeric not null, big bigint not null, uid uuid not null, day date not null)`)
    await run('create table page_names (key text primary key, rank integer not null)')
    app = await createApp({ providers: [Database, Pages, Named], logger: false })
  }, 60_000)
  afterAll(async () => {
    await app?.close()
    if (name !== 'PGlite') await run('drop table if exists page_rows, page_names')
    await end?.()
  })

  test('all pages together are the sorted list, each row once', async () => {
    for (let seed = 1; seed <= 6; seed++) {
      const next = random(seed)
      const words = ['a', 'A', 'b', 'B', 'ä', '', ' a', 'a b', 'ab', 'Z', '€', '\u{1f600}', "'", '\\']
      const rows = Array.from({ length: 90 }, (_, at) => ({
        id: (at * 37) % 101, // no order of writing
        owner: next(3),
        note: next(3) === 0 ? null : words[next(words.length)]!,
        rank: next(5) - 2,
        // Microseconds, which a Date does not have, and equal ones.
        at: `2026-01-0${1 + next(2)} 10:00:00.12300${next(4)}+00`,
        code: words[next(words.length)]!,
        label: words[next(words.length)]!,
        price: ['NaN', '1.50', '1.5', '-3', '0', '29.123456789012345678901'][next(6)]!,
        big: ['9223372036854775807', '-9223372036854775808', '9007199254740993', '0'][next(4)]!,
        uid: `00000000-0000-4000-8000-00000000000${next(4)}`,
        day: `2026-0${1 + next(3)}-31`.replace('02-31', '02-28'),
      }))
      await run('truncate page_rows')
      await run('insert into page_rows select * from json_populate_recordset(null::page_rows, $1::json)', [
        JSON.stringify(rows),
      ])
      const filters = [
        { sql: 'true', where: undefined },
        { sql: 'owner = 1', where: { owner: 1 } },
        { sql: 'note is null', where: { note: { isNull: true } } },
        {
          sql: "(note is null or note > 'a')",
          where: { OR: [{ note: { isNull: true } }, { note: { gt: 'a' } }] },
        },
      ] as const
      for (const orderBy of [
        'id',
        'rank',
        'at',
        'code',
        'label',
        'price',
        'owner',
        'big',
        'uid',
        'day',
      ] as const) {
        for (const direction of ['asc', 'desc'] as const) {
          for (const { sql, where } of filters) {
            const plain = await run(
              `select id from page_rows where ${sql} order by ${orderBy} ${direction}, id ${direction}`,
            )
            const got: number[] = []
            const size = 1 + next(12)
            for await (const items of app
              .get(Pages)
              .batches({ orderBy, direction, size, where: where as never }))
              got.push(...items.map(({ id }) => id))
            expect(got, `${seed} ${orderBy} ${direction} ${sql} ${size}`).toEqual(plain.map(({ id }) => id))
          }
        }
      }
      // Once without the database's own sorting.
      const own = [...rows].sort((a, b) => b.rank - a.rank || b.id - a.id).map(({ id }) => id)
      const got: number[] = []
      for await (const items of app.get(Pages).batches({ orderBy: 'rank', direction: 'desc', size: 7 }))
        got.push(...items.map(({ id }) => id))
      expect(got).toEqual(own)
    }
  }, 60_000)

  test('by an expression of each type: the sorted list too, with NULL in its place', async () => {
    const next = random(7)
    const some = <T>(values: T[]) => values[next(values.length)]!
    const rows = Array.from({ length: 60 }, (_, at) => ({
      id: (at * 37) % 101,
      owner: next(3),
      note: some([null, 'a', 'B', 'ä', '', "'"]),
      rank: next(5) - 2,
      at: some(['2026-01-01 10:00:00.123001+00', '2026-01-01 10:00:00.123002+00', 'infinity']),
      code: some(['a', 'A', 'b', 'B']),
      label: some(['a', 'A', 'b', 'B']),
      price: some(['NaN', '1.50', '1.5', '-3', '29.123456789012345678901', 'Infinity']),
      big: some(['9223372036854775807', '-9223372036854775808', '9007199254740993']),
      uid: `00000000-0000-4000-8000-00000000000${next(4)}`,
      day: some(['2026-01-31', '2026-02-28', '0044-03-15 BC', '-infinity']),
    }))
    await run('truncate page_rows')
    await run('insert into page_rows select * from json_populate_recordset(null::page_rows, $1::json)', [
      JSON.stringify(rows),
    ])
    const absent = (column: string) => `case when note is not null then ${column} end`
    for (const [type, text] of [
      ['text', 'lower(note)'],
      ['text', 'code'],
      ['text', 'label collate "C"'],
      ['integer', absent('rank * 1000')],
      ['bigint', absent('big')],
      ['numeric', absent('price')],
      ['double precision', absent('price::float8 / 3')],
      ['real', absent('price::float4 / 3')],
      ['boolean', absent('owner = 1')],
      ['date', absent('day')],
      ['timestamp', absent("(at at time zone 'UTC')")],
      ['timestamptz', absent('at')],
      ['uuid', absent('uid')],
    ] as const) {
      for (const direction of ['asc', 'desc'] as const) {
        for (const where of [undefined, { owner: 1 }]) {
          const plain = await run(
            `select id from page_rows where ${where ? 'owner = 1' : 'true'} order by ${text} ${direction}, id ${direction}`,
          )
          const got: number[] = []
          // The names of the columns are those of one table, so the expression can be plain text.
          const orderBy = { expression: () => sql.raw(text), type }
          for await (const items of app.get(Pages).batches({ orderBy, direction, size: 1 + next(5), where }))
            got.push(...items.map(({ id }) => id))
          expect(got, `${text} ${direction}`).toEqual(plain.map(({ id }) => id))
        }
      }
    }
  }, 60_000)

  test('a cursor by hand for an expression is a page or an InvalidCursorError', async () => {
    const types = ['text', 'integer', 'bigint', 'numeric', 'double precision', 'real', 'boolean'] as const
    for (const type of [...types, 'date', 'timestamp', 'timestamptz', 'uuid'] as const) {
      const orderBy = { expression: () => sql`null`, type }
      await run('truncate page_rows')
      await run(`insert into page_rows select n, 0, null, 0, now(), '', '', 0, 0, gen_random_uuid(), now()
        from generate_series(1, 2) n`)
      const { nextCursor } = await app.get(Pages).paginate({ orderBy, limit: 1 })
      const [order, value, id] = JSON.parse(Buffer.from(nextCursor!, 'base64url').toString())
      expect([value, id]).toEqual([null, 1])
      let pages = 0
      for (const made of [
        ...[
          1,
          true,
          {},
          [],
          'x',
          '',
          'a\0b',
          '1',
          '-1.5',
          '1e400',
          '1e-400',
          '1e39',
          '1e-50',
          '3e9',
          '3000000000',
        ],
        ...['9'.repeat(30), 'NaN', 'Infinity', 'infinity', '2024-02-30', '2024-02-29', '2024-01-01 25:00:00'],
        ...['2024-01-01 10:00:00+00', 'true', 't', '00000000-0000-4000-8000-000000000000', '0000-01-01'],
        ...[{ $date: 'zz' }, { $bigint: '1' }, { $number: 'NaN' }, '-infinity', '2024-1-1', '--', '5 BC'],
      ]) {
        const cursor = Buffer.from(JSON.stringify([order, made, 1])).toString('base64url')
        await app
          .get(Pages)
          .paginate({ orderBy, limit: 1, cursor })
          .then(
            () => pages++,
            (error: unknown) => expect(error, `${type} ${String(made)}`).toBeInstanceOf(InvalidCursorError),
          )
      }
      expect(pages, type).toBeGreaterThan(0)
    }
  })

  test('a text key breaks ties by its collation', async () => {
    const keys = ['a', 'A', 'b', 'B', 'ab', 'a b', 'ä', 'Z', '-a', "it's", '10', '9']
    await app.get(Named).insertMany(keys.map((key, at) => ({ key, rank: at % 2 })))
    for (const direction of ['asc', 'desc'] as const) {
      const plain = await run(`select key from page_names order by rank ${direction}, key ${direction}`)
      const got: string[] = []
      for await (const items of app.get(Named).batches({ orderBy: 'rank', direction, size: 1 }))
        got.push(...items.map(({ key }) => key))
      expect(got).toEqual(plain.map(({ key }) => key))
    }
  })

  // `a < x OR (a = x AND id < y)` reads every row before the page: 9,000 here.
  test('a page far down the list reads as little as the first one', async () => {
    await run('truncate page_rows')
    // Ten rows for each time, so that the second column counts too.
    await run(`insert into page_rows select n, n % 2, null, 0, timestamptz '2026-01-01' + (n / 20) * interval '1 us',
      '', '', 0, 0, gen_random_uuid(), '2026-01-01' from generate_series(1, 20000) n`)
    await run('create index page_rows_index on page_rows (owner, at, id)')
    await run('vacuum analyze page_rows')
    for (const direction of ['asc', 'desc'] as const) {
      const options = { orderBy: 'at', direction, limit: 20, where: { owner: 1 } } as const
      const read = async (cursor: string | undefined) => {
        statements.length = 0
        const page = await app.get(Pages).paginate({ ...options, cursor })
        expect(statements).toHaveLength(1)
        const { query, params } = statements[0]!
        const [explained] = await run(`explain (analyze, buffers, format json) ${query}`, params)
        const { Plan: plan } = explained['QUERY PLAN'][0]
        const nodes: any[] = []
        const visit = (node: any) => {
          nodes.push(node)
          node.Plans?.forEach(visit)
        }
        visit(plan)
        return {
          page,
          buffers: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'],
          removed: Math.max(...nodes.map((node) => node['Rows Removed by Filter'] ?? 0)),
          condition: nodes.map((node) => node['Index Cond'] ?? '').join(''),
        }
      }
      const first = await read(undefined)
      let cursor: string | undefined
      let depth = 0
      for (; depth < 9000; depth += 1000)
        cursor = (await app.get(Pages).paginate({ ...options, limit: 1000, cursor })).nextCursor!
      const deep = await read(cursor)
      expect(deep.page.items).toHaveLength(20)
      expect(deep.condition).toContain('ROW(')
      expect(deep.removed).toBe(0)
      expect(deep.buffers).toBeLessThanOrEqual(first.buffers + 5)
    }
  }, 60_000)
})
