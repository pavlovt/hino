// The outbox on a database of `hinojs/drizzle` or `hinojs/drizzle/sqlite`: the statements of the store run
// through Drizzle, and a message joins the transaction of the code. Not a part of the package's exports.
import { getTableName, is, sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { App } from '../app.js'
import { enlisting } from '../drizzle/enlist.js'
import type { DatabaseService, Db } from '../drizzle/index.js'
import { bare } from '../error-for-log.js'
import type { Class } from '../metadata.js'
import type { Source } from './core.js'
import { join, quoted, type Run } from './statement.js'
import { dialects, type NewMessage, type OutboxStore, outboxStore } from './store.js'
import type { OutboxTable, SqliteOutboxTable } from './table.js'

/** Runs a statement of the store, also in a transaction of Drizzle. */
const onDrizzle =
  (db: Db<any>, sqlite: boolean): Run =>
  async ({ parts, values }) => {
    const built = sql.join(
      parts.flatMap((part, n) => (n === 0 ? [sql.raw(part)] : [sql`${values[n - 1]}`, sql.raw(part)])),
    )
    if (sqlite) return (db as any).all(built)
    const result = (await db.execute(built)) as any
    // postgres.js gives the rows themselves, the other drivers an object that has them.
    return Array.isArray(result) ? result : result.rows
  }

/** The store of `table`, on `db` outside of a transaction. */
export function drizzleStore(db: Db<any>, table: OutboxTable | SqliteOutboxTable): OutboxStore {
  const isSqlite = is(table, SQLiteTable)
  const name = getTableName(table)
  // A table of another schema than the default is written with it, as Drizzle does.
  const schema = isSqlite ? undefined : getTableConfig(table).schema
  return outboxStore(
    dialects[isSqlite ? 'SQLite' : 'PostgreSQL'],
    { name, sql: join(schema ? [quoted(schema), quoted(name)] : [quoted(name)], '.') },
    onDrizzle(db, isSqlite),
  )
}

export function drizzleSource(
  app: App,
  { database, table }: { database: Class<any>; table: OutboxTable | SqliteOutboxTable },
): Source {
  const service = app.get(database) as DatabaseService<any>
  const isSqlite = is(table, SQLiteTable)
  const runOn = (db: Db<any>) => onDrizzle(db, isSqlite)
  const store = drizzleStore(service.root, table)
  const { enlist, on } = enlisting.get(service) ?? {}
  if (!enlist) {
    throw new Error('hino: outbox({ database }) takes the `Database` class that defineDatabase() returned.')
  }
  if (on !== store.dialect.name) {
    const make = on === 'SQLite' ? 'sqliteOutboxTable()' : 'outboxTable()'
    throw new Error(
      `hino: outbox({ table }) is a table of ${store.dialect.name}, and the database is ${on}. Use ${make}.`,
    )
  }
  /** Writes the messages of one transaction, right before it commits. */
  const write = async (tx: Db<any>, rows: NewMessage[]) => {
    try {
      await store.insert(runOn(tx), rows)
    } catch (error) {
      // Without the payloads, which Drizzle puts into the message.
      throw new Error('hino: the messages could not be written to the outbox', { cause: bare(error) })
    }
  }
  return {
    name: 'outbox',
    store,
    check: isSqlite ? () => store.unsafe() : undefined,
    write: (prepare, wake) =>
      // The promise itself, and no other one made from it, which nobody would catch.
      enlist(async () => {
        const { result, row } = await prepare()
        if (row) service.afterCommit(wake)
        return row ? { result, row } : { result }
      }, write),
    writeIn: () =>
      Promise.reject(
        new Error(
          'hino: outbox.in(tx) is for a client such as Kysely or Prisma. With hinojs/drizzle the outbox knows ' +
            'the transaction: use add(), emit() or broadcast() without in().',
        ),
      ),
    transaction: () => Promise.reject(new Error('hino: use transaction() of the database.')),
    // Also the database itself outside of a transaction.
    within: () => runOn(service.db),
    afterCommit: (work) => service.afterCommit(work),
    inTransaction: () => service.inTransaction,
  }
}
