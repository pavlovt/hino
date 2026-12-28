// Lists by cursor, as SCHEMA.md describes them, where `paginate()` of Hino does not fit: see FOUND.md.
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm'
import { BadRequestException } from 'hinojs'
import { isId } from './errors.js'

export interface PageArgs {
  /** How many, 0 to 100. With 0 the database is asked for `total` only. */
  first: number
  after?: string | null | undefined
}

export interface Page<T> {
  items: T[]
  /** Give it as `after` for the next page. Null at the end. */
  next: string | null
  /** Counts in the database, each time it is called. */
  total(): Promise<number>
}

/** What a list is sorted by. The id breaks ties, in the same direction. */
export interface Order<T> {
  /** Goes into the cursor: one of another order is refused. */
  name: string
  direction: 'asc' | 'desc'
  type: 'timestamptz' | 'float8'
  value(row: T): Date | number
}

const MOST = 100

const encode = (values: [name: string, value: string | number, id: string]) =>
  Buffer.from(JSON.stringify(values)).toString('base64url')

function decode<T>(cursor: string, { name, type }: Order<T>): { value: string | number; id: string } {
  let values: unknown
  try {
    values = JSON.parse(Buffer.from(cursor, 'base64url').toString())
  } catch {}
  if (Array.isArray(values) && values.length === 3) {
    const [of, value, id] = values as unknown[]
    const fits =
      type === 'float8'
        ? typeof value === 'number'
        : typeof value === 'string' &&
          /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) &&
          !Number.isNaN(Date.parse(value))
    if (of === name && fits && typeof id === 'string' && isId(id))
      return { value: value as string | number, id }
  }
  throw new BadRequestException('The cursor is not one of this list')
}

/** `sort` and `id` of the rows behind the cursor. Without a cursor, every row. */
export type After = (sort: SQLWrapper, id: SQLWrapper) => SQL

export function after<T>(cursor: string | null | undefined, order: Order<T>): After {
  if (cursor == null) return () => sql`true`
  const { value, id } = decode(cursor, order)
  const than = sql.raw(order.direction === 'asc' ? '>' : '<')
  return (sort, key) => sql`(${sort}, ${key}) ${than} (${value}::${sql.raw(order.type)}, ${id}::uuid)`
}

export function checkFirst(first: number) {
  if (!Number.isInteger(first) || first < 0 || first > MOST) {
    throw new BadRequestException(`'first' must be from 0 to ${MOST}`)
  }
}

/** The page of `rows`, of which one more than `first` was read. */
export function cut<T extends { id: string }>(
  rows: T[],
  first: number,
  order: Order<T>,
  total: () => Promise<number>,
): Page<T> {
  const items = rows.slice(0, first)
  const last = items.at(-1)
  if (!last || rows.length <= first) return { items, next: null, total }
  const value = order.value(last)
  return {
    items,
    total,
    next: encode([order.name, value instanceof Date ? value.toISOString() : value, last.id]),
  }
}

export async function page<T extends { id: string }>(
  args: PageArgs,
  order: Order<T>,
  read: (after: After, limit: number) => Promise<T[]>,
  total: () => Promise<number>,
): Promise<Page<T>> {
  checkFirst(args.first)
  const behind = after(args.after, order)
  return cut(args.first === 0 ? [] : await read(behind, args.first + 1), args.first, order, total)
}

/** `rows` under the key of each. A key without rows is not in the map. */
export function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const row of rows) {
    const group = groups.get(key(row))
    if (group) group.push(row)
    else groups.set(key(row), [row])
  }
  return groups
}

/** For `ilike`: what somebody typed, anywhere in the text. `%` and `_` stand for themselves. */
export const containing = (typed: string) => `%${typed.replace(/[\\%_]/g, '\\$&')}%`
