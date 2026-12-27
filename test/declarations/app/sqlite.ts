// The same on SQLite, with `nodeSqlite()`.
import { defineRelations } from 'drizzle-orm'
import { integer as int, primaryKey, sqliteTable, text as str } from 'drizzle-orm/sqlite-core'
import { createApp } from 'hinojs'
import * as nodeSqliteEntry from 'hinojs/drizzle/node-sqlite'
import * as sqlite from 'hinojs/drizzle/sqlite'
import { sqliteOutboxTable } from 'hinojs/outbox'

export const notes = sqliteTable('notes', {
  id: int().primaryKey(),
  title: str().notNull(),
  version: int().notNull().default(0),
})
export const tags = sqliteTable('tags', { note: int().notNull(), tag: str().notNull() }, (t) => [
  primaryKey({ columns: [t.note, t.tag] }),
])
export const liteRelations = defineRelations({ notes, tags })

export const connection = nodeSqliteEntry.nodeSqlite({ relations: liteRelations })
export const lite = sqlite.defineDatabase(liteRelations, () => connection)
export const { Database: LiteDatabase, Repository: LiteRepository } = lite
export class NoteService extends LiteRepository('notes') {
  one() {
    return this.getById(1)
  }
  get reads() {
    return { table: this.table, findById: this.findById, update: this.update, paginate: this.paginate }
  }
}
export const LiteVersioned = LiteRepository('notes', { key: 'id', version: 'version' })
export const LiteComposite = LiteRepository('tags', { key: ['note', 'tag'] })
export function generic<K extends 'notes'>(name: K) {
  const Base = LiteRepository(name)
  return (repo: InstanceType<typeof Base>) => ({
    table: repo.table,
    row: repo.getById(undefined as never),
    findById: repo.findById,
    insert: repo.insert,
  })
}
export const liteMemory = nodeSqliteEntry.memoryDatabase(lite.Database)
export const liteErrors = sqlite.databaseErrors()
export const liteLogger = sqlite.queryLogger()

export const liteOutbox = sqliteOutboxTable()

export const application = createApp()
