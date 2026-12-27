// `hinojs/drizzle/node-sqlite` on the `node:sqlite` of the runtime. The file is one of the container's
// own: WAL does not work on every folder that a host shares with it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createApp, Injectable } from 'hinojs'
import { memoryDatabase, nodeSqlite } from 'hinojs/drizzle/node-sqlite'
import { defineDatabase } from 'hinojs/drizzle/sqlite'
import { check, equal, pause } from './report.js'

const off = { logger: false as const }
const folder = mkdtempSync(join(tmpdir(), 'hino-sqlite-'))
const notes = sqliteTable('notes', { id: integer().primaryKey(), text: text().notNull() })
const relations = defineRelations({ notes })
const { Database, Repository } = defineDatabase(relations, () =>
  nodeSqlite({ path: join(folder, 'notes.db'), relations }),
)

@Injectable()
class Notes extends Repository('notes') {}

const create = sql`create table notes (id integer primary key, text text not null)`
const ids = async (store: Notes) => (await store.findMany({ orderBy: { id: 'asc' } })).map(({ id }) => id)

await check('use hinojs/drizzle/node-sqlite: a transaction, a rollback and a write beside it', async () => {
  const app = await createApp({ providers: [Database, Notes], health: true, ...off })
  const database = app.get(Database)
  const store = app.get(Notes)
  await database.db.run(create)
  await database.transaction(async () => void (await store.insert({ id: 1, text: 'a' })))

  const undone = database.transaction(async () => {
    await store.insert({ id: 2, text: 'b' })
    await pause(20)
    throw new Error('undo')
  })
  // Outside of the transaction: it waits its turn, and the rollback does not take it away.
  const beside = Promise.resolve(store.insert({ id: 3, text: 'c' }))
  equal(await undone.catch((error: Error) => error.message), 'undo', 'the error')
  await beside
  equal(await ids(store), [1, 3], 'the rows')

  equal((await store.getById(1)).text, 'a', 'the row that is read')
  equal(await store.count(), 2, 'the count')
  await database.checkHealth()
  equal((await app.request('/health')).status, 200, 'the health check')
  await app.close()
})

await check('use memoryDatabase() on SQLite, with a migration', async () => {
  const migrations = join(folder, 'migrations')
  mkdirSync(join(migrations, '20260101000000_first'), { recursive: true })
  writeFileSync(
    join(migrations, '20260101000000_first', 'migration.sql'),
    'CREATE TABLE `notes` (`id` integer PRIMARY KEY, `text` text NOT NULL);',
  )
  const override = await memoryDatabase(Database, { migrations })
  const app = await createApp({ providers: [Database, Notes, override], ...off })
  const store = app.get(Notes)
  await store.insert({ id: 1, text: 'a' })
  equal(await ids(store), [1], 'the rows')
  await app.close()
})

rmSync(folder, { recursive: true, force: true })
