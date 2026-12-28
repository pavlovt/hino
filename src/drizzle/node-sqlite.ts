// SQLite in this process, with the `node:sqlite` of Node or Bun. An entry of its own, because a runtime
// without that module, such as Cloudflare Workers, uses `hinojs/drizzle/sqlite` with libSQL.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { AnyRelations, Logger } from 'drizzle-orm'
import { drizzle as synchronous } from 'drizzle-orm/node-sqlite'
import { nodeSQLiteCodecs } from 'drizzle-orm/node-sqlite/codecs'
import { migrate } from 'drizzle-orm/node-sqlite/migrator'
import type { SQLiteAsyncDatabase } from 'drizzle-orm/sqlite-core/async/db'
import { drizzle, type SqliteProxyExecutors } from 'drizzle-orm/sqlite-proxy'
import type { OnApplicationBootstrap } from '../app.js'
import type { ClassProvider } from '../di/container.js'
import type { Class } from '../metadata.js'
import { connections, defined } from './core.js'
import { Gate, gates } from './gate.js'
import type { DatabaseService } from './sqlite.js'

/** What a write without `returning()` resolves with. */
export interface NodeSqliteResult {
  changes: number
  lastInsertRowid: number | bigint
}

/** The database that {@link nodeSqlite} opens. `$client` is the connection itself, past the queue. */
export type NodeSqliteDatabase<R extends AnyRelations> = SQLiteAsyncDatabase<'async', NodeSqliteResult, R> & {
  readonly $client: DatabaseSync
}

export interface NodeSqliteOptions<R extends AnyRelations> {
  /** The file, which is made when it is not there. Default: a database in memory, gone with the process. */
  path?: string
  /** What `defineRelations()` returned. */
  relations: R
  /** Drizzle's own option, such as `queryLogger()`. */
  logger?: boolean | Logger
  /**
   * `false` leaves the journal of the file as it is, for a file system that cannot do WAL, such as one of a
   * network. A process that reads the file can then keep another one from writing. Default true.
   */
  wal?: boolean
}

type Row = Record<string, unknown> | unknown[]

const plain = (value: unknown): unknown =>
  typeof value === 'bigint' && value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER
    ? Number(value)
    : value

const plainRow = (row: Row): Row => {
  if (Array.isArray(row)) return row.map(plain)
  // Their prototype is null, and a row of the other drivers is a plain object.
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(row)) copy[key] = plain(row[key])
  return copy
}

/** A number for a column of numbers. One that it cannot hold is an error, as in libSQL, and no other number. */
function safeNumber(value: unknown): number {
  if (typeof value === 'bigint') {
    throw new RangeError(
      `hino: the database holds ${value}, which a number cannot. Read it with sql\`...\`, or declare the ` +
        "column as numeric({ mode: 'bigint' }).",
    )
  }
  return Number(value)
}

const codecs = {
  ...nodeSQLiteCodecs,
  integer: { ...nodeSQLiteCodecs.integer, normalize: safeNumber },
  'numeric:number': { ...nodeSQLiteCodecs['numeric:number'], normalize: safeNumber },
}

/**
 * Opens a SQLite database for `defineDatabase()` of `hinojs/drizzle/sqlite`:
 *
 * ```ts
 * defineDatabase(relations, () => nodeSqlite({ path: inject(Env).DATABASE_FILE, relations }))
 * ```
 *
 * It has one connection. A transaction has it to itself, and every other query waits its turn. Drizzle's own
 * driver for `node:sqlite` cannot be used: its `transaction()` commits before an `async` function has done
 * anything. The file is set to WAL, and `synchronous` stays `full`: what was committed is on the disk.
 */
