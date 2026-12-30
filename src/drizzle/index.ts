// A repository layer for Drizzle on PostgreSQL: the database as one provider, a base class for
// the services that read and write one table, and transactions without a `tx` argument.
// `hinojs/drizzle/sqlite` is the same for SQLite. Experimental until Drizzle 1.0 is final.
import { type AnyRelations, type Logger, sql } from 'drizzle-orm'
import {
  getTableConfig,
  type LockStrength,
  type PgQueryResultHKT,
  type PgTable,
  type PgTransactionConfig,
} from 'drizzle-orm/pg-core'
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import type { OnApplicationBootstrap } from '../app.js'
import type { ClassProvider } from '../di/container.js'
import { BadRequestException, ConflictException, type ErrorMapper } from '../http/exceptions.js'
import type { Class } from '../metadata.js'
import { driverError, REFUSED } from '../postgres/codes.js'
import { type ConstraintErrors, databaseErrors as postgresDatabaseErrors } from '../postgres/index.js'
import {
  connections,
  type Dialect,
  define,
  defined,
  InvalidCursorError,
  type OrderType,
  StaleRowError,
  textFits,
} from './core.js'
import type { ColumnOf, DatabaseServiceOf, Key, NumberColumnOf, RepositoryOf } from './types.js'

export type { ConstraintErrors } from '../postgres/index.js'
export { InvalidCursorError, type QueryLoggerOptions, queryLogger, StaleRowError } from './core.js'
// An application that exports what `defineDatabase` returns, with `declaration: true`, has these in its own
// declarations: without a name here, TypeScript refuses to write them (TS2883).
export type {
  BatchOptions,
  ColumnOf,
  IdOf,
  Key,
  LazyPage,
  NewRow,
  NumberColumnOf,
  NumberedPage,
  NumberedPageOptions,
  OrderExpression,
  Page,
  PageOptions,
  Row,
  TableOf,
} from './types.js'

/**
 * A Drizzle database on PostgreSQL, whatever the driver: `drizzle-orm/node-postgres`,
 * `drizzle-orm/pglite`, and a transaction of either.
 */
export type Db<R extends AnyRelations> = PgAsyncDatabase<PgQueryResultHKT, R>

/** Drizzle's options of a transaction, and `retry`. */
export type TransactionOptions = PgTransactionConfig & {
  /**
   * How many times to run the transaction again when PostgreSQL refuses it because of another
   * one that ran at the same time: a serialization failure or a deadlock. Default 0. The
   * function then runs more than once, so what it does outside the database belongs in
   * `afterCommit`. Inside another transaction it has no effect: the outermost one decides.
   */
  retry?: number
}

export interface ReadOptions {
  /**
   * Locks the row until the transaction ends: `'update'` keeps every other writer and locker
   * out, `'share'` lets others read it with a lock too. Throws outside a transaction, where
   * the lock would be given back at once.
   */
  lock?: LockStrength
}

/** The base class that `Repository('users')` returns: reads and writes of one table. */
export interface TableRepository<R extends AnyRelations, K extends Key<R>, KeyColumns, Version = never>
  extends RepositoryOf<Db<R>, R, K, KeyColumns, Version, TransactionOptions, ReadOptions> {}

/** The provider that `defineDatabase` returns as `Database`. */
export interface DatabaseService<R extends AnyRelations>
  extends DatabaseServiceOf<Db<R>, TransactionOptions> {}

export interface DatabaseOptions<R extends AnyRelations> {
  /** Closes the connection at shutdown. Default: the client's `end()` or `close()`. */
  close?: (db: Db<R>) => unknown
}

/** The cursor has the text of each type, and `::text` first, so that no driver reads the parameter in its own way. */
const orderTypes = Object.fromEntries(
  Object.entries(textFits).map(([type, fits]) => {
    const cast = sql.raw(`::${type}`)
    const order: OrderType = {
      as: (expression) => sql`(${expression})${cast}`,
      read: (converted) => sql`${converted}::text`,
      bound: (value) => sql`${value}::text${cast}`,
      fits,
    }
    return [type, order]
  }),
)

const postgres: Dialect = {
  name: 'PostgreSQL',
  tableConfig: (table) => getTableConfig(table as PgTable),
  // Hyperdrive would answer a constant from its cache, also while the database is down.
  health: (root, kept) => root.execute(kept ? sql`select 1` : sql`select now()`),
  transaction: (options) => (Object.keys(options).length > 0 ? (options as PgTransactionConfig) : undefined),
  isRefused(error) {
    const code = driverError(error)?.code
    return code !== undefined && REFUSED.has(code)
  },
  locked: async (query, strength) => (await query.for(strength))[0],
  count: sql<number>`count(*)::int`,
  // Counted in the database, and not by the rows that come back.
  async changed(db, write) {
    const changed = db.$with('changed').as(write.returning({ one: sql<number>`1`.as('one') }) as never)
    const [row] = await db
      .with(changed)
      .select({ n: sql<number>`count(*)::int` })
      .from(changed as never)
    return (row as { n: number } | undefined)?.n ?? 0
  },
  hasText: (sqlType) => /^timestamp/i.test(sqlType),
  fits: () => true,
  nullIsLowest: false,
  orderTypes,
}

