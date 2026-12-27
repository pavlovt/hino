// A repository layer for Drizzle on PostgreSQL: the database as one provider, a base class for
// the services that read and write one table, and transactions without a `tx` argument.
// Experimental until Drizzle 1.0 is final.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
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
  type LockStrength,
  type PgQueryResultHKT,
  type PgTable,
  type PgTransactionConfig,
} from 'drizzle-orm/pg-core'
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import type { HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown } from '../app.js'
import { background, invocation } from '../background.js'
import type { ClassProvider } from '../di/container.js'
import { Injectable } from '../di/decorators.js'
import { inject, keepInjectionContext } from '../di/inject.js'
import { bare, forLog } from '../error-for-log.js'
import {
  BadRequestException,
  ConflictException,
  type ErrorMapper,
  type HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '../http/exceptions.js'
import { suspicious } from '../http/suspicious.js'
import { type LogFields, Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import { needsNoClosing } from '../on-demand.js'
import { type Enlist, enlisting } from './enlist.js'
import { completeFilter } from './filter.js'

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
/** What a write may set: a value for each column, or SQL for it, such as `sql\`${table.count} + 1\``. */
type Patch<R extends AnyRelations, K extends Key<R>> = {
  [P in keyof NewRow<R, K>]?: NewRow<R, K>[P] | SQL
}
/** The columns that can be a version: those that hold a number. */
type NumberColumnOf<R extends AnyRelations, K extends Key<R>> = {
  [P in ColumnOf<R, K>]: Row<R, K>[P] extends number ? P : never
}[ColumnOf<R, K>]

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
  /** As in `paginate`: a column that is `NOT NULL`. Default: the primary key. */
  orderBy?: ColumnOf<R, K>
  direction?: 'asc' | 'desc'
  /** Rows in one batch. Default 500. */
  size?: number
}

/** The base class that `Repository('users')` returns: reads and writes of one table. */
export interface TableRepository<R extends AnyRelations, K extends Key<R>, KeyColumns, Version = never> {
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
  /** See {@link DatabaseService.transaction}. */
  transaction<T>(fn: () => Promise<T>, config?: TransactionOptions): Promise<T>
  /** See {@link DatabaseService.afterCommit}. */
  afterCommit(fn: () => unknown): void
}

/** The provider that `defineDatabase` returns as `Database`. */
export interface DatabaseService<R extends AnyRelations> extends HealthIndicator, OnApplicationShutdown {
  /** The transaction this code runs in, or the connection. */
  readonly db: Db<R>
  /** The connection itself, also inside a transaction. */
  readonly root: Db<R>
  /** Whether this code runs inside `transaction()`. False in work that has outlived it. */
  readonly inTransaction: boolean
  /**
   * Runs `fn` in a transaction. While it runs, `db` is the transaction in every repository and
   * in this class, so the services `fn` calls take part without a `tx` argument. Inside another
   * `transaction()` it is a savepoint. Await everything you start in `fn`: in work that is still
   * running when `fn` returns, `db`, `transaction()` and `afterCommit()` throw. `{ retry: 3 }`
   * runs `fn` again when PostgreSQL refuses the transaction for a concurrent one.
   */
  transaction<T>(fn: (tx: Db<R>) => Promise<T>, config?: TransactionOptions): Promise<T>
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

/** A row that waits for the commit. */
interface Enlisted {
  /** Settles when `row` is known. */
  ready: Promise<unknown>
  /** `undefined` when there is nothing to write, or `ready` has not settled. */
  row: unknown
  settled: boolean
  write: (tx: Db<any>, rows: any[]) => Promise<void>
}

/** A transaction or a savepoint. */
interface TransactionScope<R extends AnyRelations> {
  /** Set when the database has opened it. */
  tx: Db<R> | undefined
  /** Opens a savepoint in it, as Drizzle does it. */
  nest: Db<R>['transaction'] | undefined
  /** What a savepoint is in. */
  readonly outer: TransactionScope<R> | undefined
  /** Callbacks for after the commit of the outermost transaction. */
  readonly hooks: Array<() => unknown>
  /** Rows for right before that commit. */
  readonly enlisted: Enlisted[]
  /** False from the moment `fn` has ended: code it left running has no transaction any more. */
  open: boolean
  /** It ended with a rollback. */
  undone: boolean
  /** The savepoints that are open in it. */
  readonly inside: Set<TransactionScope<R>>
  /**
   * Something else ran while one of them was open: another one, which Drizzle gives the same name, or a
   * query of this scope, which is inside the savepoint for PostgreSQL. A rollback may undo it too.
   */
  crowded: boolean
  /** One was rolled back then: what the database has is not what the code thinks. */
  mixed: boolean
}

const scopeIn = <R extends AnyRelations>(outer: TransactionScope<R> | undefined): TransactionScope<R> => ({
  tx: undefined,
  nest: undefined,
  outer,
  hooks: [],
  enlisted: [],
  open: true,
  undone: false,
  inside: new Set(),
  crowded: false,
  mixed: false,
})

/** The transaction or savepoint, and all it is in. */
function* around<R extends AnyRelations>(scope: TransactionScope<R>): Generator<TransactionScope<R>> {
  for (let at: TransactionScope<R> | undefined = scope; at; at = at.outer) yield at
}

const isOpen = (scope: TransactionScope<any>): boolean => {
  for (const { open } of around(scope)) if (!open) return false
  return true
}

const isOver = () =>
  new Error(
    'hino: the transaction is over, and this code was started in it. Await what you start inside ' +
      'transaction(), or start it in afterCommit().',
  )

/**
 * The transaction that code of `scope` is in now. After an inner one has committed it is the one around
 * it, which has its writes too. Code that outlives the outermost is refused: that connection may be in a
 * transaction of another request by now, and a write on a new one would outlive a rollback.
 */
function live<R extends AnyRelations>(scope: TransactionScope<R>): TransactionScope<R> {
  for (const at of around(scope)) {
    if (at.open) {
      if (isOpen(at)) return at
      break
    }
    if (at.undone && [...around(at)].at(-1)!.open) {
      throw new Error(
        'hino: the inner transaction() that this code was started in was rolled back, and this would be ' +
          'kept without the rest of it. Await what you start inside transaction().',
      )
    }
    if (at.undone) break
  }
  throw isOver()
}

/** A commit is for what the code thinks is written, so a savepoint has to have ended, and it must be known how. */
function checkSavepoints(scope: TransactionScope<any>): void {
  if (scope.inside.size > 0) {
    throw new Error(
      'hino: a transaction() inside this one still runs, so only a part of its work would be committed. Await it.',
    )
  }
  if (scope.mixed) {
    throw new Error(
      'hino: a transaction() inside this one was rolled back while another one, or a query of this one, ran ' +
        'beside it. PostgreSQL may have undone that work too. Run them one after the other.',
    )
  }
}

/** What the Proxies for an object of the invocation that runs have in common. `get` is how they read it. */
function forwarded(now: () => object, get: (key: PropertyKey) => unknown): ProxyHandler<any> {
  return {
    set: (_, key, value) => Reflect.set(now(), key, value),
    has: (_, key) => Reflect.has(now(), key),
    ownKeys: () => Reflect.ownKeys(now()),
    getOwnPropertyDescriptor(_, key) {
      const own = Reflect.getOwnPropertyDescriptor(now(), key)
      // `configurable`, for a Proxy may say nothing else of what its own target does not have.
      return (
        own && { value: get(key), writable: true, enumerable: own.enumerable === true, configurable: true }
      )
    },
    // Drizzle tells its classes apart by it.
    getPrototypeOf: () => Reflect.getPrototypeOf(now()),
  }
}

/**
 * An object that stands for what `now` returns at each access. A service may keep it, as it keeps the
 * connection itself on Node. `query` and the tables in it are followed too.
 */
function following<T extends object>(now: () => T, depth: 0 | 1 | 2 = 0): T {
  const inner = new Map<PropertyKey, object>()
  const get = (key: PropertyKey): unknown => {
    const value: unknown = Reflect.get(now(), key)
    if (typeof value === 'function' && key !== 'constructor') return followingMethod(now, key)
    const isFollowed = depth === 0 ? key === 'query' : depth === 1
    if (!isFollowed || typeof value !== 'object' || value === null) return value
    let kept = inner.get(key)
    if (!kept) {
      kept = following(() => Reflect.get(now(), key) as object, depth === 0 ? 1 : 2)
      inner.set(key, kept)
    }
    return kept
  }
  return new Proxy({} as T, { ...forwarded(now, get), get: (_, key) => get(key) })
}

type Method = (...args: unknown[]) => unknown

/**
 * The same for a function in it, which may be kept as well and is found again when it is called. It has
 * members of its own where it is the `$client` of postgres-js or of neon-http, such as `sql.unsafe()`.
 */
function followingMethod(owner: () => object, key: PropertyKey): Method {
  const now = () => Reflect.get(owner(), key) as Method
  const get = (member: PropertyKey): unknown => {
    const value: unknown = Reflect.get(now(), member)
    return typeof value === 'function' && member !== 'constructor' ? followingMethod(now, member) : value
  }
  return new Proxy((() => {}) as Method, {
    ...forwarded(now, get),
    apply(_, _this, args) {
      const target = owner()
      return Reflect.apply(Reflect.get(target, key) as Method, target, args)
    },
    // What every function has, such as `bind`, is for this one: a bound method is found again too.
    get: (target, member) =>
      member in Function.prototype && !Object.hasOwn(now(), member)
        ? Reflect.get(target, member)
        : get(member),
  })
}

/** What `memoryDatabase` needs to know about a class that `defineDatabase` made. */
const defined = new WeakMap<object, { relations: AnyRelations }>()
/** A connection for a subclass, in the place of the application's `connect`. */
const connections = new WeakMap<object, () => unknown>()

function encodeCursor(values: unknown[]): string {
  const plain = values.map((value) =>
    value instanceof Date
      ? { $date: value.toISOString() }
      : typeof value === 'bigint'
        ? { $bigint: value.toString() }
        : typeof value === 'number' && !Number.isFinite(value)
          ? { $number: String(value) } // NaN and Infinity, which JSON would make null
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
      if ('$number' in value) return Number(value.$number)
      throw new Error('shape')
    })
  } catch {
    throw new InvalidCursorError()
  }
}

