// A repository layer for Drizzle on PostgreSQL: the database as one provider, a base class for
// the services that read and write one table, and transactions without a `tx` argument.
// Experimental until Drizzle 1.0 is final.
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type AnyRelations,
  and,
  type BuildQueryResult,
  eq,
  getTableName,
  type InferInsertModel,
  type InferSelectModel,
  type SQL,
  type SQLWrapper,
  sql,
} from 'drizzle-orm'
import {
  getTableConfig,
  type PgQueryResultHKT,
  type PgTable,
  type PgTransactionConfig,
} from 'drizzle-orm/pg-core'
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import type { HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown } from '../app.js'
import type { ClassProvider } from '../di/container.js'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import {
  BadRequestException,
  ConflictException,
  type ErrorMapper,
  type HttpException,
  NotFoundException,
} from '../http/exceptions.js'
import { Logger } from '../logger.js'
import type { Class } from '../metadata.js'

/**
 * A Drizzle database on PostgreSQL, whatever the driver: `drizzle-orm/node-postgres`,
 * `drizzle-orm/pglite`, and a transaction of either.
 */
export type Db<R extends AnyRelations> = PgAsyncDatabase<PgQueryResultHKT, R>

type Key<R extends AnyRelations> = keyof R & string
// `R[K]['table'] & PgTable` would lose the columns; `Extract` keeps them.
type TableOf<R extends AnyRelations, K extends Key<R>> = Extract<R[K]['table'], PgTable>
type Row<R extends AnyRelations, K extends Key<R>> = InferSelectModel<TableOf<R, K>>
type NewRow<R extends AnyRelations, K extends Key<R>> = InferInsertModel<TableOf<R, K>>
type ColumnOf<R extends AnyRelations, K extends Key<R>> = keyof Row<R, K> & string
type Query<R extends AnyRelations, K extends Key<R>> = Db<R>['query'][K]
type FirstConfig<R extends AnyRelations, K extends Key<R>> = NonNullable<
  Parameters<Query<R, K>['findFirst']>[0]
>
type Where<R extends AnyRelations, K extends Key<R>> = FirstConfig<R, K>['where']

/** The value that names one row: the key column's type, or an object for a key of several columns. */
type IdOf<RowType, KeyColumns> = KeyColumns extends readonly (infer Column)[]
  ? { [P in Column & keyof RowType]: RowType[P] }
  : KeyColumns extends keyof RowType
    ? RowType[KeyColumns]
    : never

export interface PageOptions<R extends AnyRelations, K extends Key<R>> {
  where?: Where<R, K>
  /**
   * The column to order by, which must be `NOT NULL`: `paginate` throws for one that can be
   * `NULL`. The primary key breaks ties. Default: the primary key alone.
   */
  orderBy?: ColumnOf<R, K>
  /** Default `asc`. */
  direction?: 'asc' | 'desc'
  limit: number
  /** `nextCursor` of the page before. Without it, the first page. */
  cursor?: string | undefined
  /** Also count every row that matches `where`. A second query. */
  total?: boolean
}

export interface Page<T> {
  items: T[]
  /** Pass it as `cursor` for the next page. `null` on the last page. */
  nextCursor: string | null
  /** Only with `total: true`. */
  total?: number
}

