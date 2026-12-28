// The types that the repository layer has on each database. Nothing here is an entry of its own.
import type {
  AnyRelations,
  BuildQueryResult,
  Column,
  InferInsertModel,
  InferSelectModel,
  SQL,
  Table,
} from 'drizzle-orm'
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import type { HealthIndicator, OnApplicationShutdown } from '../app.js'

/** A Drizzle database with the relational queries of `R`. */
export type DbWith<R extends AnyRelations> = {
  query: { [K in keyof R]: { findMany: any; findFirst: any } }
}

export type Key<R extends AnyRelations> = keyof R & string
// `R[K]['table'] & Table` would lose the columns; `Extract` keeps them.
export type TableOf<R extends AnyRelations, K extends Key<R>> = Extract<R[K]['table'], Table>
export type Row<R extends AnyRelations, K extends Key<R>> = InferSelectModel<TableOf<R, K>>
export type NewRow<R extends AnyRelations, K extends Key<R>> = InferInsertModel<TableOf<R, K>>
export type ColumnOf<R extends AnyRelations, K extends Key<R>> = keyof Row<R, K> & string
// The configuration of a query is the same type for each database.
type Query<R extends AnyRelations, K extends Key<R>> = PgAsyncDatabase<PgQueryResultHKT, R>['query'][K]
type FirstConfig<R extends AnyRelations, K extends Key<R>> = NonNullable<
  Parameters<Query<R, K>['findFirst']>[0]
>
type Where<R extends AnyRelations, K extends Key<R>> = FirstConfig<R, K>['where']
/** What a write may set: a value for each column, or SQL for it, such as `sql\`${table.count} + 1\``. */
type Patch<R extends AnyRelations, K extends Key<R>> = {
  [P in keyof NewRow<R, K>]?: NewRow<R, K>[P] | SQL
}
/** The columns that can be a version: those that hold a number. */
export type NumberColumnOf<R extends AnyRelations, K extends Key<R>> = {
  [P in ColumnOf<R, K>]: Row<R, K>[P] extends number ? P : never
}[ColumnOf<R, K>]

/** The value that names one row: the key column's type, or an object for a key of several columns. */
export type IdOf<RowType, KeyColumns> = KeyColumns extends readonly (infer Column)[]
  ? { [P in Column & keyof RowType]: RowType[P] }
  : KeyColumns extends keyof RowType
    ? RowType[KeyColumns]
    : never

/**
 * An SQL expression to order a page by, such as
 * `{ expression: (t) => sql\`lower(${t.name})\`, type: 'text' }`. It may be `NULL`: those rows are where the
 * database sorts them, first or last. The expression has to give the same value for a row on each page.
 */
export interface OrderExpression<R extends AnyRelations, K extends Key<R>> {
  /** The expression, or a column, of the table that it gets. Use that one, and not `this.table`. */
  expression: (table: TableOf<R, K>) => SQL | Column
  /**
   * The type of its value in the database. The expression is converted to it, and the rows are sorted by the
   * result. SQLite has `text`, `integer` and `real`.
   */
  type:
    | 'text'
    | 'integer'
    | 'bigint'
    | 'numeric'
    | 'real'
    | 'double precision'
    | 'boolean'
    | 'date'
    | 'timestamp'
    | 'timestamptz'
    | 'uuid'
}

export interface PageOptions<R extends AnyRelations, K extends Key<R>> {
  where?: Where<R, K>
  /**
   * The column to order by, which must be `NOT NULL`: `paginate` throws for one that can be
   * `NULL`. Or an {@link OrderExpression}. The primary key breaks ties. Default: the primary key alone.
   */
  orderBy?: ColumnOf<R, K> | OrderExpression<R, K>
  /** Default `asc`. */
  direction?: 'asc' | 'desc'
  /** The size of the page. With 0 no rows are read, and `nextCursor` is `null`: for `total` alone. */
  limit: number
  /** `nextCursor` of the page before. Without it, the first page. */
  cursor?: string | undefined
  /** Also count every row that matches `where`. A second query. See {@link LazyPage} for `'lazy'`. */
  total?: boolean
  /**
   * Signs the cursors with this secret (HMAC-SHA256): one that was made or changed without it is an
   * `InvalidCursorError`. It does not hide what a cursor holds. When the option is there it has to be
   * a text that is not empty, so that a missing variable does not leave the cursors unsigned.
   */
  secret?: string | undefined
}

export interface Page<T> {
  items: T[]
  /** Pass it as `cursor` for the next page. `null` on the last page. */
  nextCursor: string | null
  /** Only with `total: true`. */
  total?: number
}

/** The page of `paginate({ ..., total: 'lazy' })`: the rows are counted when somebody asks. */
export interface LazyPage<T> extends Omit<Page<T>, 'total'> {
  /** Counts every row that matches `where`, with a query at each call. */
  total: () => Promise<number>
}

export interface NumberedPageOptions<R extends AnyRelations, K extends Key<R>> {
  where?: Where<R, K>
  /** The column to order by. The primary key breaks ties. Default: the primary key. */
  orderBy?: ColumnOf<R, K>
  /** Default `asc`. */
  direction?: 'asc' | 'desc'
  /** The page, from 1. Default 1. */
  page?: number
  limit: number
}

export interface NumberedPage<T> {
  items: T[]
  /** Every row that matches `where`. */
  total: number
  page: number
  /** How many pages there are. */
  pages: number
}