/** `scope` is the table and the column of the order: a cursor of one is none of another. */
const signature = (payload: string, secret: string, scope: string): Buffer =>
  createHmac('sha256', secret).update(`${scope}\n${payload}`).digest()

const signed = (payload: string, secret: string, scope: string): string =>
  `${payload}.${signature(payload, secret, scope).toString('base64url')}`

/** The cursor without its signature, which has to be the one of this secret and scope. */
function verified(cursor: string, secret: string, scope: string): string {
  const [payload = '', mac = ''] = cursor.split('.')
  const given = Buffer.from(mac, 'base64url')
  const expected = signature(payload, secret, scope)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new InvalidCursorError()
  return payload
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const INT64 = BigInt(2) ** BigInt(63)
const isInt64 = (value: bigint) => value >= -INT64 && value < INT64

/** Whether the calendar has the day: PostgreSQL refuses month 13, 30 February and the year 0. */
function isDay(year: number, month: number, day: number, beforeChrist = false): boolean {
  // 1 BC is a leap year, as the year 0 of the count that goes on below 1 would be.
  const counted = beforeChrist ? year - 1 : year
  const leap = counted % 4 === 0 && (counted % 100 !== 0 || counted % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]!
}

/**
 * Whether a cursor's value can be one of the column. A cursor is not signed, so one made by
 * hand, or for another `orderBy`, has the right shape: what tells is the type of its values.
 * Without this check the database would refuse the value, which is a 500 for a bad request.
 */
function fitsColumn(column: { dataType: string; getSQLType(): string }, value: unknown): boolean {
  const [kind, detail] = column.dataType.split(' ')
  if (kind === 'number') {
    if (typeof value !== 'number') return false
    if (detail === 'int16') return Number.isInteger(value) && value >= -(2 ** 15) && value < 2 ** 15
    if (detail === 'int32') return Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31
    return detail === 'int53' ? Number.isSafeInteger(value) : true
  }
  // `numeric({ mode: 'bigint' })` says `int64` too, and holds larger numbers.
  const int64 = detail === 'int64' && /^big(?:int|serial)$/.test(column.getSQLType())
  if (kind === 'bigint') return typeof value === 'bigint' && (!int64 || isInt64(value))
  if (kind === 'boolean') return typeof value === 'boolean'
  if (kind === 'object') return detail !== 'date' || (value instanceof Date && !Number.isNaN(value.getTime()))
  if (kind !== 'string') return true
  if (typeof value !== 'string') return false
  if (detail === 'uuid') return UUID.test(value)
  if (int64) return /^-?\d{1,19}$/.test(value) && isInt64(BigInt(value))
  if (detail === 'date') {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    return day !== null && isDay(Number(day[1]), Number(day[2]), Number(day[3]))
  }
  if (detail === 'numeric') return /^(?:-?\d+(?:\.\d+)?|NaN|-?Infinity)$/.test(value)
  // A string that the driver cannot send: PostgreSQL has no NUL in text.
  return !value.includes('\0')
}

/** The name of the extra column in which `paginate` reads a timestamp as the database writes it. */
const EXACT = '__cursor'
/** PostgreSQL's text for a timestamp, and the ISO form of a `Date`. */
const TIMESTAMP_TEXT =
  /^(?:-?infinity|\d{4,6}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d(?::?\d\d){0,2})?(?: BC)?)$/

