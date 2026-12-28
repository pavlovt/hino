// The repository layer itself, for each database: transactions without a `tx` argument, and the base class
// for the services of one table. What differs from one database to the other is a `Dialect`.
// The types inside are PostgreSQL's. Those of SQLite's builders have the same methods, where they are used here.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import {
  Column as AnyColumn,
  type AnyRelations,
  and,
  eq,
  getTableName,
  is,
  SQL,
  type SQLWrapper,
  sql,
  type Table,
} from 'drizzle-orm'
import type { getTableConfig, LockStrength, PgTable, PgTransactionConfig } from 'drizzle-orm/pg-core'
import { background, invocation } from '../background.js'
import { Injectable } from '../di/decorators.js'
import { inject, keepInjectionContext } from '../di/inject.js'
import { bare, forLog } from '../error-for-log.js'
import { NotFoundException } from '../http/exceptions.js'
import { type LogFields, Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import { needsNoClosing } from '../on-demand.js'
import { repeat } from '../resilience/repeat.js'
import { type DatabaseName, type Enlist, enlisting } from './enlist.js'
import { completeFilter } from './filter.js'
import type { DatabaseOptions, DatabaseService, Db, ReadOptions, TransactionOptions } from './index.js'
import type {
  BatchOptions,
  Key,
  LazyPage,
  NumberedPage,
  NumberedPageOptions,
  OrderExpression,
  Page,
  PageOptions,
} from './types.js'

/** What a database does in its own way. */
export interface Dialect {
  /** For an error that says what the database has done. */
  readonly name: DatabaseName
  tableConfig(table: Table): Pick<ReturnType<typeof getTableConfig>, 'columns' | 'primaryKeys'>
  /** Told of each connection before it is used. Throws for one that the layer cannot work with. */
  connected?(root: Db<any>, logger: Logger, options: object): void
  /** `kept` is false where each request has a connection of its own. */
  health(root: Db<any>, kept: boolean): Promise<unknown>
  /** What Drizzle is given of the options of `transaction()`, without `retry`. */
  transaction(options: object): PgTransactionConfig | undefined
  /** Whether the transaction lost to another one, so that it can be run again. */
  isRefused(error: unknown): boolean
  /** The first row of `query`, which others cannot change until the transaction has ended. */
  locked(query: LockedQuery, strength: LockStrength): Promise<unknown>
  /** `count(*)` as a number. */
  readonly count: SQL<number>
  /** Runs an update or a delete, and says how many rows it wrote. */
  changed(db: Db<any>, write: CountedWrite): Promise<number>
  /** Whether a `Date` of this column holds less than the database, so that a cursor needs its text. */
  hasText(sqlType: string): boolean
  /** Whether the driver can send a value of a cursor that is of its column's type. */
  fits(value: unknown): boolean
  /** Whether NULL is sorted as the smallest value. */
  readonly nullIsLowest: boolean
  /** The types that an expression can order a page by. */
  readonly orderTypes: Readonly<Partial<Record<OrderExpression<any, any>['type'], OrderType>>>
}

/** How an expression of one type is compared, and how its value gets into a cursor and out of it again. */
export interface OrderType {
  /** The expression as this type. What a page is sorted by is what is compared, so it is always converted. */
  as(expression: SQLWrapper): SQL
  /** The converted expression as the cursor has it: nothing of the value is lost. */
  read(converted: SQL): SQL
  /** The value of a cursor as this type again. */
  bound(value: unknown): SQL
  /** Whether the value of a cursor is one that `bound` can convert. */
  fits(value: unknown): boolean
}

export interface LockedQuery extends PromiseLike<unknown[]> {
  for(strength: LockStrength): PromiseLike<unknown[]>
}
export interface CountedWrite {
  returning(fields: Record<string, SQL.Aliased>): unknown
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
   * query of this scope, which is inside the savepoint for the database. A rollback may undo it too.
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
function checkSavepoints(scope: TransactionScope<any>, database: string): void {
  if (scope.inside.size > 0) {
    throw new Error(
      'hino: a transaction() inside this one still runs, so only a part of its work would be committed. Await it.',
    )
  }
  if (scope.mixed) {
    throw new Error(
      'hino: a transaction() inside this one was rolled back while another one, or a query of this one, ran ' +
        `beside it. ${database} may have undone that work too. Run them one after the other.`,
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
export const defined = new WeakMap<object, { relations: AnyRelations }>()
/** A connection for a subclass, in the place of the application's `connect`. */
export const connections = new WeakMap<object, () => unknown>()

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

/** `scope` is the table, the order and its direction: a cursor of one is none of another. */
const signed = (payload: string, secret: string, scope: string): string =>
  `${payload}.${createHmac('sha256', secret).update(`${scope}\n${payload}`).digest('base64url')}`

/** The cursor without its signature, which has to be the one of this secret and scope. */
function verified(cursor: string, secret: string, scope: string): string {
  const payload = cursor.split('.', 1)[0]!
  // The whole text, so that nothing may stand behind the signature.
  const given = Buffer.from(cursor)
  const expected = Buffer.from(signed(payload, secret, scope))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new InvalidCursorError()
  return payload
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const INT64 = BigInt(2) ** BigInt(63)
export const isInt64 = (value: bigint) => value >= -INT64 && value < INT64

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
function fitsColumn(
  column: { dataType: string; dimensions?: number; getSQLType(): string },
  value: unknown,
): boolean {
  // A cursor holds no array: decodeCursor() refuses one.
  if (column.dimensions) return false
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
  if (kind === 'object') {
    if (detail === 'date') return value instanceof Date && !Number.isNaN(value.getTime())
    // A cursor is JSON, which has no bytes.
    if (detail === 'buffer') return false
    if (value === null) return detail === 'json'
    // What is written as `$date` and so on is no JSON.
    const isPlain = typeof value !== 'bigint' && !(value instanceof Date)
    return isPlain && (typeof value !== 'number' || Number.isFinite(value))
  }
  if (kind !== 'string') return true
  if (typeof value !== 'string') return false
  if (detail === 'uuid') return UUID.test(value)
  if (int64) return /^-?\d{1,19}$/.test(value) && isInt64(BigInt(value))
  if (detail === 'date') return isDate(value)
  if (detail === 'numeric') {
    if (!/^(?:-?\d+(?:\.\d+)?|NaN|-?Infinity)$/.test(value)) return false
    // The most digits that PostgreSQL can hold, in front of the point and behind it.
    const [whole = '', part = ''] = value.split('.')
    return whole.replace(/^-?0*/, '').length <= 131_072 && part.length <= 16_383
  }
  // A string that the driver cannot send: PostgreSQL has no NUL in text.
  return !value.includes('\0')
}

/** The name of the extra column in which `paginate` reads a timestamp as the database writes it. */
const EXACT = '__cursor'
/** PostgreSQL's text for a timestamp, and the ISO form of a `Date`. A zone is less than 16 hours away. */
const TIMESTAMP_TEXT =
  /^(\d{4,6})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(\.\d{1,6})?(Z|[+-](?:0\d|1[0-5])(?::?[0-5]\d|:[0-5]\d:[0-5]\d)?)?( BC)?$/

const DAY = 86_400
/** The seconds from the year 0 to a time of the calendar that PostgreSQL counts in, also for years before it. */
function secondsAt(year: number, month: number, day: number, second = 0): number {
  // A year that begins in March, so that a leap day is its last one.
  const from = month > 2 ? year : year - 1
  const days =
    365 * from +
    Math.floor(from / 4) -
    Math.floor(from / 100) +
    Math.floor(from / 400) +
    Math.floor((153 * ((month + 9) % 12) + 2) / 5) +
    day
  return days * DAY + second
}
/** What PostgreSQL can hold: from 24 November 4714 BC, and before the year 294277. */
const FIRST_SECOND = secondsAt(-4713, 11, 24)
const END_SECOND = secondsAt(294_277, 1, 1)

/**
 * A timestamp as {@link TIMESTAMP_TEXT} has it, of a day and a time that there are and that the database can
 * hold. The cast of it is in the SQL, where `databaseErrors()` cannot tell a bad cursor from a bad query. So
 * what is refused there has to be refused here.
 */
function isTimestamp(text: string, zoned: boolean): boolean {
  if (/^-?infinity$/.test(text)) return true
  const parts = TIMESTAMP_TEXT.exec(text)
  if (!parts) return false
  const [year, month, day, hour, minute, second, part = 0] = parts
    .slice(1, 8)
    .map((of) => Number(of ?? 0)) as [number, number, number, number, number, number, number]
  const [zone, christ] = parts.slice(8)
  const beforeChrist = christ !== undefined
  if (minute > 59 || second > 60 || !isDay(year, month, day, beforeChrist)) return false
  // 24:00:00 is the end of a day, and second 60 a leap second. Nothing of the day comes after them.
  const time = hour * 3600 + minute * 60 + second
  if (hour > 24 || time + part > DAY) return false
  // A type without a zone does not look at the one in the text.
  const [hours = 0, minutes = 0, seconds = 0] = (zoned && zone?.match(/\d\d/g)?.map(Number)) || []
  const away = (hours * 3600 + minutes * 60 + seconds) * (zone?.startsWith('-') ? -1 : 1)
  const moment = secondsAt(beforeChrist ? 1 - year : year, month, day, time) - away
  // Without a zone it is in that of the connection, which is not known here. The database always writes one.
  const unknown = zoned && zone === undefined ? 16 * 3600 : 0
  return moment - unknown >= FIRST_SECOND && moment + unknown < END_SECOND
}

/** A `date` as PostgreSQL writes it: also `infinity`, a year before Christ, and one of more than four digits. */
function isDate(text: string): boolean {
  if (/^-?infinity$/.test(text)) return true
  const parts = /^(\d{4,7})-(\d\d)-(\d\d)( BC)?$/.exec(text)
  if (!parts) return false
  const [year, month, day] = parts.slice(1, 4).map(Number) as [number, number, number]
  const beforeChrist = parts[4] !== undefined
  if (!isDay(year, month, day, beforeChrist)) return false
  // Its last year is far beyond that of a timestamp.
  return beforeChrist ? secondsAt(1 - year, month, day) >= FIRST_SECOND : year <= 5_874_897
}

const FLOAT = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/

/** Whether a text is one of a float: PostgreSQL refuses one that is too large, or so small that it would be 0. */
function isFloat(text: string, round: (value: number) => number): boolean {
  if (/^(?:NaN|-?Infinity)$/.test(text)) return true
  const value = round(Number(text))
  return FLOAT.test(text) && Number.isFinite(value) && (value !== 0 || !/[1-9]/.test(text.split('e')[0]!))
}

const like = (dataType: string, sqlType = '') => {
  const column = { dataType, getSQLType: () => sqlType }
  return (value: unknown) => fitsColumn(column, value)
}
const isText = like('string')
export const isInt64Text = like('string int64', 'bigint')
const texts =
  (check: (text: string) => boolean) =>
  (value: unknown): boolean =>
    typeof value === 'string' && check(value)

/** What is a value of each type of {@link OrderExpression} on PostgreSQL, as its text. */
export const textFits: Record<OrderExpression<any, any>['type'], (value: unknown) => boolean> = {
  text: isText,
  integer: texts((text) => /^-?\d{1,10}$/.test(text) && Number(text) >= -(2 ** 31) && Number(text) < 2 ** 31),
  bigint: isInt64Text,
  numeric: like('string numeric'),
  real: texts((text) => isFloat(text, Math.fround)),
  'double precision': texts((text) => isFloat(text, Number)),
  boolean: texts((text) => text === 'true' || text === 'false'),
  // With the time that a day begins with it is a timestamp.
  date: texts(
    (text) =>
      /^-?infinity$/.test(text) ||
      (/^[\d-]+(?: BC)?$/.test(text) && isTimestamp(text.replace(/(?= BC)|$/, ' 00:00:00'), false)),
  ),
  timestamp: texts((text) => isTimestamp(text, false)),
  timestamptz: texts((text) => isTimestamp(text, true)),
  uuid: like('string uuid'),
}

/** It may come from a request that nobody has checked, and another word would sort the other way or not at all. */
function checkDirection(method: string, direction: unknown): void {
  if (direction === undefined || direction === 'asc' || direction === 'desc') return
  throw new Error(`hino: ${method}(): \`direction\` is 'asc' or 'desc', not ${JSON.stringify(direction)}.`)
}

/** Each call gives another value, so the next page would be one of another order. */
const RANDOM = /\b(?:random|randomblob|gen_random_uuid|clock_timestamp)\s*\(/i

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

/** {@link DatabaseService} and the base class. The entry of each database gives it its types. */
export function define<R extends AnyRelations>(
  dialect: Dialect,
  relations: R,
  connect: () => Db<R>,
  options: DatabaseOptions<R>,
): { Database: Class<DatabaseService<R>>; Repository: never } {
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
      checkSavepoints(scope, dialect.name)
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
      enlisting.set(this, { enlist, on: dialect.name })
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
      dialect.connected?.(root, this.#logger, options)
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
      await dialect.health(this.root, this.#kept)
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
      const options = dialect.transaction(rest)
      const outer = current()
      if (outer) return savepoint(outer, fn, options)
      const { scope, result } = await repeat(
        async () => {
          // New for each attempt: the callbacks and the rows of one that failed are dropped with it.
          const scope = scopeIn<R>(undefined)
          return { scope, result: await this.root.transaction((tx) => within(scope, tx, fn), options) }
        },
        {
          attempts: retry + 1,
          // Two transactions that failed on each other must not meet again at the same moment.
          backoff: 20,
          maxBackoff: 500,
          when: dialect.isRefused,
        },
      )
      for (const hook of scope.hooks) await this.#afterCommit(hook)
      return result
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
    const entry = (relations as Record<string, { table: Table } | undefined>)[name]
    if (!entry) {
      throw new Error(
        `hino: Repository('${name}'): there is no "${name}" in the relations given to defineDatabase. ` +
          `Known: ${Object.keys(relations).join(', ')}.`,
      )
    }
    const table = entry.table
    const tableName = getTableName(table)
    const config = dialect.tableConfig(table)
    type Column = (typeof config.columns)[number]
    // Without a prototype, and without what else a table has: `toString` and `getSQL` name no column.
    const columns: Record<string, Column> = Object.assign(
      Object.create(null),
      Object.fromEntries(Object.entries(table).filter(([, value]) => is(value, AnyColumn))),
    )
    // The real primary key, as the property names of the table. Columns are matched by their
    // name in the database: the objects in a `primaryKey({ columns })` are not the table's own.
    const propertyOf = new Map(Object.entries(columns).map(([property, column]) => [column.name, property]))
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
      if (column === undefined) {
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
    /** A value of a cursor. Drizzle makes NULL of a `null`, and here it is the `null` of JSON, which is a value. */
    const bound = (of: Column, value: unknown): SQL =>
      value === null ? sql`cast('null' as ${sql.raw(of.getSQLType())})` : sql`${sql.param(value, of)}`
    const fits = (of: Column, value: unknown) => fitsColumn(of, value) && dialect.fits(value)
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
      findMany(config?: object): Promise<any[]> & SQLWrapper & { toSQL(): { sql: string; params: unknown[] } }
      findFirst(config?: object): Promise<any>
    }

    type AnyPageOptions = Omit<PageOptions<R, Key<R>>, 'total'> & { total?: boolean | 'lazy' }
    const secretOf = (page: AnyPageOptions): string | undefined => {
      const { secret } = page
      if ('secret' in page && (typeof secret !== 'string' || secret === '')) {
        throw new Error(
          'hino: paginate(): `secret` is empty or not a text, which would leave the cursors unsigned. ' +
            'Give the secret, or leave the option out.',
        )
      }
      return secret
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
        return dialect.locked(
          this.db
            .select()
            .from(table as PgTable)
            .where(where),
          readOptions.lock,
        )
      }

      async getById(id: unknown, readOptions?: ReadOptions) {
        const row: unknown = await this.findById(id, readOptions)
        if (row === undefined) {
          throw missing(`with ${composite ? JSON.stringify(id) : `${keys[0]} ${String(id)}`}`)
        }
        return row
      }

      async count(where?: object) {
        if (where === undefined) return this.db.$count(table as PgTable)
        // The filter is Drizzle's own, so the rows are counted the way findMany finds them,
        // and in the database: the query is the subquery of a `count(*)`.
        const matching = this.query.findMany({ where, columns: {}, extras: { one } })
        const [row] = await this.db.select({ n: dialect.count }).from(sql`(${matching.getSQL()}) as matching`)
        return row?.n ?? 0
      }

      async exists(where?: object) {
        const row: unknown = await this.query.findFirst({ ...filtered(where), columns: {}, extras: { one } })
        return row !== undefined
      }

      async insert(values: object) {
        const [row] = await this.db
          .insert(table as PgTable)
          .values(values as never)
          .returning()
        return row
      }

      async insertMany(values: object[]) {
        if (values.length === 0) return []
        return this.db
          .insert(table as PgTable)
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
          .update(table as PgTable)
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

      updateMany(where: unknown, patch: object) {
        const write = this.db
          .update(table as PgTable)
          .set(bumped(patch) as never)
          .where(this.#matching(where, 'updateMany'))
        return dialect.changed(this.db, write)
      }

      async upsert(values: object, upsertOptions: { target?: string | string[]; set?: object } = {}) {
        const target = [upsertOptions.target ?? keys].flat()
        // A unique column named `id` without a primary key works without `target`, so the columns decide.
        const missing = target.find((key) => columns[key] === undefined)
        if (missing !== undefined || target.length === 0) {
          throw new Error(
            upsertOptions.target === undefined && !hasKey
              ? `hino: upsert(): ${tableName} has no primary key. Give \`target\`: the columns of a unique constraint.`
              : `hino: upsert(): ${missing === undefined ? '`target` names no column' : `${tableName} has no column ${missing}`}. ` +
                  'Give `target` the columns of a unique constraint.',
          )
        }
        const [row] = await this.db
          .insert(table as PgTable)
          .values(values as never)
          .onConflictDoUpdate({
            target: target.map((key) => columns[key]!) as never,
            set: bumped(upsertOptions.set ?? values) as never,
          })
          .returning()
        return row
      }

      async delete(id: unknown) {
        const rows = (await this.db
          .delete(table as PgTable)
          .where(byId(id))
          .returning()) as unknown[]
        return rows[0]
      }

      deleteMany(where: unknown) {
        return dialect.changed(
          this.db,
          this.db.delete(table as PgTable).where(this.#matching(where, 'deleteMany')),
        )
      }

      async paginate(page: AnyPageOptions): Promise<Page<unknown> | LazyPage<unknown>> {
        checkDirection('paginate', page.direction)
        if (!hasKey) throw new Error(`hino: ${tableName} has no primary key, so it cannot be paged by key.`)
        if (composite) {
          throw new Error(
            `hino: paginate() needs a primary key of one column; ${tableName} has ${keys.length}.`,
          )
        }
        if (!Number.isInteger(page.limit) || page.limit < 0) {
          throw new Error('hino: paginate(): `limit` is a whole number from 0.')
        }
        const key = keys[0]!
        if (typeof page.orderBy === 'object' && page.orderBy !== null) {
          return this.#byExpression(page, page.orderBy as OrderExpression<R, Key<R>>, key)
        }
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
        const exact = dialect.hasText(sqlType)
        const zoned = /with time zone/i.test(sqlType)
        const secret = secretOf(page)
        const scope = JSON.stringify([tableName, order, direction])
        const filters: unknown[] = page.where === undefined ? [] : [page.where]
        if (page.cursor !== undefined) {
          const cursor = secret === undefined ? page.cursor : verified(page.cursor, secret, scope)
          const values = decodeCursor(cursor, order === key ? 1 : 2)
          let value = values[0]
          if (exact) {
            // A cursor from before 0.21.1 holds the date.
            if (value instanceof Date && !Number.isNaN(value.getTime())) value = value.toISOString()
            if (typeof value !== 'string' || !isTimestamp(value, zoned)) throw new InvalidCursorError()
          } else if (!fits(column, value)) {
            throw new InvalidCursorError()
          }
          if (order !== key && !fits(columns[key]!, values[1])) throw new InvalidCursorError()
          // Rows after the last one, as one comparison of (order, key) and not as `a > x OR (a = x AND key > y)`:
          // an index is entered at the first of them, where it reads every row before them for the OR.
          filters.push({
            RAW: (aliased: Record<string, Column>) => {
              const from = exact ? sql`${value}::${sql.raw(sqlType)}` : bound(aliased[order]!, value)
              const sign = sql.raw(direction === 'asc' ? '>' : '<')
              return order === key
                ? sql`${aliased[key]} ${sign} ${from}`
                : sql`(${aliased[order]}, ${aliased[key]}) ${sign} (${from}, ${bound(aliased[key]!, values[1])})`
            },
          })
        }
        if (page.limit === 0) return this.#paged(page, [], null)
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
        return this.#paged(
          page,
          items,
          next === null || secret === undefined ? next : signed(next, secret, scope),
        )
      }

      async #paged(
        { total, where }: { total?: boolean | 'lazy'; where?: unknown },
        items: unknown[],
        nextCursor: string | null,
      ): Promise<Page<unknown> | LazyPage<unknown>> {
        const count = () => this.count(where as object | undefined)
        if (total === 'lazy') return { items, nextCursor, total: count }
        return total ? { items, nextCursor, total: await count() } : { items, nextCursor }
      }

      /** `paginate()` by an expression. NULL has its place here: nothing says that there is none. */
      async #byExpression(
        page: AnyPageOptions,
        { type, expression }: OrderExpression<R, Key<R>>,
        key: string,
      ): Promise<Page<unknown> | LazyPage<unknown>> {
        const known = Object.hasOwn(dialect.orderTypes, type) ? dialect.orderTypes[type] : undefined
        if (!known) {
          throw new Error(
            `hino: paginate(): \`type\` of \`orderBy\` is ${String(type)}. On ${dialect.name} it is one of ` +
              `${Object.keys(dialect.orderTypes).join(', ')}.`,
          )
        }
        if (typeof expression !== 'function') {
          throw new Error(
            'hino: paginate(): `expression` of `orderBy` is a function that gets the table and returns SQL.',
          )
        }
        const converted = (aliased: unknown): SQL => {
          const given: unknown = expression(aliased as never)
          if (is(given, SQL) || is(given, AnyColumn)) return known.as(given)
          throw new Error(
            'hino: paginate(): `expression` of `orderBy` has to return a piece of SQL or a column, without `.as()`.',
          )
        }
        // The SQL and its parameters are the name of the order: a cursor of another one is refused.
        const plain = this.query.findMany({ columns: {}, extras: { [EXACT]: converted } }).toSQL()
        if (RANDOM.test(plain.sql)) {
          throw new Error(
            'hino: paginate(): the expression of `orderBy` has another value at each call, so there is no next page.',
          )
        }
        const order = createHash('sha256')
          .update(
            JSON.stringify([plain.sql, plain.params], (_, value: unknown) =>
              typeof value === 'bigint' ? `${value}n` : value,
            ),
          )
          .digest('base64url')
          .slice(0, 16)
        const secret = secretOf(page)
        const direction = page.direction ?? 'asc'
        const scope = JSON.stringify([tableName, 'expression', order, direction])
        const ascending = direction === 'asc'
        const nullsLast = ascending !== dialect.nullIsLowest
        const filters: unknown[] = page.where === undefined ? [] : [page.where]
        if (page.cursor !== undefined) {
          const cursor = secret === undefined ? page.cursor : verified(page.cursor, secret, scope)
          const [from, value, last] = decodeCursor(cursor, 3)
          if (from !== order || !(value === null || known.fits(value)) || !fits(columns[key]!, last)) {
            throw new InvalidCursorError()
          }
          filters.push({
            RAW: (aliased: Record<string, Column>) => {
              const own = converted(aliased)
              const sign = sql.raw(ascending ? '>' : '<')
              const id = bound(aliased[key]!, last)
              if (value === null) {
                const rest = sql`(${own} is null and ${aliased[key]} ${sign} ${id})`
                return nullsLast ? rest : sql`(${rest} or ${own} is not null)`
              }
              const after = sql`(${own}, ${aliased[key]}) ${sign} (${known.bound(value)}, ${id})`
              return nullsLast ? sql`(${after} or ${own} is null)` : after
            },
          })
        }
        if (page.limit === 0) return this.#paged(page, [], null)
        const rows = (await this.query.findMany({
          ...filtered(filters.length > 1 ? { AND: filters } : filters[0]),
          extras: { [EXACT]: (aliased: unknown) => known.read(converted(aliased)) },
          orderBy: (aliased: Record<string, Column>) => {
            const way = sql.raw(ascending ? 'asc' : 'desc')
            return [sql`${converted(aliased)} ${way}`, sql`${aliased[key]} ${way}`]
          },
          limit: page.limit + 1,
        })) as Record<string, unknown>[]
        const items = rows.slice(0, page.limit)
        const last = items.at(-1)
        const next = rows.length > page.limit && last ? encodeCursor([order, last[EXACT], last[key]]) : null
        for (const item of items) delete item[EXACT]
        return this.#paged(
          page,
          items,
          next === null || secret === undefined ? next : signed(next, secret, scope),
        )
      }

      async paginateByOffset(options: NumberedPageOptions<R, Key<R>>): Promise<NumberedPage<unknown>> {
        checkDirection('paginateByOffset', options.direction)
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