export interface BatchOptions<R extends AnyRelations, K extends Key<R>> {
  where?: Where<R, K>
  /** As in `paginate`: a column that is `NOT NULL`, or an expression. Default: the primary key. */
  orderBy?: ColumnOf<R, K> | OrderExpression<R, K>
  direction?: 'asc' | 'desc'
  /** Rows in one batch. Default 500. */
  size?: number
}

/** The base class that `Repository('users')` returns: reads and writes of one table. */
export interface RepositoryOf<
  Db extends DbWith<R>,
  R extends AnyRelations,
  K extends Key<R>,
  KeyColumns,
  Version,
  TransactionOptions,
  ReadOptions,
> {
  /** The transaction this code runs in, or the connection. For every query without a method here. */
  readonly db: Db
  readonly table: TableOf<R, K>
  /** `db.query.<table>`, aware of the transaction. */
  readonly query: Db['query'][K]
  /** Drizzle's own `findMany`: `where`, `with`, `columns`, `orderBy`, `limit`. */
  findMany: Db['query'][K]['findMany']
  /** Drizzle's own `findFirst`. */
  findFirst: Db['query'][K]['findFirst']
  /** `findFirst`, and a `NotFoundException` when there is no row. */
  findOrThrow<C extends FirstConfig<R, K>>(
    config?: FirstConfig<R, K> extends C ? C : FirstConfig<R, K>,
  ): Promise<BuildQueryResult<R, R[K], C>>
  /** The row, or `undefined`. `{ lock: 'update' }` locks it until the transaction ends. */
  findById(id: IdOf<Row<R, K>, KeyColumns>, options?: ReadOptions): Promise<Row<R, K> | undefined>
  /** `findById`, and a `NotFoundException` when there is no row: a 404 with no code in the handler. */
  getById(id: IdOf<Row<R, K>, KeyColumns>, options?: ReadOptions): Promise<Row<R, K>>
  /** Counts in the database. The filter is the one `findMany` takes. */
  count(where?: Where<R, K>): Promise<number>
  exists(where?: Where<R, K>): Promise<boolean>
  /** Inserts one row and returns it. */
  insert(values: NewRow<R, K>): Promise<Row<R, K>>
  insertMany(values: NewRow<R, K>[]): Promise<Row<R, K>[]>
  /**
   * Changes one row and returns it; `undefined` when there is no such row. In a repository
   * with a `version` column, `{ version }` changes the row only while it still has that
   * version, and throws a `StaleRowError` when someone else changed it first.
   */
  update(
    id: IdOf<Row<R, K>, KeyColumns>,
    patch: Patch<R, K>,
    ...options: [Version] extends [never] ? [] : [options?: { version?: number }]
  ): Promise<Row<R, K> | undefined>
  /**
   * Changes every row that matches and returns how many. The filter is the one `findMany`
   * takes, and it is required: a change of every row is a query on `this.db`.
   */
  updateMany(where: NonNullable<Where<R, K>>, patch: Patch<R, K>): Promise<number>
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
  /** Deletes every row that matches and returns how many. The filter is required, as in `updateMany`. */
  deleteMany(where: NonNullable<Where<R, K>>): Promise<number>
  /** One page by key, not by offset: stable while rows are added, and as fast on page 500 as on page 1. */
  paginate(
    options: Omit<PageOptions<R, K>, 'total'> & {
      /** `total` of the page is a function that counts when it is called. */
      total: 'lazy'
    },
  ): Promise<LazyPage<Row<R, K>>>
  paginate(options: PageOptions<R, K>): Promise<Page<Row<R, K>>>
  /**
   * One page by its number, with the count of all rows: for a screen with page numbers.
   * Page 500 reads and throws away the 499 before it, so `paginate` is the one for the rest.
   */
  paginateByOffset(options: NumberedPageOptions<R, K>): Promise<NumberedPage<Row<R, K>>>
  /**
   * The whole table, or what matches, a batch at a time: `for await (const rows of
   * this.batches())`. Each batch is a query of its own, by key as `paginate` does it, so the
   * batches are not one snapshot unless a transaction with such an isolation level is open.
   */
  batches(options?: BatchOptions<R, K>): AsyncGenerator<Row<R, K>[], void, undefined>
  /** See {@link DatabaseServiceOf.transaction}. */
  transaction<T>(fn: () => Promise<T>, config?: TransactionOptions): Promise<T>
  /** See {@link DatabaseServiceOf.afterCommit}. */
  afterCommit(fn: () => unknown): void
}

/** The provider that `defineDatabase` returns as `Database`. */
export interface DatabaseServiceOf<Db, TransactionOptions> extends HealthIndicator, OnApplicationShutdown {
  /** The transaction this code runs in, or the connection. */
  readonly db: Db
  /** The connection itself. Inside a transaction it is another one on PostgreSQL, and throws on SQLite. */
  readonly root: Db
  /** Whether this code runs inside `transaction()`. False in work that has outlived it. */
  readonly inTransaction: boolean
  /**
   * Runs `fn` in a transaction. While it runs, `db` is the transaction in every repository and
   * in this class, so the services `fn` calls take part without a `tx` argument. Inside another
   * `transaction()` it is a savepoint. Await everything you start in `fn`: in work that is still
   * running when `fn` returns, `db`, `transaction()` and `afterCommit()` throw. `{ retry: 3 }`
   * runs `fn` again when the database refuses the transaction for a concurrent one.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>, config?: TransactionOptions): Promise<T>
  /**
   * Runs `fn` once the outermost transaction has committed, and never after a rollback.
   * Outside a transaction it runs at once. For what must not happen for rolled-back data:
   * emitting an event, adding a job, sending mail. A callback that throws is logged.
   */
  afterCommit(fn: () => unknown): void
}