/** A timestamp as {@link TIMESTAMP_TEXT} has it, of a day and a time that there are. */
function isTimestamp(text: string): boolean {
  if (!TIMESTAMP_TEXT.test(text)) return false
  const parts = /^(\d+)-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(text)
  if (!parts) return true // infinity
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  // 24:00:00 is the end of a day, and second 60 a leap second.
  const time = hour === 24 ? minute === 0 && second === 0 : hour < 24 && minute < 60 && second <= 60
  return time && year <= 294_276 && isDay(year, month, day, text.endsWith(' BC'))
}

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
 * Thrown by `update(id, patch, { version })` when the row exists with another version: someone
 * else changed it since it was read. `databaseErrors()` turns it into a 409.
 */
export class StaleRowError extends Error {
  override name = 'StaleRowError'

  constructor(table: string) {
    super(`The row in ${table} was changed by someone else since it was read`)
  }
}

/** PostgreSQL refused the transaction for a concurrent one: 40001 serialization_failure, 40P01 deadlock_detected. */
const REFUSED = new Set(['40001', '40P01'])

/**
 * A text that is not a value of the type: 22003 numeric_value_out_of_range, 22P02
 * invalid_text_representation, 22007 and 22008 for dates, 22009 for a time zone and 22015 for an
 * interval, 22021 (NUL) and 22P05 (NUL in JSON).
 */
const UNREADABLE = new Set(['22003', '22P02', '22007', '22008', '22009', '22015', '22021', '22P05'])

