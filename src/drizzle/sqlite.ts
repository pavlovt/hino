// The repository layer of `hinojs/drizzle` on SQLite: with `nodeSqlite()` of `hinojs/drizzle/node-sqlite`,
// or with Drizzle's driver for libSQL. This module imports neither, so it also loads on Cloudflare Workers.
// Experimental until Drizzle 1.0 is final.
import { type AnyRelations, is, sql } from 'drizzle-orm'
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { SQLiteAsyncDatabase } from 'drizzle-orm/sqlite-core/async/db'
import {
  BadRequestException,
  ConflictException,
  type ErrorMapper,
  type HttpException,
  ServiceUnavailableException,
} from '../http/exceptions.js'
import type { Class } from '../metadata.js'
import {
  type Dialect,
  define,
  InvalidCursorError,
  isInt64,
  isInt64Text,
  type OrderType,
  StaleRowError,
  textFits,
} from './core.js'
import { Gate, gates, hasWaited } from './gate.js'
import { failedConstraint, isBusy, isExpired } from './sqlite-codes.js'
import type { ColumnOf, DatabaseServiceOf, Key, NumberColumnOf, RepositoryOf } from './types.js'

export { InvalidCursorError, type QueryLoggerOptions, queryLogger, StaleRowError } from './core.js'
export { DatabaseBusyError } from './gate.js'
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
 * A Drizzle database on SQLite whose queries are promises: `nodeSqlite()`, `drizzle-orm/libsql`, and a
 * transaction of either. Drizzle's synchronous drivers do not fit, for their `transaction()` cannot hold an
 * `async` function.
 */
export type Db<R extends AnyRelations> = SQLiteAsyncDatabase<'async', unknown, R>

export interface TransactionOptions {
  /**
   * How many times to run the transaction again when SQLite refuses it because of another one that ran at the
   * same time. Default 0. The function then runs more than once, so what it does outside the database belongs
   * in `afterCommit`. It is rarely needed: a transaction has the database to itself from its first statement,
   * and one that cannot begin waits by itself. A `DatabaseBusyError` is not run again, for it has waited.
   */
  retry?: number
}

export interface ReadOptions {
  /**
   * Nobody else changes the row until the transaction ends. In SQLite that is so for every row of a
   * transaction, so this is a plain read. It throws outside a transaction, as on PostgreSQL.
   */
  lock?: 'update' | 'share'
}

/** The base class that `Repository('users')` returns: reads and writes of one table. */
export interface TableRepository<R extends AnyRelations, K extends Key<R>, KeyColumns, Version = never>
  extends RepositoryOf<Db<R>, R, K, KeyColumns, Version, TransactionOptions, ReadOptions> {}

/** The provider that `defineDatabase` returns as `Database`. */
export interface DatabaseService<R extends AnyRelations>
  extends DatabaseServiceOf<Db<R>, TransactionOptions> {
  /**
   * The connection. Inside `transaction()` it throws: SQLite has one connection, and `root` would wait for the
   * transaction that it is called in. Use `db`.
   */
  readonly root: Db<R>
}

export interface DatabaseOptions<R extends AnyRelations> {
  /** Closes the connection at shutdown. Default: the client's `close()`. */
  close?: (db: Db<R>) => unknown
  /**
   * How long a query waits while a transaction of this process, or another process, has the database, in
   * milliseconds. After that it is refused with a `DatabaseBusyError`, a 503, and nothing was done. A
   * transaction that has the database for half as long is named in the log. Default 10000. It says nothing
   * about libSQL over HTTP, where the server decides.
   */
  wait?: number
}

/** What Hino uses of `@libsql/client`. */
interface LibsqlClient {
  protocol: string
  execute(statement: string): Promise<{ rows: ArrayLike<ArrayLike<unknown>> }>
  transaction(...args: unknown[]): Promise<unknown>
  reconnect(): unknown
  close(): void
}

/** One statement, or several in one transaction: when the driver is busy, nothing of it is stored. */
const whole = ['execute', 'batch', 'migrate'] as const
/** A script stores each statement by itself. Of `sync` it is not known what one that stopped halfway leaves. */
const inSteps = ['executeMultiple', 'sync'] as const

