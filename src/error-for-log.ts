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

/**
 * What PostgreSQL quotes of a value it cannot take. The name of a type may be quoted too. It is bounded:
 * the value may have the same words again and again, and each would be a place to begin.
 */
const PG_VALUE =
  /((?:invalid input (?:syntax for |value for enum )[^:\n]{1,140}|malformed \w{1,20} literal|date\/time field value out of range): )"[\s\S]*"/

/** Without what stands between the first `start` and the last `end`. No expression: that takes n² for a long text. */
function without(text: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.lastIndexOf(end)
  return from < 0 || to < from + start.length
    ? text
    : `${text.slice(0, from + start.length)}…${text.slice(to)}`
}

/** What MySQL says of a duplicate is like nothing else, so it is found in a message around it too. */
const withoutValue = (message: string, isMysql: boolean): string =>
  isMysql
    ? withoutQuoted(message)
    : without(
        without(message, "Duplicate entry '", "' for key").replace(PG_VALUE, '$1"…"'),
        'value "',
        '" is out of range for type',
      )

/**
 * A field of the object itself. A getter is called only when it is enumerable, as a logger would
 * call it too: another one may do work, or have an effect. One that throws gives nothing.
 */
function own(object: object, key: PropertyKey): unknown {
  const found = Object.getOwnPropertyDescriptor(object, key)
  if (!found || (found.get && !found.enumerable)) return undefined
  return found.get ? read(object, key) : found.value
}

function read(object: object, key: PropertyKey): unknown {
  try {
    return (object as Record<PropertyKey, unknown>)[key]
  } catch {
    // Whoever logs must not fail for it.
    return undefined
  }
}

const isMysql = (error: Error): boolean => typeof own(error, 'sqlMessage') === 'string'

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
export function bare(error: unknown): ForLog {
  try {
    return bareOf(error, 0, new Map())
  } catch {
    // An error whose own getters throw. A log line must not become an error itself.
    return 'An error that cannot be read' as unknown as ForLog
  }
}

/** `copies` has each error once: errors that name each other would be copied without end. */
function bareOf(error: unknown, depth: number, copies: Map<Error, ForLog>): ForLog {
  if (!(error instanceof Error)) {
    return (typeof error === 'object' ? 'An object that is no Error' : error) as ForLog
  }
  const known = copies.get(error)
  if (known) return known
  const { message, stack } = textOf(error)
  const copy = new Error(message) as Error & { code?: unknown; errors?: unknown[] }
  copy.name = error.name
  copy.stack = stack
  copies.set(error, copy as unknown as ForLog)
  const { code, errors } = error as { code?: unknown; errors?: unknown }
  if (typeof code === 'string' || typeof code === 'number') copy.code = code
  if (depth < 5) {
    if (error.cause !== undefined) copy.cause = bareOf(error.cause, depth + 1, copies)
    if (Array.isArray(errors)) copy.errors = errors.map((one) => bareOf(one, depth + 1, copies))
  }
  return copy as unknown as ForLog
}

/**
 * The fields of an error that hold what a statement was given, found by the shape that a
 * driver's error has, so that a field of the same name in an application's error stays.
 */
function dataFields(error: Error): string[] {
  const found: string[] = []
  const has = (name: string) => typeof own(error, name) === 'string'
  const command = own(error, 'command') as { args?: unknown } | null | undefined
  // ioredis
  if (typeof command === 'object' && Array.isArray(command?.args)) found.push('command')
  // Drizzle and PGlite have `params`, postgres.js `parameters` and `args`.
  if (has('query')) found.push('params', 'parameters', 'args')
  // PostgreSQL, through any driver: `Key (email)=(ada@example.com) already exists.`
  if (has('severity') && has('code')) found.push('detail', 'where')
  // mysql2 writes the values into the statement.
  if (isMysql(error)) found.push('sql')
  return found.filter((name) => own(error, name) !== undefined)
}

/** How deep inside each other things are looked at, and how many of them. */
const DEEPEST = 50
const MOST = 5_000

type Holder = object

/** Where another error may be: all that has fields. Not bytes, of which each would be one. */
const isHolder = (value: unknown): value is Holder =>
  typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)

function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** The fields a logger would write of it. None of an object that cannot be read. */
function fieldsOf(holder: object): Array<[key: PropertyKey, value: unknown]> {
  try {
    return Object.keys(holder).map((key) => [key, read(holder, key)])
  } catch {
    return []
  }
}

const TEXTS = new Set<PropertyKey>(['message', 'stack', 'name'])
/** The two that loggers read by their names, so also when a class has a getter for them. */
const BY_NAME = ['cause', 'errors'] as const

/** What is in it besides an error's texts. */
function partsOf(holder: Holder): Array<[key: PropertyKey, value: unknown]> {
  if (Array.isArray(holder)) return holder.map((item, index) => [index, item])
  if (holder instanceof Map) return [...holder].map((entry, index) => [index, entry])
  if (holder instanceof Set) return [...holder].map((item, index) => [index, item])
  if (!(holder instanceof Error)) return fieldsOf(holder)
  const keys = Reflect.ownKeys(holder).filter((key) => !TEXTS.has(key))
  const parts = keys.map((key): [PropertyKey, unknown] => [key, own(holder, key)])
  for (const key of BY_NAME) {
    const known = parts.find(([name]) => name === key)
    if (!known) parts.push([key, read(holder, key)])
    else if (known[1] === undefined) known[1] = read(holder, key)
  }
  return parts
}