/**
 * Whether PostgreSQL refused a parameter while it read it, before the statement ran. The same codes
 * come from a calculation or a cast in the SQL, which no client wrote. The words of `where` are in
 * the server's language, but its last line names the parameter: "unnamed portal parameter $1 = '...'".
 */
const inParameter = (error: { code: string; where?: unknown }) =>
  UNREADABLE.has(error.code) &&
  typeof error.where === 'string' &&
  /\$\d+/.test(error.where.slice(error.where.lastIndexOf('\n') + 1))

/** Whether a filter has `undefined` somewhere in it. Drizzle leaves such a condition out. */
function hasUndefined(value: unknown): boolean {
  if (value === undefined) return true
  if (Array.isArray(value)) return value.some(hasUndefined)
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  // A `Date`, a piece of SQL and a column are values, not parts of the filter.
  if (prototype !== Object.prototype && prototype !== null) return false
  return Object.values(value).some(hasUndefined)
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
  const storage = new AsyncLocalStorage<TransactionScope<R>>()

  /** Runs `fn` in the scope, and at the end of the outermost one writes the rows. */
  const within = async <T>(
    scope: TransactionScope<R>,
    tx: Db<R>,
    fn: (tx: Db<R>) => Promise<T>,
  ): Promise<T> => {
    scope.tx = tx
    scope.nest = tx.transaction.bind(tx) as Db<R>['transaction']
    // Drizzle's own `tx.transaction()` too: what is rolled back in it takes its rows and callbacks along.
    tx.transaction = ((inner: (tx: Db<R>) => Promise<unknown>, config?: PgTransactionConfig) =>
      savepoint(scope, inner, config)) as Db<R>['transaction']
    try {
      const result = await storage.run(scope, () => fn(tx))
      // Again while there are new ones: one may come while the others are waited for.
      for (let seen = 0; seen < scope.enlisted.length; ) {
        seen = scope.enlisted.length
        await Promise.all(scope.enlisted.map(({ ready }) => ready))
      }
      checkSavepoints(scope)
      if (scope.outer) return result
      scope.open = false
      const writes = new Map<Enlisted['write'], unknown[]>()
      for (const { write, row } of scope.enlisted) {
        if (row === undefined) continue
        const rows = writes.get(write)
        if (rows) rows.push(row)
        else writes.set(write, [row])
      }
      for (const [write, rows] of writes) await write(tx, rows)
      return result
    } catch (error) {
      scope.undone = true
      throw error
    } finally {
      scope.open = false
    }
  }

  /**
   * Its callbacks and rows wait for the outermost commit, and are dropped if it is rolled back.
   * `retry` means nothing here: after a serialization failure or a deadlock the whole transaction
   * is lost, so only the outermost one can be run again.
   */
  const savepoint = async <T>(
    parent: TransactionScope<R>,
    fn: (tx: Db<R>) => Promise<T>,
    config: PgTransactionConfig | undefined,
  ): Promise<T> => {
    const outer = live(parent)
    const scope = scopeIn(outer)
    if (outer.inside.size > 0) outer.crowded = true
    outer.inside.add(scope)
    let abandon!: (error: unknown) => void
    const abandoned = new Promise<never>((_resolve, reject) => {
      abandon = reject
    })
    const run = async (tx: Db<R>): Promise<T> => {
      let failure: unknown
      try {
        const result = await within(scope, tx, fn)
        if (isOpen(outer)) return result
        failure = isOver()
      } catch (error) {
        if (isOpen(outer)) throw error
        failure = error
      }
      // The connection is given back and may be in a transaction of someone else, where Drizzle would
      // now release or roll back a savepoint. So Drizzle never hears of the end.
      abandon(failure)
      return new Promise<never>(() => {})
    }
    try {
      const result = await Promise.race([outer.nest!(run, config), abandoned])
      outer.hooks.push(...scope.hooks)
      outer.enlisted.push(...scope.enlisted)
      outer.mixed ||= scope.mixed
      return result
    } catch (error) {
      scope.undone = true
      for (const at of around(outer)) at.mixed ||= at.crowded
      throw error
    } finally {
      outer.inside.delete(scope)
      if (outer.inside.size === 0) outer.crowded = false
    }
  }

  const enlist: Enlist = (prepare, write) => {
    const inside = storage.getStore()
    if (!inside) {
      return Promise.reject(
        new Error(
          'hino: the outbox is for a transaction: call it inside transaction(), with the data the message is ' +
            'about. Without one, use Queues or EventBus.',
        ),
      )
    }
    // No transaction is left to report it, so without an `await` it has to be an unhandled rejection.
    let scope: TransactionScope<R>
    try {
      scope = live(inside)
    } catch (error) {
      return Promise.reject(error)
    }
    const entry: Enlisted = { ready: Promise.resolve(), row: undefined, settled: false, write }
    const ready = (async () => {
      const { result, row } = await prepare()
      live(scope)
      entry.row = row
      entry.settled = true
      return result
    })()
    // The transaction reports a failure, so a caller that does not await is no unhandled rejection.
    ready.catch(() => {})
    entry.ready = ready
    scope.enlisted.push(entry)
    return ready
  }

  const current = (): TransactionScope<R> | undefined => {
    const scope = storage.getStore()
    return scope && live(scope)
  }

  @Injectable()
  class Database implements DatabaseService<R> {
    readonly root!: Db<R>
    readonly #logger = inject(Logger)
    #kept = true

    constructor() {
      enlisting.set(this, enlist)
      // A subclass made by `memoryDatabase` brings its own connection.
      const given = connections.get(new.target)
      if (!given && invocation()) {
        this.#kept = false
        this.root = following(this.#perInvocation())
        return
      }
      this.root = this.#watched((given?.() ?? connect()) as Db<R>)
    }

    /** The connection of the request or the job that runs, made when it is first asked for. */
    #perInvocation(): () => Db<R> {
      const inContext = keepInjectionContext()
      const roots = new WeakMap<object, Db<R>>()
      return () => {
        const now = invocation()
        if (!now) {
          throw new Error(
            'hino: the database was used outside of a request, a Cron Trigger and a batch of messages. On ' +
              'Cloudflare Workers a connection belongs to one of them.',
          )
        }
        let root = roots.get(now)
        if (!root) {
          root = this.#watched(inContext(connect))
          roots.set(now, root)
        }
        return root
      }
    }

    #watched(root: Db<R>): Db<R> {
      // A pool tells of an idle connection that was cut, as when the database restarts, with an event
      // that ends the process when nobody listens. It makes a new one for the next query.
      const pool = (root as { $client?: { on?: unknown; idleCount?: unknown } }).$client
      if (typeof pool?.on === 'function' && typeof pool.idleCount === 'number') {
        pool.on('error', this.#onLost)
      }
      return root
    }

    readonly #onLost = (error: unknown) =>
      this.#logger.warn('An idle database connection was lost', { error: bare(error) })

    get db(): Db<R> {
      const scope = current()
      if (scope && scope.inside.size > 0) scope.crowded = true
      return scope?.tx ?? this.root
    }

    get inTransaction(): boolean {
      try {
        return current() !== undefined
      } catch {
        return false
      }
    }

    async checkHealth(): Promise<void> {
      // Hyperdrive would answer a constant from its cache, also while the database is down.
      await this.root.execute(this.#kept ? sql`select 1` : sql`select now()`)
    }

    async onApplicationShutdown(): Promise<void> {
      if (!this.#kept) return
      type Client = {
        end?: () => unknown
        close?: () => unknown
        off?: (event: string, listener: unknown) => unknown
      }
      const client = (this.root as { $client?: Client }).$client
      try {
        if (options.close) await options.close(this.root)
        else if (typeof client?.end === 'function') await client.end()
        else if (typeof client?.close === 'function') await client.close()
      } finally {
        // With a `close` of its own the pool may live on, and another app may use it.
        if (options.close && typeof client?.off === 'function') client.off('error', this.#onLost)
      }
    }

    async transaction<T>(fn: (tx: Db<R>) => Promise<T>, config: TransactionOptions = {}): Promise<T> {
      const { retry = 0, ...rest } = config
      if (!Number.isInteger(retry) || retry < 0) {
        throw new Error('hino: transaction(): `retry` is a whole number, 0 or more.')
      }
      const pgConfig = Object.keys(rest).length > 0 ? (rest as PgTransactionConfig) : undefined
      const outer = current()
      if (outer) return savepoint(outer, fn, pgConfig)
      for (let attempt = 0; ; attempt++) {
        // New for each attempt: the callbacks and the rows of one that failed are dropped with it.
        const scope = scopeIn<R>(undefined)
        let result: T
        try {
          result = await this.root.transaction((tx) => within(scope, tx, fn), pgConfig)
        } catch (error) {
          const code = driverError(error)?.code
          if (attempt >= retry || code === undefined || !REFUSED.has(code)) throw error
          // Two transactions that failed on each other must not meet again at the same moment.
          await delay(Math.random() * Math.min(20 * 2 ** attempt, 500))
          continue
        }
        for (const hook of scope.hooks) await this.#afterCommit(hook)
        return result
      }
    }

    afterCommit(fn: () => unknown): void {
      const scope = current()
      if (scope) scope.hooks.push(fn)
      else void background(this.#afterCommit(fn))
    }

    // The data is committed: a callback that fails must not look like a failed transaction.
    async #afterCommit(fn: () => unknown): Promise<void> {
      try {
        await fn()
      } catch (error) {
        this.#logger.error('afterCommit callback failed', { error: forLog(error) })
      }
    }
  }
  defined.set(Database, { relations })
  needsNoClosing(Database)

  function Repository(name: string, repositoryOptions: { key?: unknown; version?: string } = {}) {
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
    const version = repositoryOptions.version
    if (version !== undefined) {
      const column = columns[version]
      if (typeof column?.name !== 'string') {
        throw new Error(
          `hino: Repository('${name}'): ${tableName} has no column ${version} to be the version.`,
        )
      }
      // `real` counts to 2^24 and stays there: every later write would look like the first.
      const whole = /^number(?! u?(?:float|double))/.test(column.dataType)
      if (!whole || !column.notNull || keys.includes(version)) {
        throw new Error(
          `hino: Repository('${name}'): the version column ${tableName}.${version} must hold a whole number, ` +
            'be NOT NULL and not be part of the primary key. Declare it as integer().notNull().default(0).',
        )
      }
    }
    /** Every write through the repository adds one to the version. */
    const bumped = (patch: object): object =>
      version === undefined ? patch : { ...patch, [version]: sql`${columns[version]!} + 1` }

    const part = (id: unknown, key: string) => (composite ? (id as Record<string, unknown>)[key] : id)
    const byId = (id: unknown): SQL => {
      if (!hasKey) throw new Error(`hino: ${tableName} has no primary key, so it has no methods by id.`)
      const parts = keys.map((key) => eq(columns[key]!, part(id, key)))
      return parts.length === 1 ? parts[0]! : and(...parts)!
    }
    // With its operator: an id that is an object, as unchecked input may be, would be read as a filter,
    // and `{}` as none.
    const idFilter = (id: unknown): Record<string, unknown> =>
      Object.fromEntries(keys.map((key) => [key, { eq: part(id, key) }]))
    const missing = (what: string) => new NotFoundException(`No row in ${tableName} ${what}`)
    // Drizzle throws on `where: undefined`, so the property is left out.
    const filtered = (where: unknown) => (where === undefined ? {} : { where })
    const one = sql<number>`1`

    type AnyQuery = {
      findMany(config?: object): Promise<any[]> & SQLWrapper & { toSQL(): { sql: string } }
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

      findById(id: unknown, readOptions: ReadOptions = {}) {
        const where = byId(id) // also the error for a table without a key
        if (readOptions.lock === undefined) return this.query.findFirst({ where: idFilter(id) })
        if (!this.#database.inTransaction) {
          throw new Error(
            `hino: { lock: '${readOptions.lock}' } on ${tableName} outside a transaction: the lock would be ` +
              'given back at once. Call it inside transaction().',
          )
        }
        // The relational query has no locking clause, so a locked read is a plain select.
        return this.db
          .select()
          .from(table as PgTable)
          .where(where)
          .for(readOptions.lock)
          .then((rows): unknown => rows[0])
      }

      async getById(id: unknown, readOptions?: ReadOptions) {
        const row: unknown = await this.findById(id, readOptions)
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

      async update(id: unknown, patch: object, updateOptions: { version?: number } = {}) {
        const expected = updateOptions.version
        if (expected !== undefined && version === undefined) {
          throw new Error(
            `hino: update(): Repository('${name}') has no version column. ` +
              `Name it: Repository('${name}', { version: 'version' }).`,
          )
        }
        const [row] = await this.db
          .update(table)
          .set(bumped(patch) as never)
          .where(expected === undefined ? byId(id) : and(byId(id), eq(columns[version!]!, expected)))
          .returning()
        if (row === undefined && expected !== undefined) {
          // No row at all is `undefined`, as without a version. A row with another version is stale.
          const there = await this.db
            .select({ one })
            .from(table as PgTable)
            .where(byId(id))
            .limit(1)
          if (there.length > 0) throw new StaleRowError(tableName)
        }
        return row
      }

      /** `(key) in (the rows that findMany would find)`, for a write by filter. */
      #matching(where: unknown, method: string): SQL {
        if (!hasKey) {
          throw new Error(
            `hino: ${tableName} has no primary key, so it has no ${method}(). Write the query on this.db.`,
          )
        }
        if (typeof where !== 'object' || where === null || Object.keys(where).length === 0) {
          throw new Error(
            `hino: ${method}() on ${tableName} needs a filter. A write to every row is a query on this.db.`,
          )
        }
        // Drizzle leaves a condition out when its value is `undefined`, and a filter with
        // nothing left matches every row.
        if (hasUndefined(where)) {
          throw new Error(
            `hino: ${method}() on ${tableName}: the filter has a value that is undefined, which would be ` +
              'left out and match more rows than meant. Leave the property out, or use null.',
          )
        }
        const complete = completeFilter(relations, name, where, (reason) => {
          throw new Error(
            `hino: ${method}() on ${tableName}: ${reason}, which would be left out and match more rows ` +
              'than meant.',
          )
        })
        const only = Object.fromEntries(keys.map((key) => [key, true]))
        const found = this.query.findMany({ where: complete, columns: only })
        // Whatever another version of Drizzle leaves out: a write to every row is never meant here.
        if (found.toSQL().sql === this.query.findMany({ columns: only }).toSQL().sql) {
          throw new Error(`hino: ${method}() on ${tableName}: the filter came to no condition at all.`)
        }
        const own = sql.join(
          keys.map((key) => sql`${columns[key]!}`),
          sql`, `,
        )
        // The relational query names its columns by the properties.
        const names = sql.join(
          keys.map((key) => sql.identifier(key)),
          sql`, `,
        )
        return sql`(${own}) in (select ${names} from (${found.getSQL()}) as matching)`
      }

      /** How many rows a write with `returning` changed, counted in the database. */
      async #counted(write: unknown): Promise<number> {
        const changed = this.db.$with('changed').as(write as never)
        const [row] = await this.db
          .with(changed)
          .select({ n: sql<number>`count(*)::int` })
          .from(changed as never)
        return (row as { n: number } | undefined)?.n ?? 0
      }

      updateMany(where: unknown, patch: object) {
        return this.#counted(
          this.db
            .update(table)
            .set(bumped(patch) as never)
            .where(this.#matching(where, 'updateMany'))
            .returning({ one: one.as('one') }),
        )
      }

      async upsert(values: object, upsertOptions: { target?: string | string[]; set?: object } = {}) {
        const target = [upsertOptions.target ?? keys].flat()
        // A unique column named `id` without a primary key works without `target`, so the columns decide.
        const missing = target.find((key) => typeof columns[key]?.name !== 'string')
        if (missing !== undefined || target.length === 0) {
          throw new Error(
            upsertOptions.target === undefined && !hasKey
              ? `hino: upsert(): ${tableName} has no primary key. Give \`target\`: the columns of a unique constraint.`
              : `hino: upsert(): ${missing === undefined ? '`target` names no column' : `${tableName} has no column ${missing}`}. ` +
                  'Give `target` the columns of a unique constraint.',
          )
        }
        const [row] = await this.db
          .insert(table)
          .values(values as never)
          .onConflictDoUpdate({
            target: target.map((key) => columns[key]!) as never,
            set: bumped(upsertOptions.set ?? values) as never,
          })
          .returning()
        return row
      }

      async delete(id: unknown) {
        const rows = (await this.db.delete(table).where(byId(id)).returning()) as unknown[]
        return rows[0]
      }

      deleteMany(where: unknown) {
        return this.#counted(
          this.db
            .delete(table)
            .where(this.#matching(where, 'deleteMany'))
            .returning({ one: one.as('one') }),
        )
      }

      async paginate(page: PageOptions<R, Key<R>>): Promise<Page<unknown>> {
        if (!hasKey) throw new Error(`hino: ${tableName} has no primary key, so it cannot be paged by key.`)
        if (composite) {
          throw new Error(
            `hino: paginate() needs a primary key of one column; ${tableName} has ${keys.length}.`,
          )
        }
        if (!Number.isInteger(page.limit) || page.limit < 1) {
          throw new Error('hino: paginate(): `limit` is a whole number from 1.')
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
        // PostgreSQL keeps microseconds and a `Date` milliseconds. A cursor made from the
        // `Date` would stand before its own row, which would then be on the next page again.
        // So the cursor of a timestamp is the database's own text for it.
        const sqlType = column.getSQLType()
        const exact = /^timestamp/i.test(sqlType)
        const { secret } = page
        if ('secret' in page && (typeof secret !== 'string' || secret === '')) {
          throw new Error(
            'hino: paginate(): `secret` is empty or not a text, which would leave the cursors unsigned. ' +
              'Give the secret, or leave the option out.',
          )
        }
        const scope = JSON.stringify([tableName, order])
        const filters: unknown[] = page.where === undefined ? [] : [page.where]
        if (page.cursor !== undefined) {
          const cursor = secret === undefined ? page.cursor : verified(page.cursor, secret, scope)
          const values = decodeCursor(cursor, order === key ? 1 : 2)
          let value = values[0]
          if (exact) {
            // A cursor from before 0.21.1 holds the date.
            if (value instanceof Date && !Number.isNaN(value.getTime())) value = value.toISOString()
            if (typeof value !== 'string' || !isTimestamp(value)) throw new InvalidCursorError()
          } else if (!fitsColumn(column, value)) {
            throw new InvalidCursorError()
          }
          if (order !== key && !fitsColumn(columns[key]!, values[1])) throw new InvalidCursorError()
          // Rows after the last one, as one comparison of (order, key) and not as `a > x OR (a = x AND key > y)`:
          // an index is entered at the first of them, where it reads every row before them for the OR.
          filters.push({
            RAW: (aliased: Record<string, Column>) => {
              const bound = (name: string, of: unknown) => sql`${sql.param(of, aliased[name]!)}`
              const from = exact ? sql`${value}::${sql.raw(sqlType)}` : bound(order, value)
              const sign = sql.raw(direction === 'asc' ? '>' : '<')
              return order === key
                ? sql`${aliased[key]} ${sign} ${from}`
                : sql`(${aliased[order]}, ${aliased[key]}) ${sign} (${from}, ${bound(key, values[1])})`
            },
          })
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
        const next =
          more && last ? encodeCursor(order === key ? [orderValue] : [orderValue, last[key]]) : null
        const result: Page<unknown> = {
          items,
          nextCursor: next === null || secret === undefined ? next : signed(next, secret, scope),
        }
        if (page.total) result.total = await this.count(page.where as object | undefined)
        return result
      }

      async paginateByOffset(options: NumberedPageOptions<R, Key<R>>): Promise<NumberedPage<unknown>> {
        const { limit, page = 1 } = options
        for (const [what, value] of [
          ['limit', limit],
          ['page', page],
        ] as const) {
          if (!Number.isInteger(value) || value < 1) {
            throw new Error(`hino: paginateByOffset(): \`${what}\` is a whole number from 1.`)
          }
        }
        const order = options.orderBy as string | undefined
        if (order !== undefined && !columns[order]) {
          throw new Error(`hino: paginateByOffset(): ${tableName} has no column ${order}.`)
        }
        if (order === undefined && !hasKey) {
          throw new Error(
            `hino: paginateByOffset(): ${tableName} has no primary key to order by. Give \`orderBy\`.`,
          )
        }
        const direction = options.direction ?? 'asc'
        // The key comes last, so that rows with the same order value keep their places.
        const orderBy = Object.fromEntries(
          [...(order === undefined ? [] : [order]), ...keys.filter((key) => hasKey && key !== order)].map(
            (column) => [column, direction],
          ),
        )
        const where = options.where as object | undefined
        const items = await this.query.findMany({
          ...filtered(where),
          orderBy,
          limit,
          offset: (page - 1) * limit,
        })
        const total = await this.count(where)
        return { items, total, page, pages: Math.ceil(total / limit) }
      }

      async *batches(options: BatchOptions<R, Key<R>> = {}): AsyncGenerator<unknown[], void, undefined> {
        const { size = 500, ...rest } = options
        if (!Number.isInteger(size) || size < 1)
          throw new Error('hino: batches(): `size` is a whole number from 1.')
        let cursor: string | undefined
        do {
          const page = await this.paginate({ ...rest, limit: size, cursor })
          if (page.items.length > 0) yield page.items
          cursor = page.nextCursor ?? undefined
        } while (cursor !== undefined)
      }

      transaction<T>(fn: () => Promise<T>, transactionConfig?: TransactionOptions): Promise<T> {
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
function driverError(error: unknown): { code: string; constraint?: string; where?: unknown } | undefined {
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
  return (error) => {
    if (error instanceof InvalidCursorError) return new BadRequestException(error.message)
    if (error instanceof StaleRowError) {
      return new ConflictException('Someone else changed this since you read it. Read it again.')
    }
    const cause = driverError(error)
    // A transaction that lost to a concurrent one, after the retries that were asked for.
    if (cause && REFUSED.has(cause.code)) {
      return new ConflictException('Another request changed the same data at the same time. Try again.')
    }
    // 57014 query_canceled (a statement timeout), 55P03 lock_not_available (a lock timeout, NOWAIT).
    if (cause?.code === '57014' || cause?.code === '55P03') {
      return new ServiceUnavailableException('The database is busy. Try again.')
    }
    if (cause && inParameter(cause)) {
      const refused = new BadRequestException('A value is too large, or not of the form that is needed')
      suspicious.add(refused)
      return refused
    }
    // PostgreSQL: 23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation,
    // 23P01 exclusion_violation.
    if (!cause || !['23505', '23503', '23514', '23P01'].includes(cause.code)) return undefined
    // Its own entries: a constraint may be named `constructor`.
    const own =
      cause.constraint !== undefined && Object.hasOwn(constraints, cause.constraint)
        ? constraints[cause.constraint]
        : undefined
    if (typeof own === 'function') return own(error)
    if (typeof own === 'string') return new ConflictException(own)
    // A check that nobody named here is one that the application should have made itself.
    if (cause.code === '23514') return undefined
    return new ConflictException(
      cause.code === '23505'
        ? 'A row with these values already exists'
        : cause.code === '23P01'
          ? 'These values conflict with those of another row'
          : 'The row refers to a row that does not exist, or other rows still refer to it',
    )
  }
}

export interface QueryLoggerOptions {
  /** Also write the parameters. Off by default: they hold what users typed. */
  params?: boolean
}

/**
 * A value for Drizzle's `logger` option that writes every query to Hino's `Logger`, at debug
 * level: `drizzle(url, { relations, logger: queryLogger() })`. Call it in the function given
 * to `defineDatabase`, which runs in an injection context. Drizzle calls a logger before the
 * query runs, so there is no duration: for slow queries, see the guide.
 */
export function queryLogger(options: QueryLoggerOptions = {}): {
  logQuery(query: string, params: unknown[]): void
} {
  const logger = inject(Logger)
  return {
    logQuery(query, params) {
      logger.debug(
        'query',
        options.params ? { sql: query, params: params as LogFields[string] } : { sql: query },
      )
    },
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
  const { migrations } = options
  const migrate = migrations
    ? ((await import(/* @vite-ignore */ `${PGLITE}/migrator`)) as PgliteMigrator).migrate
    : undefined

  class MemoryDatabase
    extends (Database as Class<DatabaseService<AnyRelations>>)
    implements OnApplicationBootstrap
  {
    async onApplicationBootstrap(): Promise<void> {
      if (migrate && migrations) await migrate(this.root as never, { migrationsFolder: migrations })
    }
  }
  connections.set(MemoryDatabase, () => drizzle({ relations: info.relations }))
  return { provide: Database, useClass: MemoryDatabase as never }
}

/** @deprecated Its name is `memoryDatabase` now, because it is not for tests alone. */
export const testDatabase = memoryDatabase

/** @deprecated Its name is `MemoryDatabaseOptions` now. */
export type TestDatabaseOptions = MemoryDatabaseOptions