/** The queue in front of a libSQL client that opens a file or a memory database in this process. */
function gateOf(client: LibsqlClient): Gate {
  const known = gates.get(client)
  if (known) return known
  const methods = client as unknown as Record<string, (...args: unknown[]) => unknown>
  const missing = [...whole, ...inSteps, 'transaction', 'reconnect', 'close'].filter(
    (name) => typeof methods[name] !== 'function',
  )
  if (missing.length > 0) {
    throw new Error(
      `hino: this libSQL client has no ${missing.join('(), ')}(). For a file it needs @libsql/client 0.18 or later.`,
    )
  }
  const execute = client.execute.bind(client)
  let isFile = false
  const gate = new Gate({
    probe: () => execute('select 1'),
    async first() {
      // The third column is the path. It is empty for a database in memory.
      const { rows: main } = await execute('pragma database_list')
      isFile = Boolean(main[0]?.[2])
      if (!isFile) return
      const { rows } = await execute('pragma journal_mode = wal')
      const mode = String(rows[0]?.[0])
      if (mode !== 'wal') {
        throw new Error(
          `hino: the file of the database could not be set to WAL, it is "${mode}". Is it on a network, or may ` +
            'it only be read?',
        )
      }
    },
    // The statement that was refused stays open in the driver until it is collected as garbage, and its
    // connection refuses every write until then. A database in memory would be lost with its connection.
    refused: () => (isFile ? client.reconnect() : undefined),
  })
  for (const name of whole) {
    const own = methods[name]!.bind(client)
    methods[name] = (...args) => gate.run(() => own(...args))
  }
  for (const name of inSteps) {
    const own = methods[name]!.bind(client)
    methods[name] = (...args) => gate.once(name, () => own(...args))
  }
  const transaction = client.transaction.bind(client)
  client.transaction = async (...args) => {
    if (gate.inside) return transaction(...args)
    throw new Error(
      'hino: transaction() of the libSQL client would be beside all other queries. Use transaction() of the ' +
        '`Database`, or of its `root`.',
    )
  }
  const close = client.close.bind(client)
  client.close = () => {
    gate.close()
    close()
  }
  gates.set(client, gate)
  return gate
}

/** Drizzle's databases whose transactions go through the queue already. */
const queued = new WeakSet<object>()

const orderType = (type: string, fits: OrderType['fits'], read: OrderType['read']): OrderType => ({
  as: (expression) => sql`cast(${expression} as ${sql.raw(type)})`,
  read,
  bound: (value) => sql`cast(${value} as ${sql.raw(type)})`,
  fits,
})

