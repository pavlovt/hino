// What SQLite calls an error, from each driver that Hino takes. No driver and no table is imported here.

const BUSY = 5
const LOCKED = 6
const CONSTRAINT = 19

/**
 * The primary code of a name, for a driver that gives only those: libSQL over HTTP. Also of a name with its
 * kind, such as `SQLITE_CONSTRAINT_UNIQUE`.
 */
function numberOf(code: string): number | undefined {
  // The server of libSQL ends a transaction that others wait for after 5 seconds.
  if (code.startsWith('SQLITE_BUSY') || code === 'TRANSACTION_TIMEOUT') return BUSY
  if (code.startsWith('SQLITE_LOCKED')) return LOCKED
  // The kind of a constraint is then read from the message.
  if (code.startsWith('SQLITE_CONSTRAINT')) return CONSTRAINT
  return undefined
}

export interface SqliteError {
  /** The primary code: 5 busy, 6 locked, 19 constraint. The kinds of each are in `extended`. */
  primary: number
  /** With its kind, such as 2067 for a unique constraint. The primary code where the driver has no more. */
  extended: number
  message: string
}

/**
 * The first error in the chain that is SQLite's. `node:sqlite` has the number in `errcode`, libSQL in
 * `rawCode`, and libSQL over HTTP has only the name of the primary code.
 */
export function sqliteError(error: unknown): SqliteError | undefined {
  for (let at = error, depth = 0; at instanceof Error && depth < 6; at = at.cause, depth++) {
    const { errcode, rawCode, code } = at as { errcode?: unknown; rawCode?: unknown; code?: unknown }
    const number = [errcode, rawCode, numberOf(String(code))].find((value) => typeof value === 'number')
    if (number !== undefined) return { primary: number & 0xff, extended: number, message: at.message }
  }
  return undefined
}

/** Someone else has the database, whatever the kind: also 517, a snapshot that is too old, and 6. */
export const isBusy = (error: unknown): boolean => {
  const primary = sqliteError(error)?.primary
  return primary === BUSY || primary === LOCKED
}

export interface FailedConstraint {
  kind: 'unique' | 'foreign' | 'check'
  /**
   * What SQLite says failed: `users.email`, `index 'users_lower'` or the name of a check. Nothing for a
   * foreign key.
   */
  failed: string | undefined
}

/** 1555 primary key and 2579 rowid are unique constraints too. */
const KINDS: Readonly<Record<number, FailedConstraint['kind']>> = {
  275: 'check',
  787: 'foreign',
  1555: 'unique',
  2067: 'unique',
  2579: 'unique',
}

const SAID: Readonly<Record<string, FailedConstraint['kind']>> = {
  UNIQUE: 'unique',
  'FOREIGN KEY': 'foreign',
  CHECK: 'check',
}

/**
 * The constraint that a statement broke, when it is unique, foreign-key or check. Every other one, such as
 * not null, a trigger or a code that is not known here, is `undefined`.
 */
export function failedConstraint(error: unknown): FailedConstraint | undefined {
  const found = sqliteError(error)
  if (found?.primary !== CONSTRAINT) return undefined
  const said = /(UNIQUE|CHECK|FOREIGN KEY) constraint failed(?:: (.*))?$/.exec(found.message)
  // `on delete restrict` is a trigger inside SQLite, 1811. libSQL over HTTP gives no kind at all.
  const kind =
    found.extended === CONSTRAINT || (found.extended === 1811 && said?.[1] === 'FOREIGN KEY')
      ? SAID[said?.[1] ?? '']
      : KINDS[found.extended]
  return kind && { kind, failed: said?.[2] }
}

/** The server of libSQL has dropped a transaction in which nothing was sent for 10 seconds. */
export function isExpired(error: unknown): boolean {
  for (let at = error, depth = 0; at instanceof Error && depth < 6; at = at.cause, depth++) {
    if ((at as { code?: unknown }).code === 'STREAM_EXPIRED') return true
  }
  return false
}
