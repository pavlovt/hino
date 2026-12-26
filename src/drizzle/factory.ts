// Rows for tests: factories typed from the Drizzle table, and assertions on what a table holds.
// A module of its own, so that `hinojs/testing` does not need Drizzle.
import { AssertionError } from 'node:assert'
import {
  and,
  type Column,
  eq,
  getColumns,
  type InferInsertModel,
  type InferSelectModel,
  isNull,
  sql,
  type Table,
} from 'drizzle-orm'

/** A Drizzle connection or transaction: `app.get(Database).db`. */
export interface Connection {
  insert(table: never): unknown
  select(): unknown
}

/** The columns and values that a row is looked up by. `null` is `IS NULL`. */
export type Match<T extends Table> = { [K in keyof InferSelectModel<T>]?: InferSelectModel<T>[K] }

export interface Factory<T extends Table> {
  /** A row to insert, with the defaults and then `overrides`. Nothing is written. */
  make(overrides?: Partial<InferInsertModel<T>>): InferInsertModel<T>
  /** Inserts what `make()` gives, and returns the row as the database has it. */
  create(db: Connection, overrides?: Partial<InferInsertModel<T>>): Promise<InferSelectModel<T>>
}

/**
 * `factory(users, (n) => ({ email: `user${n}@example.com`, name: `User ${n}` }))`.
 * `n` counts the rows that this factory has made, from 1: what a unique column is built from.
 */
export function factory<T extends Table, const D extends InferInsertModel<T>>(
  table: T,
  // `const D` keeps the literal of an enum column; the `Record` refuses what is not a column.
  defaults: (n: number) => D & Record<Exclude<keyof D, keyof InferInsertModel<T>>, never>,
): Factory<T> {
  let made = 0
  const make = (overrides?: Partial<InferInsertModel<T>>): InferInsertModel<T> =>
    ({
      ...(defaults(++made) as object),
      ...(overrides as object),
    }) as InferInsertModel<T>
  return {
    make,
    async create(db, overrides) {
      const insert = db.insert(table as never) as {
        values(row: unknown): { returning(): Promise<unknown[]> }
      }
      const [row] = await insert.values(make(overrides)).returning()
      return row as InferSelectModel<T>
    },
  }
}

/** At most two of the rows that match: enough to tell none, one and several apart. */
async function find<T extends Table>(db: Connection, table: T, match: Match<T>): Promise<unknown[]> {
  const columns = getColumns(table) as Record<string, Column>
  const conditions = Object.entries(match).map(([key, value]) => {
    // A condition that is left out would let the assertion pass for any row.
    if (!Object.hasOwn(columns, key)) throw new Error(`hino: the table has no column "${key}".`)
    if (value === undefined) {
      throw new Error(`hino: "${key}" is undefined. Give a value, or null for a column without one.`)
    }
    const column = columns[key]!
    if (value === null) return isNull(column)
    // PostgreSQL has no equality for `json`; as `jsonb` two documents are compared by what they hold.
    if (column.getSQLType() === 'json') return sql`${column}::jsonb = ${JSON.stringify(value)}::jsonb`
    return eq(column, value)
  })
  const select = db.select() as {
    from(table: unknown): { where(condition: unknown): { limit(count: number): Promise<unknown[]> } }
  }
  return select
    .from(table)
    .where(and(...conditions))
    .limit(2)
}

const shown = (match: object) =>
  JSON.stringify(match, (_key, value) => (typeof value === 'bigint' ? `${value}n` : value))

/** The one row that matches. Throws when there is none, or more than one. */
export async function assertRow<T extends Table>(
  db: Connection,
  table: T,
  match: Match<T>,
): Promise<InferSelectModel<T>> {
  const rows = await find(db, table, match)
  if (rows.length === 1) return rows[0] as InferSelectModel<T>
  throw new AssertionError({
    message: `Expected one row that matches ${shown(match)}, found ${rows.length === 0 ? 'none' : 'more than one'}.`,
    actual: rows,
    stackStartFn: assertRow,
  })
}

/** Throws when a row matches. With `{}`, when the table has any row. */
export async function assertNoRow<T extends Table>(db: Connection, table: T, match: Match<T>): Promise<void> {
  const rows = await find(db, table, match)
  if (rows.length === 0) return
  throw new AssertionError({
    message: `Expected no row that matches ${shown(match)}, found one.`,
    actual: rows[0],
    stackStartFn: assertNoRow,
  })
}
