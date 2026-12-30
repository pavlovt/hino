// The statements of the outbox as text with values, so that any client can run them.

/** One value of a statement. Text or null, for every driver sends those the same way; the SQL casts them. */
export type SqlValue = string | null
/** Runs one statement, and gives its rows as objects by the names in the SQL. */
export type RunSql = (text: string, values: readonly SqlValue[]) => Promise<Record<string, unknown>[]>

export class Sql {
  readonly parts: readonly string[]
  readonly values: readonly SqlValue[]
  constructor(parts: readonly string[], values: readonly SqlValue[] = []) {
    this.parts = parts
    this.values = values
  }
  text(mark: (n: number) => string): string {
    return this.parts.reduce((text, part, n) => text + mark(n) + part)
  }
}

/** A template: a text is a value, an `Sql` is put in as it is. */
export function sql(strings: TemplateStringsArray, ...given: (Sql | string | number | null)[]): Sql {
  const parts = [strings[0]!]
  const values: SqlValue[] = []
  given.forEach((piece, n) => {
    if (piece instanceof Sql) {
      parts[parts.length - 1] += piece.parts[0]!
      parts.push(...piece.parts.slice(1))
      values.push(...piece.values)
    } else {
      values.push(piece === null ? null : String(piece))
      parts.push('')
    }
    parts[parts.length - 1] += strings[n + 1]!
  })
  return new Sql(parts, values)
}
export const raw = (text: string) => new Sql([text])
export const quoted = (name: string) => raw(`"${name.replaceAll('"', '""')}"`)
export function join(list: readonly Sql[], between: string): Sql {
  const parts = ['']
  const values: SqlValue[] = []
  list.forEach((piece, n) => {
    parts[parts.length - 1] += (n > 0 ? between : '') + piece.parts[0]!
    for (const part of piece.parts.slice(1)) parts.push(part)
    for (const value of piece.values) values.push(value)
  })
  return new Sql(parts, values)
}

/** Runs a statement of ours, whatever it is made for. */
export type Run = (statement: Sql) => Promise<Record<string, unknown>[]>
export const onPostgres =
  (run: RunSql): Run =>
  (statement) =>
    run(
      statement.text((n) => `$${n}`),
      statement.values,
    )