/** The base class that `Repository('users')` returns: reads and writes of one table. */
export interface TableRepository<R extends AnyRelations, K extends Key<R>, KeyColumns> {
  /** The transaction this code runs in, or the connection. For every query without a method here. */
  readonly db: Db<R>
  readonly table: TableOf<R, K>
  /** `db.query.<table>`, aware of the transaction. */
  readonly query: Query<R, K>
  /** Drizzle's own `findMany`: `where`, `with`, `columns`, `orderBy`, `limit`. */
  findMany: Query<R, K>['findMany']
  /** Drizzle's own `findFirst`. */
  findFirst: Query<R, K>['findFirst']
  /** `findFirst`, and a `NotFoundException` when there is no row. */
  findOrThrow<C extends FirstConfig<R, K>>(
    config?: FirstConfig<R, K> extends C ? C : FirstConfig<R, K>,
  ): Promise<BuildQueryResult<R, R[K], C>>
  findById(id: IdOf<Row<R, K>, KeyColumns>): Promise<Row<R, K> | undefined>
  /** `findById`, and a `NotFoundException` when there is no row: a 404 with no code in the handler. */
  getById(id: IdOf<Row<R, K>, KeyColumns>): Promise<Row<R, K>>
  /** Counts in the database. The filter is the one `findMany` takes. */
  count(where?: Where<R, K>): Promise<number>
  exists(where?: Where<R, K>): Promise<boolean>
  /** Inserts one row and returns it. */
  insert(values: NewRow<R, K>): Promise<Row<R, K>>
  insertMany(values: NewRow<R, K>[]): Promise<Row<R, K>[]>
  /** Changes one row and returns it; `undefined` when there is no such row. */
  update(id: IdOf<Row<R, K>, KeyColumns>, patch: Partial<NewRow<R, K>>): Promise<Row<R, K> | undefined>
  /**
   * Inserts the row, or changes the one that is in its way. `target` is the unique column or
   * columns that decide that (default: the primary key), `set` what to change (default: `values`).
   */
  upsert(
    values: NewRow<R, K>,
    options?: { target?: ColumnOf<R, K> | ColumnOf<R, K>[]; set?: Partial<NewRow<R, K>> },
  ): Promise<Row<R, K>>
  /** Deletes one row and returns it; `undefined` when there is no such row. */
  delete(id: IdOf<Row<R, K>, KeyColumns>): Promise<Row<R, K> | undefined>
  /** One page by key, not by offset: stable while rows are added, and as fast on page 500 as on page 1. */
  paginate(options: PageOptions<R, K>): Promise<Page<Row<R, K>>>
  /** See {@link DatabaseService.transaction}. */
  transaction<T>(fn: () => Promise<T>, config?: PgTransactionConfig): Promise<T>
  /** See {@link DatabaseService.afterCommit}. */
  afterCommit(fn: () => unknown): void
}

/** The provider that `defineDatabase` returns as `Database`. */
export interface DatabaseService<R extends AnyRelations> extends HealthIndicator, OnApplicationShutdown {
  /** The transaction this code runs in, or the connection. */
  readonly db: Db<R>
  /** The connection itself, also inside a transaction. */
  readonly root: Db<R>
  /**
   * Runs `fn` in a transaction. While it runs, `db` is the transaction in every repository and
   * in this class, so the services `fn` calls take part without a `tx` argument. Inside another
   * `transaction()` it is a savepoint. Await everything you start in `fn`: work that is still
   * running when `fn` returns runs after the commit, outside the transaction.
   */
  transaction<T>(fn: (tx: Db<R>) => Promise<T>, config?: PgTransactionConfig): Promise<T>
  /**
   * Runs `fn` once the outermost transaction has committed, and never after a rollback.
   * Outside a transaction it runs at once. For what must not happen for rolled-back data:
   * emitting an event, adding a job, sending mail. A callback that throws is logged.
   */
  afterCommit(fn: () => unknown): void
}

export interface DatabaseOptions<R extends AnyRelations> {
  /** Closes the connection at shutdown. Default: the client's `end()` or `close()`. */
  close?: (db: Db<R>) => unknown
}

interface TransactionScope<R extends AnyRelations> {
  tx: Db<R>
  /** Callbacks for after the commit of the outermost transaction. */
  hooks: Array<() => unknown>
}

/** What `testDatabase` needs to know about a class that `defineDatabase` made. */
const defined = new WeakMap<object, { relations: AnyRelations }>()
/** A connection for a subclass, in the place of the application's `connect`. */
const connections = new WeakMap<object, () => unknown>()

function encodeCursor(values: unknown[]): string {
  const plain = values.map((value) =>
    value instanceof Date
      ? { $date: value.toISOString() }
      : typeof value === 'bigint'
        ? { $bigint: value.toString() }
        : value,
  )
  return Buffer.from(JSON.stringify(plain)).toString('base64url')
}