/**
 * Makes the application's `Database` provider and its `Repository` base class, with the
 * types of `relations` bound once:
 *
 * ```ts
 * export const { Database, Repository } = defineDatabase(relations, () =>
 *   drizzle(inject(Env).DATABASE_URL, { relations }),
 * )
 * ```
 *
 * `connect` runs when the app boots, in an injection context. On Cloudflare Workers a connection belongs
 * to the request that opened it, so there `connect` runs again for each request, Cron Trigger and batch of
 * messages that uses the database. Cloudflare closes the connection when that is over, and `close` is not
 * called. `db` and `root` may be kept in a field, as on Node: they find the connection of the request at
 * each use. A prepared statement may not, for it belongs to the connection that prepared it.
 * The object with the sockets, of `socketObject()`, stays: there `connect` runs once and its connections
 * serve every handler, as on Node. Let its driver close those that rest, as the pool of `pg` does by itself.
 *
 * **Turn the cache of Hyperdrive off for this database**: `wrangler hyperdrive create ... --caching-disabled`.
 * By default it answers a `select` for 60 seconds from its cache, and for 15 more while it asks anew, and a
 * write does not change that. So a row that was just written may be missing, an `update` with `{ version }`
 * is refused again and again for the old version that was read, and a session that was revoked or a role that
 * was taken away stays good for that time. For reads that may be old, add a second binding with the cache and
 * a second `defineDatabase()`.
 */
export function defineDatabase<R extends AnyRelations>(
  relations: R,
  connect: () => Db<R>,
  options: DatabaseOptions<R> = {},
): {
  Database: Class<DatabaseService<R>>
  /**
   * The base class for a service of one table: `class UserService extends Repository('users')`.
   * The name is the table's key in `defineRelations`. `key` names the primary key when it is
   * not the column `id`: one column, or an array for a key of several. `version` names an
   * integer column that every write through the repository adds one to, for
   * `update(id, patch, { version })`.
   */
  Repository: <
    K extends Key<R>,
    const KeyColumns extends ColumnOf<R, K> | readonly ColumnOf<R, K>[] = Extract<'id', ColumnOf<R, K>>,
    const Version extends NumberColumnOf<R, K> = never,
  >(
    name: K,
    options?: { key?: KeyColumns; version?: Version },
  ) => abstract new () => TableRepository<R, K, KeyColumns, Version>
} {
  return define(postgres, relations, connect, options)
}

/**
 * An error mapper for `createApp({ mapError })`. A unique, a foreign-key and an exclusion
 * violation become a `409` whose detail names no constraint and no SQL, and a cursor that
 * `paginate` cannot use becomes a `400`. A stale row (`update` with a `version`) and a
 * transaction that PostgreSQL refused for a concurrent one become a `409`, and a query that
 * a timeout stopped a `503`. A parameter that is not a value of its type (an id that is too large,
 * the character NUL) becomes a `400`, with a warning in the log, because the application can have made
 * it too. A check constraint is a `409` only when it is named. Give a constraint its own error by name:
 * `databaseErrors({ users_email_unique: 'That email is already registered' })`.
 */
export function databaseErrors(constraints: ConstraintErrors = {}): ErrorMapper {
  const postgresErrors = postgresDatabaseErrors(constraints)
  return (error, c) => {
    if (error instanceof InvalidCursorError) return new BadRequestException(error.message)
    if (error instanceof StaleRowError) {
      return new ConflictException('Someone else changed this since you read it. Read it again.')
    }
    return postgresErrors(error, c)
  }
}

type PgliteDriver = typeof import('drizzle-orm/pglite')
type PgliteMigrator = typeof import('drizzle-orm/pglite/migrator')

/**
 * Not written out, so that a bundler does not follow it: this driver imports PGlite, and each app with a
 * database, such as a Worker, could then be bundled only with PGlite installed.
 */
const PGLITE = ['drizzle-orm', 'pglite'].join('/')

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
 * The provider that puts PostgreSQL in memory (PGlite) in the place of the application's
 * database, in a test or to run the application without a server:
 * `createTestApp({ overrides: [await memoryDatabase(Database, { migrations })] })`.
 * Every app that is built with it gets a new, empty database, which is gone when the process
 * ends. It is the application's own class with another connection, so transactions and
 * repositories work as in production. Needs `@electric-sql/pglite`.
 */
export async function memoryDatabase<R extends AnyRelations>(
  Database: Class<DatabaseService<R>>,
  options: MemoryDatabaseOptions = {},
): Promise<ClassProvider<DatabaseService<R>>> {
  const info = defined.get(Database)
  if (!info)
    throw new Error('hino: memoryDatabase() takes the `Database` class that defineDatabase() returned.')
  const { drizzle } = await (import(/* @vite-ignore */ PGLITE) as Promise<PgliteDriver>).catch(
    (cause: unknown) => {
      throw new Error('hino: memoryDatabase() needs PGlite. Install it: pnpm add @electric-sql/pglite', {
        cause,
      })
    },
  )
  const { migrations, logger } = options
  const migrate = migrations
    ? ((await import(/* @vite-ignore */ `${PGLITE}/migrator`)) as PgliteMigrator).migrate
    : undefined

  class MemoryDatabase
    extends (Database as Class<DatabaseService<AnyRelations>>)
    implements OnApplicationBootstrap
  {
    async onApplicationBootstrap(): Promise<void> {
      if (!migrate || !migrations) return
      // On the same connection, without the logger.
      const { $client: client } = this.root as unknown as ReturnType<typeof drizzle>
      await migrate(drizzle({ client }), { migrationsFolder: migrations })
    }
  }
  connections.set(MemoryDatabase, () =>
    drizzle({ relations: info.relations, ...(logger !== undefined && { logger }) }),
  )
  return { provide: Database, useClass: MemoryDatabase as never }
}

/** @deprecated Its name is `memoryDatabase` now, because it is not for tests alone. */
export const testDatabase = memoryDatabase

/** @deprecated Its name is `MemoryDatabaseOptions` now. */
export type TestDatabaseOptions = MemoryDatabaseOptions
