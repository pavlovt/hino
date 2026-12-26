/**
 * What went through {@link forLog} or {@link bare}. Its own type, so that a test can have the
 * compiler look for an error that goes to the logger as it came.
 */
export type ForLog = { readonly forLog: unique symbol }

const REDIS = /,? with args beginning with: /
const PARAMS = '\nparams: '

/**
 * Where a message begins to say what the statement was given: in Drizzle's `Failed query: …
 * params: …`, and in Redis' `unknown command … with args beginning with: …`. -1 for no such place.
 */
function dataAt(message: string): number {
  const query = message.indexOf('Failed query: ')
  const params = query < 0 ? -1 : message.indexOf(PARAMS, query)
  const args = message.search(REDIS)
  return params < 0 ? args : args < 0 ? params : Math.min(params, args)
}

/** Messages of MySQL that quote names and no value. The whole message, so that nothing hides in it. */
const NAMES_ONLY = [
  /^Unknown column '[^']*' in '[^']*'$/,
  /^Column '[^']*' cannot be null$/,
  /^Column '[^']*' in [\w ]+ is ambiguous$/,
  /^Field '[^']*' doesn't have a default value$/,
  /^Table '[^']*' (?:doesn't exist|already exists)$/,
  /^Check constraint '[^']*' is violated\.?$/,
]
/** The name at the end of a message, after a value or without one. */
const NAME_AT_END = [
  /^Duplicate entry '[\s\S]*'( for key '[^']*')$/,
  /^(?:Incorrect|Invalid|Data too long|Data truncated|Out of range value)[\s\S]*?( for column '[^']*'(?: at row \d+)?)$/,
]

/**
 * A message of MySQL without what it quotes: a value of the application stands in quotes in many
 * of them, and which ones changes with the version. A name is kept where the form is known.
 */
