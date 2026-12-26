// Drizzle leaves a condition of a filter out, without a word, when it finds nothing in it. For a
// read that is a way to write an optional filter. For a write it is more rows than were meant.
import { type AnyRelations, is, Placeholder } from 'drizzle-orm'

/** Drizzle's mark for "leave this condition out". By its key: not every version exports it. */
const EMPTY = Symbol.for('drizzle:EmptyFilter')

/** Of a table in `relations`: its columns by property, and the table that each relation leads to. */
interface Entry {
  readonly table: object
  readonly relations: Readonly<Record<string, { readonly targetTableName: string } | undefined>>
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/**
 * The filter, for a write to `table`, with nothing in it that Drizzle would leave out: `refuse` is
 * called with the reason when there is, and throws. As `relationsFilterToSQL` of drizzle-orm
 * 1.0.0-rc.6 reads a filter. What it makes of a `RAW` function is known only when it calls it, so
 * those are wrapped.
 */
export function completeFilter(
  relations: AnyRelations,
  table: string,
  filter: unknown,
  refuse: (reason: string) => never,
): object {
  const entries = relations as unknown as Record<string, Entry>

  const leaves = (at: string, value: unknown): void => {
    if (value === undefined) refuse(`${at} is undefined`)
    if (value === EMPTY) refuse(`${at} is EmptyFilter`)
  }
  const inList = (at: string, value: unknown, check: (at: string, item: unknown) => unknown): unknown =>
    // Drizzle throws for what is no list, and for an empty one.
    Array.isArray(value) ? value.map((item, index) => check(`${at}[${index}]`, item)) : value

  /** What is asked of one column. */
  const column = (at: string, value: unknown): unknown => {
    leaves(at, value)
    if (!isObject(value) || is(value, Placeholder)) return value
    const conditions = Object.entries(value)
    if (conditions.length === 0) {
      const plain = [Object.prototype, null].includes(Object.getPrototypeOf(value))
      refuse(plain ? `${at} is an empty object` : `${at} is a value that needs an operator: { eq: value }`)
    }
    return Object.fromEntries(
      conditions.map(([key, inner]) => {
        const where = `${at}.${key}`
        leaves(where, inner)
        if (key === 'NOT') return [key, column(where, inner)]
        if (key === 'OR' || key === 'AND') return [key, inList(where, inner, column)]
        if ((key === 'isNull' || key === 'isNotNull') && !inner) {
          refuse(
            `${where} is ${String(inner)}; the opposite is { ${key === 'isNull' ? 'isNotNull' : 'isNull'}: true }`,
          )
        }
        return [key, inner]
      }),
    )
  }

  const rows = (entry: Entry, at: string, value: unknown): object => {
    leaves(at, value)
    if (!isObject(value)) return refuse(`${at} is ${JSON.stringify(value)}`)
    const conditions = Object.entries(value)
    if (conditions.length === 0) refuse(`${at} is an empty object`)
    return Object.fromEntries(
      conditions.map(([key, inner]) => {
        const where = `${at}.${key}`
        leaves(where, inner)
        if (key === 'NOT') return [key, rows(entry, where, inner)]
        if (key === 'OR' || key === 'AND') {
          return [key, inList(where, inner, (each, item) => rows(entry, each, item))]
        }
        if (key === 'RAW') {
          if (typeof inner !== 'function') return [key, inner]
          return [
            key,
            (...args: unknown[]) => {
              const made: unknown = inner(...args)
              leaves(`what ${where} returned`, made)
              return made
            },
          ]
        }
        if (Object.hasOwn(entry.table, key)) return [key, column(where, inner)]
        const target = Object.hasOwn(entry.relations, key) ? entry.relations[key] : undefined
        // For a name that is neither, Drizzle has an error of its own.
        if (!target || typeof inner === 'boolean') return [key, inner]
        return [key, rows(entries[target.targetTableName]!, where, inner)]
      }),
    )
  }
  return rows(entries[table]!, 'where', filter)
}