const sqlite: Dialect = {
  name: 'SQLite',
  tableConfig(table) {
    if (is(table, SQLiteTable)) return getTableConfig(table) as never
    throw new Error(
      "hino: hinojs/drizzle/sqlite is for tables of `sqliteTable()`. PostgreSQL's are for hinojs/drizzle.",
    )
  },
  connected(root, log, options) {
    const { wait } = options as DatabaseOptions<AnyRelations>
    const db = root as unknown as {
      resultKind?: string
      transaction: (...args: any[]) => Promise<unknown>
      $client?: Partial<LibsqlClient> & { prepare?: unknown; batch?: unknown }
    }
    if (!is(root, SQLiteAsyncDatabase)) {
      throw new Error(
        'hino: hinojs/drizzle/sqlite was given a database that is not one of Drizzle for SQLite.',
      )
    }
    if (db.resultKind !== 'async') {
      throw new Error(
        "hino: this is one of Drizzle's synchronous SQLite drivers. Its transaction() commits before an async " +
          'function has done anything. Use nodeSqlite() of hinojs/drizzle/node-sqlite, on Node and on Bun.',
      )
    }
    const client = db.$client
    if (typeof client?.execute !== 'function' || typeof client.protocol !== 'string') {
      const ofNode = client && gates.get(client)
      if (ofNode) {
        ofNode.use(log, wait)
        return
      }
      const isD1 = typeof client?.prepare === 'function' && typeof client.batch === 'function'
      throw new Error(
        isD1
          ? 'hino: D1 has no transactions that stay open, only batch(), so transaction(), afterCommit() and the ' +
              'outbox could not keep what they promise. Use Drizzle itself with D1, or libSQL over HTTP.'
          : 'hino: hinojs/drizzle/sqlite works with nodeSqlite() of hinojs/drizzle/node-sqlite and with ' +
              'drizzle-orm/libsql. This is another driver.',
      )
    }
    // A server keeps the transactions of its clients apart.
    if (client.protocol !== 'file') return
    const gate = gateOf(client as LibsqlClient)
    gate.use(log, wait)
    if (queued.has(db)) return
    queued.add(db)
    const own = db.transaction.bind(db)
    db.transaction = (fn: (tx: unknown) => Promise<unknown>) =>
      gate.transaction((begun) =>
        own(
          (tx: unknown) => {
            begun()
            return fn(tx)
          },
          { behavior: 'immediate' },
        ),
      )
  },
  health(root) {
    const client = (root as unknown as { $client: object }).$client
    const gate = gates.get(client)
    return gate ? gate.health() : Promise.resolve((root as unknown as Db<AnyRelations>).run(sql`select 1`))
  },
  // A transaction that begins with a read, and writes after someone else has, would be refused at that write.
  transaction: () => ({ behavior: 'immediate' }) as never,
  isRefused: (error) => isBusy(error) && !hasWaited(error),
  locked: async (query) => (await query)[0],
  count: sql`count(*)`.mapWith(Number),
  async changed(_db, write) {
    const done = (await (write as unknown as { run(): Promise<unknown> }).run()) as {
      changes?: number
      rowsAffected?: number
    }
    return done.changes ?? done.rowsAffected ?? 0
  },
  hasText: () => false,
  fits: (value) =>
    typeof value === 'bigint' ? isInt64(value) : typeof value !== 'number' || Number.isFinite(value),
  nullIsLowest: true,
  orderTypes: {
    text: orderType('text', textFits.text, (converted) => converted),
    // As text, for a driver refuses a number that JavaScript cannot hold.
    integer: orderType('integer', isInt64Text, (converted) => sql`cast(${converted} as text)`),
    // As the number itself: SQLite's text of it has fewer digits.
    real: orderType('real', Number.isFinite, (converted) => converted),
  },
}

/**
 * Makes the application's `Database` provider and its `Repository` base class for SQLite, with the types of
 * `relations` bound once:
 *
 * ```ts
 * export const { Database, Repository } = defineDatabase(relations, () =>
 *   nodeSqlite({ path: inject(Env).DATABASE_FILE, relations }),
 * )
 * ```
 *
 * `connect` runs when the app boots, in an injection context. On Cloudflare Workers it runs again for each
 * request that uses the database, as with `hinojs/drizzle`, and there it is `drizzle-orm/libsql` over HTTP.
 *
 * **A transaction has a file or a memory database to itself.** Every query outside of it waits until it has
 * ended, reads too, for at most `wait`: then it is a `DatabaseBusyError`. So keep what is slow and is not
 * the database, such as a call to another server, outside of `transaction()`. Over HTTP the server decides:
 * reads go on, and it ends a transaction that others wait for after five seconds.
 */
export function defineDatabase<R extends AnyRelations>(
  relations: R,
  connect: () => Db<R>,
  options: DatabaseOptions<R> = {},
): {
  Database: Class<DatabaseService<R>>
  /** As that of `hinojs/drizzle`: `class UserService extends Repository('users')`, with `key` and `version`. */
  Repository: <
    K extends Key<R>,
    const KeyColumns extends ColumnOf<R, K> | readonly ColumnOf<R, K>[] = Extract<'id', ColumnOf<R, K>>,
    const Version extends NumberColumnOf<R, K> = never,
  >(
    name: K,
    options?: { key?: KeyColumns; version?: Version },
  ) => abstract new () => TableRepository<R, K, KeyColumns, Version>
} {
  for (const { table } of Object.values(relations)) if (is(table, SQLiteTable)) tables.add(table)
  return define(sqlite, relations, connect as never, options as never) as never
}

