// What the repository layer returns on PostgreSQL, exported as an application does it. SQLite is in a file of
// its own: each file is compiled alone, so that one entry cannot name the types of another.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { createApp } from 'hinojs'
import * as pg from 'hinojs/drizzle'
import { assertNoRow, assertRow, factory } from 'hinojs/drizzle/factory'
import { pageNumberQuery, pageOf, pageQuery, pagesOf } from 'hinojs/drizzle/zod'
import { outboxTable } from 'hinojs/outbox'
import { z } from 'zod'

export const users = pgTable('users', {
  id: serial().primaryKey(),
  name: text().notNull(),
  version: integer().notNull().default(0),
})
export const relations = defineRelations({ users })

export const { Database, Repository } = pg.defineDatabase(relations, () => {
  throw new Error('not run')
})
export class UserService extends Repository('users') {
  // The types of these are written out too.
  one() {
    return this.getById(1)
  }
  some() {
    return this.paginate({ limit: 1 })
  }
  get reads() {
    return {
      table: this.table,
      findById: this.findById,
      insert: this.insert,
      update: this.update,
      upsert: this.upsert,
      paginate: this.paginate,
      batches: this.batches,
    }
  }
}
export const Versioned = Repository('users', { key: 'id', version: 'version' })
export const Composite = Repository('users', { key: ['id', 'name'] })
// With the table not yet named, the types of the rows stay as names.
export function generic<K extends 'users'>(name: K) {
  const Base = Repository(name)
  return (repo: InstanceType<typeof Base>) => ({
    table: repo.table,
    row: repo.getById(undefined as never),
    findById: repo.findById,
    insert: repo.insert,
  })
}
export const database = pg.defineDatabase(relations, () => undefined as never)
export const memory = pg.memoryDatabase(database.Database)
export const testMemory = pg.testDatabase(database.Database)
export const errors = pg.databaseErrors()
export const logger = pg.queryLogger()

export const userFactory = factory(users, (n) => ({ name: `user ${n}` }))
export const madeUser = userFactory.make()
export const found = assertRow(undefined as never, users, { id: 1 })
export const notFound = assertNoRow(undefined as never, users, { id: 1 })

export const query = pageQuery()
export const numberQuery = pageNumberQuery()
export const page = pageOf(z.object({ name: z.string() }))
export const pages = pagesOf(z.object({ name: z.string() }))

export const outbox = outboxTable()

export const application = createApp()