function decodeCursor(cursor: string, length: number): unknown[] {
  try {
    const values: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString())
    if (!Array.isArray(values) || values.length !== length) throw new Error('shape')
    return values.map((value: unknown) => {
      if (typeof value !== 'object' || value === null) return value
      if ('$date' in value) return new Date(String(value.$date))
      if ('$bigint' in value) return BigInt(String(value.$bigint))
      throw new Error('shape')
    })
  } catch {
    throw new InvalidCursorError()
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Whether a cursor's value can be one of the column. A cursor is not signed, so one made by
 * hand, or for another `orderBy`, has the right shape: what tells is the type of its values.
 * Without this check the database would refuse the value, which is a 500 for a bad request.
 */
function fitsColumn(column: { dataType: string }, value: unknown): boolean {
  const [kind, detail] = column.dataType.split(' ')
  if (kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false
    if (detail === 'int32') return Number.isInteger(value) && Math.abs(value) <= 2 ** 31 - 1
    return detail === 'int53' ? Number.isSafeInteger(value) : true
  }
  if (kind === 'bigint') return typeof value === 'bigint'
  if (kind === 'boolean') return typeof value === 'boolean'
  if (kind === 'object') return detail !== 'date' || (value instanceof Date && !Number.isNaN(value.getTime()))
  if (kind !== 'string') return true
  if (typeof value !== 'string') return false
  if (detail === 'uuid') return UUID.test(value)
  if (detail === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value)
  if (detail === 'numeric') return /^-?\d+(?:\.\d+)?$/.test(value)
  // A string that the driver cannot send: PostgreSQL has no NUL in text.
  return !value.includes('\0')
}

/** The name of the extra column in which `paginate` reads a timestamp as the database writes it. */
const EXACT = '__cursor'
/** PostgreSQL's text for a timestamp, and the ISO form of a `Date`. */
const TIMESTAMP_TEXT =
  /^(?:-?infinity|\d{4,6}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d(?::?\d\d){0,2})?(?: BC)?)$/

/**
 * Thrown by `paginate` for a cursor that cannot be read, or whose values are not of the
 * columns' types. `databaseErrors()` turns it into a 400.
 */
export class InvalidCursorError extends Error {
  override name = 'InvalidCursorError'