/**
 * The tables of every `defineDatabase()`. SQLite says which columns a constraint is on, and `databaseErrors()`
 * takes the name from the table.
 */
const tables = new Set<SQLiteTable>()

/** The names that Drizzle gives to what SQLite says failed. Several when two constraints are on the same. */
function namesOf(failed: string): string[] {
  const index = /^index '(.*)'$/.exec(failed)
  if (index) return [index[1]!]
  const names: string[] = []
  for (const table of tables) {
    const { name, columns, primaryKeys, uniqueConstraints, indexes } = getTableConfig(table)
    const on = (list: readonly unknown[]) =>
      list.map((column) => `${name}.${(column as { name?: string }).name}`).join(', ') === failed
    for (const column of columns) {
      if (!on([column])) continue
      if (column.isUnique) names.push(column.uniqueName ?? `${name}_${column.name}_unique`)
      if (column.primary) names.push(`${name}_pk`, `${name}_${column.name}_pk`)
    }
    for (const key of primaryKeys) {
      if (!on(key.columns)) continue
      // Without a name of its own the migration of Drizzle Kit calls it `<table>_pk`, `getName()` does not.
      names.push(...(key.isNameExplicit ? [] : [`${name}_pk`]), key.getName())
    }
    for (const constraint of uniqueConstraints) if (on(constraint.columns)) names.push(constraint.name)
    for (const { config } of indexes) if (config.unique && on(config.columns)) names.push(config.name)
  }
  return names
}

/** Drizzle's names of foreign keys end so. */
type ForeignKeyName = `${string}_fk` | `${string}_fkey`

/**
 * The error for one constraint, by its name: the detail of a `409`, or a function that returns the error. A
 * foreign key has no entry here, for SQLite does not say which one failed.
 */
export type ConstraintErrors<Name extends string = string> = Record<
  Name,
  string | ((error: unknown) => HttpException | Response)
> &
  Partial<Record<Extract<Name, ForeignKeyName>, never>>

/**
 * An error mapper for `createApp({ mapError })`. A unique and a foreign-key violation become a `409` whose
 * detail names no constraint and no SQL, and a cursor that `paginate` cannot use becomes a `400`. A stale row
 * (`update` with a `version`) becomes a `409`, and a database that was not free in time a `503`. A check
 * constraint is a `409` only when it is named. Give a constraint its own error by the name that Drizzle gives
 * it: `databaseErrors({ users_email_unique: 'That email is already registered' })`. SQLite says which columns
 * failed, and the name is read from the table, so the table has to be in the relations of a
 * `defineDatabase()`. A foreign key cannot be named: SQLite says nothing about which one it was. The types
 * refuse a key that ends in `_fk` or `_fkey` only when they know the keys, as in an object that is written in
 * the call. In a map typed `Record<string, string>` such an entry is dropped without a word, and the answer
 * is the plain 409.
 */
export function databaseErrors<Name extends string = never>(
  constraints: ConstraintErrors<Name> = {} as ConstraintErrors<Name>,
): ErrorMapper {
  const given = constraints as ConstraintErrors
  return (error) => {
    if (error instanceof InvalidCursorError) return new BadRequestException(error.message)
    if (error instanceof StaleRowError) {
      return new ConflictException('Someone else changed this since you read it. Read it again.')
    }
    if (isBusy(error) || isExpired(error)) {
      return new ServiceUnavailableException('The database is busy. Try again.')
    }
    const broken = failedConstraint(error)
    if (!broken) return undefined
    const { kind, failed } = broken
    const names = failed === undefined ? [] : kind === 'check' ? [failed] : namesOf(failed)
    // Its own entries: a constraint may be named `constructor`.
    const named = names.find((name) => Object.hasOwn(given, name))
    const own = named === undefined ? undefined : given[named]
    if (typeof own === 'function') return own(error)
    if (typeof own === 'string') return new ConflictException(own)
    // A check that nobody named here is one that the application should have made itself.
    if (kind === 'check') return undefined
    return new ConflictException(
      kind === 'unique'
        ? 'A row with these values already exists'
        : 'The row refers to a row that does not exist, or other rows still refer to it',
    )
  }
}
