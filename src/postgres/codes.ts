// How PostgreSQL's errors are read. No subpath of its own: `hinojs/postgres` and `hinojs/drizzle` use it.

/** PostgreSQL refused the transaction for a concurrent one: 40001 serialization_failure, 40P01 deadlock_detected. */
export const REFUSED = new Set(['40001', '40P01'])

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
export const inParameter = (error: { code: string; where?: unknown }) =>
  UNREADABLE.has(error.code) &&
  typeof error.where === 'string' &&
  /\$\d+/.test(error.where.slice(error.where.lastIndexOf('\n') + 1))

/** Finds the driver's error under a wrapper such as Drizzle's: the first error in the chain with a `code`. */
export function driverError(
  error: unknown,
): { code: string; constraint?: string; where?: unknown } | undefined {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth++) {
    if (typeof (current as { code?: unknown }).code === 'string') return current as never
    current = current.cause
  }
  return undefined
}
