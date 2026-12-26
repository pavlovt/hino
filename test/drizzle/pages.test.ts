// The pages of paginate() against the plain sorted list, over random rows, and what the plan of a page far
// down the list reads. On PGlite, and on a server too with POSTGRES_URL.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations } from 'drizzle-orm'
import { drizzle as onServer } from 'drizzle-orm/node-postgres'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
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