  constructor() {
    super('The cursor is not valid')
  }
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
 * `connect` runs when the app boots, in an injection context.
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
   * not the column `id`: one column, or an array for a key of several.
   */
  Repository: <
    K extends Key<R>,
    const KeyColumns extends ColumnOf<R, K> | readonly ColumnOf<R, K>[] = Extract<'id', ColumnOf<R, K>>,
  >(
    name: K,
    options?: { key?: KeyColumns },
  ) => abstract new () => TableRepository<R, K, KeyColumns>
} {
  const storage = new AsyncLocalStorage<TransactionScope<R>>()

  @Injectable()
  class Database implements DatabaseService<R> {
    readonly root: Db<R>
    readonly #logger = inject(Logger)

    constructor() {
      // A subclass made by `testDatabase` brings its own connection.
      this.root = (connections.get(new.target)?.() ?? connect()) as Db<R>
    }

    get db(): Db<R> {
      return storage.getStore()?.tx ?? this.root
    }

    async checkHealth(): Promise<void> {
      await this.root.execute(sql`select 1`)
    }

    async onApplicationShutdown(): Promise<void> {
      if (options.close) {
        await options.close(this.root)
        return
      }
      const client = (this.root as { $client?: { end?: () => unknown; close?: () => unknown } }).$client
      if (typeof client?.end === 'function') await client.end()
      else if (typeof client?.close === 'function') await client.close()
    }

    async transaction<T>(fn: (tx: Db<R>) => Promise<T>, config?: PgTransactionConfig): Promise<T> {
      const outer = storage.getStore()
      const hooks: Array<() => unknown> = []
      const run = (tx: Db<R>) => storage.run({ tx, hooks }, () => fn(tx))
      if (outer) {
        // A savepoint. Its callbacks wait for the outermost commit, and are dropped if it rolls back.
        const result = await outer.tx.transaction(run, config)
        outer.hooks.push(...hooks)
        return result
      }
      const result = await this.root.transaction(run, config)
      for (const hook of hooks) await this.#afterCommit(hook)
      return result
    }

    afterCommit(fn: () => unknown): void {
      const scope = storage.getStore()
      if (scope) scope.hooks.push(fn)
      else void this.#afterCommit(fn)
    }

    // The data is committed: a callback that fails must not look like a failed transaction.
    async #afterCommit(fn: () => unknown): Promise<void> {
      try {
        await fn()
      } catch (error) {
        this.#logger.error('afterCommit callback failed', { error })
      }
    }
  }
  defined.set(Database, { relations })

  function Repository(name: string, repositoryOptions: { key?: unknown } = {}) {
    const entry = (relations as Record<string, { table: PgTable } | undefined>)[name]
    if (!entry) {
      throw new Error(
        `hino: Repository('${name}'): there is no "${name}" in the relations given to defineDatabase. ` +
          `Known: ${Object.keys(relations).join(', ')}.`,
      )
    }
    const table = entry.table
    const tableName = getTableName(table)
    const config = getTableConfig(table)
    type Column = (typeof config.columns)[number]
    const columns = table as unknown as Record<string, Column>
    // The real primary key, as the property names of the table. Columns are matched by their
    // name in the database: the objects in a `primaryKey({ columns })` are not the table's own.
    const propertyOf = new Map(
      Object.entries(columns)
        .filter(([, column]) => typeof column?.name === 'string')
        .map(([property, column]) => [column.name, property]),
    )
    const property = (column: { name: string }) => propertyOf.get(column.name) ?? column.name
    const actual =
      config.primaryKeys[0]?.columns.map(property) ??
      config.columns.filter((column) => column.primary).map(property)
    const declared = repositoryOptions.key
    const keys: string[] =
      declared === undefined ? ['id'] : Array.isArray(declared) ? declared : [declared as string]
    const same = keys.length === actual.length && keys.every((key) => actual.includes(key))
    // A table without a primary key is fine as long as none was declared for it: it has no
    // methods by id, and the others work.
    const hasKey = actual.length > 0
    if (hasKey ? !same : declared !== undefined) {
      const shown = (list: string[]) =>
        list.length === 1 ? `'${list[0]}'` : `[${list.map((key) => `'${key}'`).join(', ')}]`
      throw new Error(
        hasKey
          ? `hino: Repository('${name}'): the primary key of ${tableName} is ${shown(actual)}, not ` +
              `${shown(keys)}. Write Repository('${name}', { key: ${shown(actual)} }).`
          : `hino: Repository('${name}'): ${tableName} has no primary key, so \`key\` cannot be given.`,
      )
    }
    const composite = keys.length > 1

    const part = (id: unknown, key: string) => (composite ? (id as Record<string, unknown>)[key] : id)
    const byId = (id: unknown): SQL => {
      if (!hasKey) throw new Error(`hino: ${tableName} has no primary key, so it has no methods by id.`)
      const parts = keys.map((key) => eq(columns[key]!, part(id, key)))
      return parts.length === 1 ? parts[0]! : and(...parts)!
    }
    const idFilter = (id: unknown): Record<string, unknown> =>
      Object.fromEntries(keys.map((key) => [key, part(id, key)]))
    const missing = (what: string) => new NotFoundException(`No row in ${tableName} ${what}`)
    // Drizzle throws on `where: undefined`, so the property is left out.
    const filtered = (where: unknown) => (where === undefined ? {} : { where })
    const one = sql<number>`1`

    type AnyQuery = {
      findMany(config?: object): Promise<any[]> & SQLWrapper
      findFirst(config?: object): Promise<any>
    }

    abstract class TableRepositoryBase {
      readonly #database = inject(Database)
      readonly table = table

      get db(): Db<R> {
        return this.#database.db
      }

      get query(): AnyQuery {
        return (this.db.query as unknown as Record<string, AnyQuery>)[name]!
      }

      findMany(config?: object) {
        return this.query.findMany(config)
      }

      findFirst(config?: object) {
        return this.query.findFirst(config)
      }

      async findOrThrow(config?: object) {
        const row: unknown = await this.query.findFirst(config)
        if (row === undefined) throw missing('matches')
        return row
      }

      findById(id: unknown) {
        byId(id) // the same error for a table without a key
        return this.query.findFirst({ where: idFilter(id) })
      }

      async getById(id: unknown) {
        const row: unknown = await this.findById(id)
        if (row === undefined) {
          throw missing(`with ${composite ? JSON.stringify(id) : `${keys[0]} ${String(id)}`}`)
        }
        return row
      }

      async count(where?: object) {
        if (where === undefined) return this.db.$count(table)
        // The filter is Drizzle's own, so the rows are counted the way findMany finds them,
        // and in the database: the query is the subquery of a `count(*)`.
        const matching = this.query.findMany({ where, columns: {}, extras: { one } })
        const [row] = await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(sql`(${matching.getSQL()}) as matching`)
        return row?.n ?? 0
      }

      async exists(where?: object) {
        const row: unknown = await this.query.findFirst({ ...filtered(where), columns: {}, extras: { one } })
        return row !== undefined
      }

      async insert(values: object) {
        const [row] = await this.db
          .insert(table)
          .values(values as never)
          .returning()
        return row
      }

      async insertMany(values: object[]) {
        if (values.length === 0) return []
        return this.db
          .insert(table)
          .values(values as never)
          .returning()
      }

      async update(id: unknown, patch: object) {
        const [row] = await this.db
          .update(table)
          .set(patch as never)
          .where(byId(id))
          .returning()
        return row
      }

      async upsert(values: object, upsertOptions: { target?: string | string[]; set?: object } = {}) {
        const target = upsertOptions.target ?? keys
        const [row] = await this.db
          .insert(table)
          .values(values as never)
          .onConflictDoUpdate({
            target: (Array.isArray(target) ? target : [target]).map((key) => columns[key]!) as never,
            set: (upsertOptions.set ?? values) as never,
          })
          .returning()
        return row
      }

      async delete(id: unknown) {
        const rows = (await this.db.delete(table).where(byId(id)).returning()) as unknown[]
        return rows[0]
      }

      async paginate(page: PageOptions<R, Key<R>>): Promise<Page<unknown>> {
        if (!hasKey) throw new Error(`hino: ${tableName} has no primary key, so it cannot be paged by key.`)
        if (composite) {
          throw new Error(
            `hino: paginate() needs a primary key of one column; ${tableName} has ${keys.length}.`,
          )
        }
        const key = keys[0]!
        const order = (page.orderBy as string | undefined) ?? key
        const column = columns[order]
        if (!column) throw new Error(`hino: paginate(): ${tableName} has no column ${order}.`)
        // "After the last row" is a comparison, and no comparison is true for NULL: the rows
        // without a value would be on no page.
        if (order !== key && !column.notNull) {
          throw new Error(
            `hino: paginate(): ${tableName}.${order} can be NULL, and a page by key cannot be ordered by ` +
              'such a column: its rows without a value would be left out. Order by a column that is NOT NULL.',
          )
        }
        const direction = page.direction ?? 'asc'
        const after = direction === 'asc' ? 'gt' : 'lt'
        // PostgreSQL keeps microseconds and a `Date` milliseconds. A cursor made from the
        // `Date` would stand before its own row, which would then be on the next page again.
        // So the cursor of a timestamp is the database's own text for it.
        const sqlType = column.getSQLType()
        const exact = /^timestamp/i.test(sqlType)
        const signs = { gt: '>', lt: '<', eq: '=' } as const
        const orderIs = (operator: keyof typeof signs, value: unknown) =>
          exact
            ? {
                RAW: (aliased: Record<string, Column>) =>
                  sql`${aliased[order]} ${sql.raw(signs[operator])} ${value}::${sql.raw(sqlType)}`,
              }
            : { [order]: operator === 'eq' ? value : { [operator]: value } }
        const filters: unknown[] = page.where === undefined ? [] : [page.where]
        if (page.cursor !== undefined) {
          const values = decodeCursor(page.cursor, order === key ? 1 : 2)
          let value = values[0]
          if (exact) {
            // A cursor from before 0.21.1 holds the date.
            if (value instanceof Date && !Number.isNaN(value.getTime())) value = value.toISOString()
            if (typeof value !== 'string' || !TIMESTAMP_TEXT.test(value)) throw new InvalidCursorError()
          } else if (!fitsColumn(column, value)) {
            throw new InvalidCursorError()
          }
          if (order !== key && !fitsColumn(columns[key]!, values[1])) throw new InvalidCursorError()
          // Rows after the last one: a later order value, or the same one and a later key.
          filters.push(
            order === key
              ? orderIs(after, value)
              : {
                  OR: [
                    orderIs(after, value),
                    { AND: [orderIs('eq', value), { [key]: { [after]: values[1] } }] },
                  ],
                },
          )
        }
        const rows = await this.query.findMany({
          ...filtered(filters.length > 1 ? { AND: filters } : filters[0]),
          ...(exact
            ? {
                extras: {
                  [EXACT]: (aliased: Record<string, Column>) => sql<string>`${aliased[order]}::text`,
                },
              }
            : {}),
          orderBy: order === key ? { [key]: direction } : { [order]: direction, [key]: direction },
          limit: page.limit + 1,
        })
        const more = rows.length > page.limit
        const items = more ? rows.slice(0, page.limit) : rows
        const last = items.at(-1) as Record<string, unknown> | undefined
        const orderValue = last?.[exact ? EXACT : order]
        // The extra column is for the cursor, not for the caller.
        if (exact) for (const item of items) delete (item as Record<string, unknown>)[EXACT]
        const result: Page<unknown> = {
          items,
          nextCursor:
            more && last ? encodeCursor(order === key ? [orderValue] : [orderValue, last[key]]) : null,
        }
        if (page.total) result.total = await this.count(page.where as object | undefined)
        return result
      }

      transaction<T>(fn: () => Promise<T>, transactionConfig?: PgTransactionConfig): Promise<T> {
        return this.#database.transaction(fn, transactionConfig)
      }

      afterCommit(fn: () => unknown): void {
        this.#database.afterCommit(fn)
      }
    }
    return TableRepositoryBase
  }

  return { Database, Repository: Repository as never }
}