/** One look at an error and all in it: what was seen, and how much more may be. */
interface Walk {
  readonly seen: Map<Holder, unknown>
  left: number
  /** The same for looking whether an object of a class can stay as it is. */
  checks: number
}
const walk = (): Walk => ({ seen: new Map(), left: MOST, checks: MOST })

function hasData(value: unknown, { seen, left }: Walk): boolean {
  const inside = (one: unknown, depth: number): boolean => {
    if (!isHolder(one) || seen.has(one)) return false
    seen.set(one, one)
    // What is not looked at counts as data, and is then not in the copy.
    if (depth > DEEPEST || left-- <= 0) return true
    if (one instanceof Error) {
      if (dataFields(one).length > 0 || textOf(one).message !== String(one.message)) return true
      if (isMysql(one)) {
        const text = String(own(one, 'sqlMessage'))
        if (withoutValue(text, true) !== text) return true
      }
    }
    return partsOf(one).some(([, part]) => inside(part, depth + 1))
  }
  return inside(value, 0)
}

function withoutData(value: unknown, at: Walk, depth = 0): unknown {
  if (!isHolder(value)) return value
  // Before what it holds is looked at, which may be the thing itself.
  if (at.seen.has(value)) return at.seen.get(value)
  if (depth > DEEPEST) return 'An error that is too deep inside others'
  if (at.left-- <= 0) return '[Too much]'
  if (Array.isArray(value)) {
    const copy: unknown[] = []
    at.seen.set(value, copy)
    for (const item of value) copy.push(withoutData(item, at, depth + 1))
    return copy
  }
  if (!(value instanceof Error) && !isPlain(value)) {
    // A date, a URL or anything else of a class is itself, unless there is data in it.
    const look: Walk = { seen: new Map(), left: at.checks, checks: 0 }
    const dirty = hasData(value, look)
    at.checks -= look.seen.size
    if (!dirty) {
      for (const one of look.seen.keys()) at.seen.set(one, one)
      return value
    }
    if (value instanceof Map) {
      const copy = new Map<unknown, unknown>()
      at.seen.set(value, copy)
      for (const [key, one] of value) {
        copy.set(withoutData(key, at, depth + 1), withoutData(one, at, depth + 1))
      }
      return copy
    }
    if (value instanceof Set) {
      const copy = new Set<unknown>()
      at.seen.set(value, copy)
      for (const one of value) copy.add(withoutData(one, at, depth + 1))
      return copy
    }
  }
  // Of an error a plain one, with values only: a getter or a method of the error's class may need
  // what a copy cannot have, its private fields.
  const copy: object =
    value instanceof Error
      ? new Error()
      : Object.create(isPlain(value) ? Object.getPrototypeOf(value) : Object.prototype)
  at.seen.set(value, copy)
  const define = (key: PropertyKey, one: unknown, enumerable: boolean) =>
    Object.defineProperty(copy, key, { value: one, enumerable, configurable: true, writable: true })
  const error = value instanceof Error ? value : undefined
  const left = new Set<PropertyKey>(error && dataFields(error))
  for (const [key, part] of partsOf(value)) {
    if (error && (typeof part === 'function' || (part === undefined && !Object.hasOwn(error, key)))) continue
    const enumerable = Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
    if (error && key === 'sqlMessage' && isMysql(error)) {
      define(key, withoutValue(String(part), true), enumerable)
    } else if (!left.has(key)) define(key, withoutData(part, at, depth + 1), enumerable)
    // Of a Redis command its name says what failed.
    else if (key === 'command') define(key, (part as { name?: unknown }).name, enumerable)
  }
  if (error) {
    const { message, stack } = textOf(error)
    define('name', String(error.name), false)
    define('message', message, false)
    define('stack', stack, false)
  }
  return copy
}

/**
 * An error that Hino logs and did not make. A database's or a Redis client's error carries what
 * the statement was given, which is the application's data and does not belong in a log. What
 * comes back is a plain `Error` without it, with the name, the statement, the code, the constraint
 * and the stack; and the error itself, the same object, when neither it nor an error inside it
 * has such data. Inside it is a cause, one of `errors`, and what is in a field, a list, a `Map`, a
 * `Set` or another object, at any depth. An object of a class that has such data in it becomes a
 * plain one with its fields.
 */
export function forLog(error: unknown): ForLog {
  return cleaned(error, new WeakSet()) as ForLog
}

/** @internal `forLog` for a line that has several: `known` gets all that need not go through it again. */
export function cleaned(error: unknown, known: WeakSet<object>): unknown {
  try {
    const looked = walk()
    if (!hasData(error, looked)) {
      for (const one of looked.seen.keys()) known.add(one)
      return error
    }
    const made = walk()
    const copy = withoutData(error, made)
    for (const one of made.seen.values()) known.add(one as object)
    return copy
  } catch {
    // An error whose own getters throw. A log line must not become an error itself.
    return 'An error that cannot be read'
  }
}
