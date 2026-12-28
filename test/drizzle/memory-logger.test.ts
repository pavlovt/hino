// The option `logger` of both memoryDatabase(): a test counts the queries with it.
import { fileURLToPath } from 'node:url'
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { sqliteTable, integer as whole, text as words } from 'drizzle-orm/sqlite-core'
import { expect, test, vi } from 'vitest'
import * as postgres from '../../src/drizzle/index.js'
import * as inProcess from '../../src/drizzle/node-sqlite.js'
import * as sqlite from '../../src/drizzle/sqlite.js'
import { Injectable } from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

const folder = (example: string) =>
  fileURLToPath(new URL(`../../examples/${example}/migrations`, import.meta.url))

const never = () => {
  throw new Error('connect is not called')
}
const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})
const onPostgres = postgres.defineDatabase(defineRelations({ users }), never)
@Injectable()
class Users extends onPostgres.Repository('users') {}

const workshops = sqliteTable('workshops', {
  id: whole().primaryKey({ autoIncrement: true }),
  title: words().notNull(),
  seats: whole().notNull(),
})
const onSqlite = sqlite.defineDatabase(defineRelations({ workshops }), never)
@Injectable()
class Workshops extends onSqlite.Repository('workshops') {}

test('PostgreSQL: it sees each query, and not the migrations', async () => {
  const logQuery = vi.fn()
  const app = await createTestApp({
    providers: [Users],
    overrides: [
      await postgres.memoryDatabase(onPostgres.Database, {
        migrations: folder('repository'),
        logger: { logQuery },
      }),
    ],
  })
  expect(logQuery).not.toHaveBeenCalled()
  await app.get(Users).insert({ email: 'ada@example.com', name: 'Ada', passwordHash: 'x' })
  await app.get(Users).transaction(() => app.get(Users).findMany({ where: { name: 'Ada' } }))
  const queries = logQuery.mock.calls.map(([query]) => String(query))
  expect(queries.filter((query) => query.startsWith('insert'))).toHaveLength(1)
  expect(queries.filter((query) => query.startsWith('select'))).toHaveLength(1)
  expect(logQuery).toHaveBeenLastCalledWith(expect.stringContaining('select'), ['Ada'])
  await app.close()
}, 60_000)

test('SQLite: it sees each query, and not the migrations', async () => {
  const logQuery = vi.fn()
  const app = await createTestApp({
    providers: [Workshops],
    overrides: [
      await inProcess.memoryDatabase(onSqlite.Database, {
        migrations: folder('sqlite'),
        logger: { logQuery },
      }),
    ],
  })
  expect(logQuery).not.toHaveBeenCalled()
  await app.get(Workshops).insert({ title: 'Pots', seats: 3 })
  expect(await app.get(Workshops).findMany()).toHaveLength(1)
  expect(logQuery).toHaveBeenCalledTimes(2)
  await app.close()
})