/** Finds the driver's error under Drizzle's wrapper: the first error in the chain with a `code`. */
function driverError(error: unknown): { code: string; constraint?: string } | undefined {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth++) {
    if (typeof (current as { code?: unknown }).code === 'string') return current as never
    current = current.cause
  }
  return undefined
}

/**
 * The error for one constraint, by its name in the database: the detail of a `409`, or a
 * function that returns the error.
 */
export type ConstraintErrors = Record<string, string | ((error: unknown) => HttpException | Response)>

/**
 * An error mapper for `createApp({ mapError })`. A unique violation and a foreign-key
 * violation become a `409` whose detail names no constraint and no SQL, and a cursor that
 * `paginate` cannot use becomes a `400`. Give a constraint its own error by name:
 * `databaseErrors({ users_email_unique: 'That email is already registered' })`.
 */
export function databaseErrors(constraints: ConstraintErrors = {}): ErrorMapper {
  return (error) => {
    if (error instanceof InvalidCursorError) return new BadRequestException(error.message)
    const cause = driverError(error)
    // PostgreSQL: 23505 unique_violation, 23503 foreign_key_violation.
    if (cause?.code !== '23505' && cause?.code !== '23503') return undefined
    const own = cause.constraint === undefined ? undefined : constraints[cause.constraint]
    if (typeof own === 'function') return own(error)
    if (typeof own === 'string') return new ConflictException(own)
    return new ConflictException(
      cause.code === '23505'
        ? 'A row with these values already exists'
        : 'The row refers to a row that does not exist, or other rows still refer to it',
    )
  }
}

