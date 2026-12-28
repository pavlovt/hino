// A page ordered by a JSON column that is NOT NULL, where the JSON itself may be `null`.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { defineDatabase as defineSqlite } from '../../src/drizzle/sqlite.js'
import { createApp, Injectable } from '../../src/index.js'
import { drivers, open, script } from './sqlite.connect.js'

interface Paged {
  batches(options: object): AsyncIterable<unknown[]>
}
async function idsOf(rows: Paged, options: object): Promise<unknown[]> {
  const ids: unknown[] = []
  for await (const page of rows.batches({ size: 1, ...options })) {
    ids.push(...page.map((row) => (row as { id: unknown }).id))
  }
  return ids
}

test('jsonb on PostgreSQL, in the order and as the key', async () => {
  const docs = pg.pgTable('docs', { id: pg.integer().primaryKey(), doc: pg.jsonb().notNull() })
  const keyed = pg.pgTable('keyed', { id: pg.jsonb().primaryKey(), n: pg.integer().notNull() })
  const relations = defineRelations({ docs, keyed })
  const client = new PGlite()
  await client.exec(`create table docs (id integer primary key, doc jsonb not null);
    insert into docs values (1, 'null'), (2, '1'), (3, '2'), (4, 'null'), (5, '"null"');
    create table keyed (id jsonb primary key, n integer not null);
    insert into keyed values ('null', 0), ('1', 0), ('2', 0)`)
  const { Database, Repository } = defineDatabase(relations, () => drizzle({ client, relations }))
  @Injectable()
  class Docs extends Repository('docs') {}
  @Injectable()
  class Keyed extends Repository('keyed') {}
  const app = await createApp({ providers: [Database, Docs, Keyed], logger: false })
  const sorted = async (way: string) =>
    (await client.query<{ id: number }>(`select id from docs order by doc ${way}, id ${way}`)).rows.map(
      ({ id }) => id,
    )
  for (const direction of ['asc', 'desc'] as const) {
    expect(await idsOf(app.get(Docs), { orderBy: 'doc', direction })).toEqual(await sorted(direction))
    const keys = direction === 'asc' ? [null, 1, 2] : [2, 1, null]
    expect(await idsOf(app.get(Keyed), { direction })).toEqual(keys)
    expect(await idsOf(app.get(Keyed), { orderBy: 'n', direction })).toEqual(keys)
    const orderBy = { type: 'integer', expression: (t: { n: pg.AnyPgColumn }) => t.n }
    expect(await idsOf(app.get(Keyed), { orderBy, direction })).toEqual(keys)
  }
  await app.close()
})

test.each(drivers)('text and blob on SQLite with %s', async (driver) => {
  const docs = lite.sqliteTable('docs', {
    id: lite.integer().primaryKey(),
    text: lite.text({ mode: 'json' }).notNull(),
    blob: lite.blob({ mode: 'json' }).notNull(),
  })
  const relations = defineRelations({ docs })
  const { Database, Repository } = defineSqlite(relations, () => open(driver, ':memory:', { relations }))
  @Injectable()
  class Docs extends Repository('docs') {}
  const app = await createApp({ providers: [Database, Docs], logger: false })
  const values = ['null', '1', '2', 'null', '"x"']
  await script(
    app.get(Database).root,
    `create table docs (id integer primary key, text text not null, blob blob not null);
     insert into docs values ${values.map((v, n) => `(${n + 1}, '${v}', cast('${v}' as blob))`).join(', ')}`,
  )
  for (const orderBy of ['text', 'blob']) {
    // As text: "x", 1, 2, null.
    expect(await idsOf(app.get(Docs), { orderBy })).toEqual([5, 2, 3, 1, 4])
    expect(await idsOf(app.get(Docs), { orderBy, direction: 'desc' })).toEqual([4, 1, 3, 2, 5])
  }
  await app.close()
})