function withoutQuoted(message: string): string {
  if (NAMES_ONLY.some((form) => form.test(message))) return message
  let end = ''
  for (const form of NAME_AT_END) end ||= form.exec(message)?.[1] ?? ''
  // From the first quote to the last: a value may have quotes in it.
  return message.slice(0, message.length - end.length).replace(/['"][\s\S]*['"]/, "'…'") + end
}

/** What MySQL says of a duplicate is like nothing else, so it is found in a message around it too. */
const withoutValue = (message: string, isMysql: boolean): string =>
  isMysql
    ? withoutQuoted(message)
    : message.replace(/Duplicate entry '[\s\S]*' for key/, "Duplicate entry '…' for key")

const isMysql = (error: Error): boolean => typeof (error as { sqlMessage?: unknown }).sqlMessage === 'string'

/** The error's message and stack without the data that a driver put into the message. */
function textOf(error: Error): { message: string; stack: string } {
  const text = String(error.message)
  const stack = String(error.stack ?? '')
  const at = dataAt(text)
  const message = withoutValue(at < 0 ? text : text.slice(0, at), isMysql(error))
  if (message === text) return { message, stack }
  // The stack begins with the message.
  return {
    message,
    stack: stack.includes(text) ? stack.replace(text, () => message) : `${error.name}: ${message}`,
  }
}

/**
 * An error for the log: its name, message, code and stack, and the same of its causes. For the
 * outbox, where any other field may be a message's payload, whichever library made the error.
 */
export function bare(error: unknown, depth = 0): ForLog {
  if (!(error instanceof Error)) {
    return (typeof error === 'object' ? 'An object that is no Error' : error) as ForLog
  }
  const { message, stack } = textOf(error)
  const copy = new Error(message) as Error & { code?: unknown; errors?: unknown[] }
  copy.name = error.name
  copy.stack = stack
  const { code, errors } = error as { code?: unknown; errors?: unknown }
  if (typeof code === 'string' || typeof code === 'number') copy.code = code
  if (depth < 5) {
    if (error.cause !== undefined) copy.cause = bare(error.cause, depth + 1)
    if (Array.isArray(errors)) copy.errors = errors.map((one) => bare(one, depth + 1))
  }
  return copy as unknown as ForLog
}

type Fields = Record<PropertyKey, unknown>

/**
 * The fields of an error that hold what a statement was given, found by the shape that a
 * driver's error has, so that a field of the same name in an application's error stays.
 */
function dataFields(error: Fields): string[] {
  const found: string[] = []
  const command = error.command as { args?: unknown } | null | undefined
  // ioredis
  if (typeof command === 'object' && Array.isArray(command?.args)) found.push('command')
  // Drizzle and PGlite have `params`, postgres.js `parameters` and `args`.
  if (typeof error.query === 'string') found.push('params', 'parameters', 'args')
  // PostgreSQL, through any driver: `Key (email)=(ada@example.com) already exists.`
  if (typeof error.severity === 'string' && typeof error.code === 'string') found.push('detail', 'where')
  // mysql2 writes the values into the statement.
  if (typeof error.sqlMessage === 'string') found.push('sql')
  return found.filter((name) => error[name] !== undefined)
}

/** How many errors inside each other are looked at. */
const DEEPEST = 50

const errorsIn = (value: unknown): Error[] =>
  value instanceof Error
    ? [value]
    : Array.isArray(value)
      ? value.filter((one): one is Error => one instanceof Error)
      : []

/** The errors that an error holds: its cause, those of an AggregateError, and in fields of its own. */
const held = (error: Error): Error[] => Reflect.ownKeys(error).flatMap((key) => errorsIn(read(error, key)))

function read(error: Error, key: PropertyKey): unknown {
  try {
    return (error as unknown as Fields)[key]
  } catch {
    // A getter that throws: whoever logs must not fail for it.
    return undefined
  }
}

function hasData(error: Error, seen: Set<Error>, depth: number): boolean {
  if (seen.has(error)) return false
  seen.add(error)
  return (
    depth > DEEPEST ||
    dataFields(error as unknown as Fields).length > 0 ||
    textOf(error).message !== String(error.message) ||
    held(error).some((inner) => hasData(inner, seen, depth + 1))
  )
}

function withoutData(error: Error, copies: Map<Error, Error>, depth: number): Error | string {
  const made = copies.get(error)
  if (made) return made
  if (depth > DEEPEST) return 'An error that is too deep inside others'
  // A plain error, with values only: a getter or a method of the error's class may need what a copy
  // cannot have, its private fields.
  const copy = new Error()
  // Before what it holds, which may be the error itself.
  copies.set(error, copy)
  const left = new Set<PropertyKey>(dataFields(error as unknown as Fields))
  const clean = (value: unknown): unknown =>
    value instanceof Error
      ? withoutData(value, copies, depth + 1)
      : Array.isArray(value) && errorsIn(value).length > 0
        ? value.map(clean)
        : value
  const define = (key: PropertyKey, value: unknown, enumerable: boolean) =>
    Object.defineProperty(copy, key, { value, enumerable, configurable: true, writable: true })
  for (const key of Reflect.ownKeys(error)) {
    if (key === 'message' || key === 'stack' || key === 'name') continue
    if (typeof read(error, key) === 'function') continue
    const enumerable = Object.getOwnPropertyDescriptor(error, key)?.enumerable === true
    if (key === 'sqlMessage' && isMysql(error)) {
      define(key, withoutValue(String(read(error, key)), true), enumerable)
    } else if (!left.has(key)) define(key, clean(read(error, key)), enumerable)
    // Of a Redis command its name says what failed.
    else if (key === 'command') define(key, (read(error, key) as { name?: unknown }).name, enumerable)
  }
  const { message, stack } = textOf(error)
  define('name', String(error.name), false)
  define('message', message, false)
  define('stack', stack, false)
  return copy
}

/**
 * An error that Hino logs and did not make. A database's or a Redis client's error carries what
 * the statement was given, which is the application's data and does not belong in a log. What
 * comes back is a plain `Error` without it, with the name, the statement, the code, the constraint
 * and the stack; and the error itself, the same object, when neither it nor an error inside it
 * has such data.
 */
export function forLog(error: unknown): ForLog {
  if (!(error instanceof Error)) return error as ForLog
  try {
    return (hasData(error, new Set(), 0) ? withoutData(error, new Map(), 0) : error) as unknown as ForLog
  } catch {
    // An error whose own getters throw. A log line must not become an error itself.
    return 'An error that cannot be read' as unknown as ForLog
  }
}