export interface TestDatabaseOptions {
  /** The folder of the committed migrations, as given to Drizzle Kit's `out`. Applied at boot. */
  migrations?: string
}

/**
 * The provider that puts PostgreSQL in memory (PGlite) in the place of the application's
 * database: `createTestApp({ overrides: [await testDatabase(Database, { migrations })] })`.
 * Every app that is built with it gets a new, empty database. It is the application's own
 * class with another connection, so transactions and repositories work as in production.
 * Needs `@electric-sql/pglite`.
 */
export async function testDatabase<R extends AnyRelations>(
  Database: Class<DatabaseService<R>>,
  options: TestDatabaseOptions = {},
): Promise<ClassProvider<DatabaseService<R>>> {
  const info = defined.get(Database)
  if (!info)
    throw new Error('hino: testDatabase() takes the `Database` class that defineDatabase() returned.')
  const { drizzle } = await import('drizzle-orm/pglite').catch((cause: unknown) => {
    throw new Error('hino: testDatabase() needs PGlite. Install it: pnpm add -D @electric-sql/pglite', {
      cause,
    })
  })
  const { migrations } = options
  const migrate = migrations ? (await import('drizzle-orm/pglite/migrator')).migrate : undefined

  class TestDatabase
    extends (Database as Class<DatabaseService<AnyRelations>>)
    implements OnApplicationBootstrap
  {
    async onApplicationBootstrap(): Promise<void> {
      if (migrate && migrations) await migrate(this.root as never, { migrationsFolder: migrations })
    }
  }
  connections.set(TestDatabase, () => drizzle({ relations: info.relations }))
  return { provide: Database, useClass: TestDatabase as never }
}