export function nodeSqlite<R extends AnyRelations>(options: NodeSqliteOptions<R>): NodeSqliteDatabase<R> {
  const { path = ':memory:', relations, logger, wal = true } = options
  // The time is for the switch to WAL alone, which another process may hold up.
  const client = new DatabaseSync(path, { timeout: 5_000 })
  if (typeof client.isTransaction !== 'boolean') {
    client.close()
    throw new Error(
      'hino: nodeSqlite() needs Node 22.16, 24 or later, or Bun: `node:sqlite` is too old here.',
    )
  }
  try {
    const { journal_mode: mode } = client
      .prepare(wal ? 'pragma journal_mode = wal' : 'pragma journal_mode')
      .get()!
    if (wal && mode !== 'wal' && mode !== 'memory') {
      throw new Error(
        `hino: ${path} could not be set to WAL, it is "${mode}". Is it on a network, or may it only be read? ` +
          '`wal: false` leaves it as it is.',
      )
    }
    client.exec('pragma synchronous = full; pragma foreign_keys = on; pragma busy_timeout = 0')
  } catch (error) {
    client.close()
    throw error
  }

  const statement = (text: string, mode?: 'array' | 'object') => {
    const prepared = client.prepare(text)
    prepared.setReadBigInts(true)
    prepared.setReturnArrays(mode === 'array')
    return prepared
  }
  const now = {
    all: (text: string, params: SQLInputValue[], mode?: 'array' | 'object') =>
      (statement(text, mode).all(...params) as Row[]).map(plainRow),
    get: (text: string, params: SQLInputValue[], mode?: 'array' | 'object') => {
      const row = statement(text, mode).get(...params) as Row | undefined
      return row && plainRow(row)
    },
    run: (text: string, params: SQLInputValue[]) => plainRow(statement(text).run(...params) as never),
  }
  const gate = new Gate({
    probe: () => client.prepare('select 1').get(),
    left() {
      if (!client.isOpen || !client.isTransaction) return undefined
      // Drizzle says nothing when its rollback fails. The next one must not find a transaction here.
      try {
        client.exec('rollback')
        return undefined
      } catch (error) {
        client.close()
        return `A transaction could not be ended, so the SQLite database was closed: ${String(error)}`
      }
    },
  })
  type Method = (text: string, params: any[], mode?: any) => unknown
  const each = (change: (method: Method) => Method) =>
    Object.fromEntries(
      Object.entries(now).map(([key, method]) => [key, change(method as Method)]),
    ) as unknown as SqliteProxyExecutors<NodeSqliteResult>

  const outside = each(
    (method) => (text, params, mode) =>
      gate.run(() => {
        const result = method(text, params, mode)
        if (client.isTransaction) {
          client.exec('rollback')
          throw new Error(
            'hino: a transaction was begun with SQL. All queries would be in it. Use transaction().',
          )
        }
        return result
      }),
  )
  const inside = each((method) => async (text, params, mode) => {
    // A full disk or `raise(rollback)` ends the whole transaction, and what follows would be stored by itself.
    if (!client.isTransaction && !text.startsWith('begin')) {
      throw new Error('hino: SQLite has rolled this transaction back, after an error in it. It cannot go on.')
    }
    return method(text, params, mode)
  })
  const config = { relations, codecs, ...(logger !== undefined && { logger }) }
  const root = drizzle(outside, config)
  const transactions = drizzle(inside, config)
  root.transaction = ((fn: (tx: any) => Promise<unknown>) =>
    gate.transaction((begun) =>
      transactions.transaction(
        (tx) => {
          begun()
          return fn(tx)
        },
        { behavior: 'immediate' },
      ),
    )) as typeof root.transaction
  // The app closes it by its own name, and then nobody has to wait any more.
  const close = client.close.bind(client)
  client.close = () => {
    gate.close()
    close()
  }
  gates.set(client, gate)
  return Object.assign(root, { $client: client }) as unknown as NodeSqliteDatabase<R>
}

export interface MemoryDatabaseOptions {
  /** The folder of the committed migrations, as given to Drizzle Kit's `out`. Applied at boot. */
  migrations?: string
  /**
   * Drizzle's own option: an object with `logQuery(query, params)`, or `true` for the console. It sees each
   * query, so a test can count them. The migrations are not in it.
   */
  logger?: boolean | Logger
}

/**
 * The provider that puts SQLite in memory in the place of the application's database, in a test or to run the
 * application without a file: `createTestApp({ overrides: [await memoryDatabase(Database, { migrations })] })`.
 * `Database` is that of `hinojs/drizzle/sqlite`, whatever its `connect` uses. Every app that is built with it
 * gets a new, empty database, which is gone when the app is closed. It is the application's own class with
 * another connection, so transactions and repositories work as in production.
 *
 * One thing differs when `connect` uses libSQL: a raw write without `returning()` resolves here with what
 * `node:sqlite` says, `changes` and `lastInsertRowid`, and libSQL has `rowsAffected`. Read the rows with
 * `returning()`, or use `updateMany()` and `deleteMany()` of a repository, which count on both.
 */
export async function memoryDatabase<R extends AnyRelations>(
  Database: Class<DatabaseService<R>>,
  options: MemoryDatabaseOptions = {},
): Promise<ClassProvider<DatabaseService<R>>> {
  const info = defined.get(Database)
  if (!info)
    throw new Error('hino: memoryDatabase() takes the `Database` class that defineDatabase() returned.')
  const { migrations, logger } = options

  class MemoryDatabase
    extends (Database as Class<DatabaseService<AnyRelations>>)
    implements OnApplicationBootstrap
  {
    onApplicationBootstrap(): void {
      if (!migrations) return
      // Drizzle's own migrator is that of its synchronous driver. It runs on the same connection, past the
      // queue: it is done before anything else can begin.
      const client = (this.root as unknown as NodeSqliteDatabase<AnyRelations>).$client
      migrate(synchronous({ client }), { migrationsFolder: migrations })
    }
  }
  connections.set(MemoryDatabase, () =>
    nodeSqlite({ relations: info.relations, ...(logger !== undefined && { logger }) }),
  )
  return { provide: Database, useClass: MemoryDatabase as never }
}
