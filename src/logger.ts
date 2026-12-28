import type { Context } from 'hono'
import { cleaned } from './error-for-log.js'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

/**
 * The four methods a logger must have. The `logger` app option takes any object with them,
 * for example a pino or winston logger behind four one-line methods.
 */
export interface LoggerLike {
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  /**
   * Whether a line of this level is written. Optional: without it every line is taken to be. With
   * `false`, Hino does not prepare the error of a request for the log, and does not call the method.
   */
  isLevelEnabled?(level: LogLevel): boolean
}

/** Logging interface. Inject it with `inject(Logger)`; replace it with the `logger` app option. */
export abstract class Logger {
  abstract debug(message: string, fields?: LogFields): void
  abstract info(message: string, fields?: LogFields): void
  abstract warn(message: string, fields?: LogFields): void
  abstract error(message: string, fields?: LogFields): void

  /**
   * Whether a line of this level is written, so that what a line costs to prepare can be left
   * out. `true`, unless the logger says otherwise.
   */
  isLevelEnabled(_level: LogLevel): boolean {
    return true
  }

  /**
   * A logger that adds `fields` to every line: `logger.child({ job: 'import' })`. Fields
   * given with a line win over these. Override it when your logging library has children of
   * its own.
   */
  child(fields: LogFields): Logger {
    return new ChildLogger(this, fields)
  }

  /**
   * The logger for one request: every line carries `requestId`, the id that the
   * `requestId()` middleware of `hono/request-id` gave the request. Without that middleware
   * it is this logger.
   */
  forRequest(c: Context<any, any, any>): Logger {
    const requestId: unknown = c.get('requestId')
    return requestId === undefined ? this : this.child({ requestId })
  }
}

class ChildLogger extends Logger {
  readonly #parent: Logger
  readonly #fields: LogFields

  constructor(parent: Logger, fields: LogFields) {
    super()
    this.#parent = parent
    this.#fields = fields
  }

  override isLevelEnabled(level: LogLevel): boolean {
    return this.#parent.isLevelEnabled(level)
  }

  debug(message: string, fields?: LogFields): void {
    this.#parent.debug(message, { ...this.#fields, ...fields })
  }

  info(message: string, fields?: LogFields): void {
    this.#parent.info(message, { ...this.#fields, ...fields })
  }

  warn(message: string, fields?: LogFields): void {
    this.#parent.warn(message, { ...this.#fields, ...fields })
  }

  error(message: string, fields?: LogFields): void {
    this.#parent.error(message, { ...this.#fields, ...fields })
  }
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

/** Most names have none of these, and need no closer look. */
const MAYBE =
  /pass|pwd|secret|authorization|bearer|csrf|cookie|credential|key|token|jwt|sess|sid|pin|otp|recovery/i
/** At the end of a word, as in `clientsecret`, or a word and the next one together, as in `api` `key`. */
const SECRET_WORD =
  /(?:password|passwd|passphrase|passcode|secret|authorization|cookie|credential|token|jwt|sessionid|recoverycode|(?:api|access|private|signing|encryption|master|hmac|ssh)key|^(?:smtp|ssh|db|mail|redis)pass)s?$|^password/
/** Only as a whole word: `shipping` has no `pin`. */
const SHORT_WORD = /^(?:sessions?|sid|pwd|pins?|t?otp)$/
/** Only as the last word: `csrf`, and not `csrfHeader`. `pass` and `auth` alone say too little. */
const LAST_WORD = /^(?:bearer|csrf)$/
/** A name that ends with one of these is about the secret, and does not hold it. */
const ABOUT = new Set(
  'id ids at by count counts length size type name expires expiry expiration ttl age limit rate'.split(' '),
)
/** With a number these say how many there are: `inputTokens: 512`. */
const COUNTED = /(?:token|cookie|session|key|secret|credential)s$/

/**
 * Whether a field's name says that its value is a secret: `password`, `accessToken`, `set-cookie`,
 * `X-Api-Key`, and not `secretary`, `tokenCount` or `secretId`.
 */
function namesSecret(name: string, isNumber: boolean): boolean {
  // What a name is about stands at its end.
  const end = name.slice(-200)
  if (!MAYBE.test(end)) return false
  const words = end
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    // `password2` is one too.
    .map((word) => word.replace(/\d+$/, ''))
    .filter((word) => word !== '' && !(isNumber && COUNTED.test(word)))
  // The id of a session is what signs its user in.
  const last = words.at(-1) ?? ''
  if (ABOUT.has(last) && !(/^ids?$/.test(last) && words.at(-2) === 'session')) return false
  // `api` and `key` are a secret together.
  if (LAST_WORD.test(last)) return true
  return words.some(
    (word, index) =>
      SHORT_WORD.test(word) || SECRET_WORD.test(word) || SECRET_WORD.test(word + (words[index + 1] ?? '')),
  )
}

/** How deep and how much of a line's fields is written: a log line must not take the process' time. */
const DEEPEST = 12
const MOST = 5_000
/** How long one text may be, and all of a line together. */
const LONGEST = 10_000
const MOST_TEXT = 200_000

/**
 * The password of a URL: `redis://app:secret@cache`. It goes to the last `@`, as one that was not
 * encoded may have an `@`, a `/` or a `#`. A number in front of the path is a port. It ends at the next
 * `://`, so that no text is read more than once.
 */
const PASSWORD = `(://)[^\\s/?#'"@:[]*:(?!\\d{1,5}(?:[/?#,\\s'"]|$))(?:(?!://)[^\\s'"])*`
const IN_URL = new RegExp(`${PASSWORD}@`, 'g')
/** Where a text is cut, the `@` may be behind the cut. */
const AT_CUT = new RegExp(`${PASSWORD}$`)

type IsSecret = (name: string, isNumber: boolean) => boolean

/** A copy of a line's fields as JSON can write it: bounded, without secrets, and with no circle. */
function plain(root: LogFields, isSecret: IsSecret, urls: boolean): unknown {
  let left = MOST
  let text = MOST_TEXT
  const above = new Set<object>()
  const known = new WeakSet<object>()

  const cut = (value: string): string => {
    const length = Math.min(value.length, LONGEST)
    text -= length
    let kept = value.slice(0, length)
    if (urls && length < value.length) kept = kept.replace(AT_CUT, '$1[redacted]')
    if (urls) kept = kept.replace(IN_URL, '$1[redacted]@')
    return length === value.length ? kept : `${kept}… [${value.length - length} more characters]`
  }

  const fields = (value: object, depth: number, target: Record<string, unknown> = Object.create(null)) => {
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue
      if (left <= 0 || text <= 0) {
        target['…'] = '[Too much]'
        break
      }
      text -= key.length
      target[key] = write((value as Record<string, unknown>)[key], key, depth)
    }
    return target
  }

  const inside = (value: object, depth: number): unknown => {
    if (value instanceof Error) {
      // Its own fields too: the `code` and `constraint` of a database error say what happened.
      const clean: unknown = known.has(value) ? value : cleaned(value, known)
      // One that cannot be read comes back as a text.
      if (!(clean instanceof Error)) return write(clean, '', depth)
      const error = clean
      const target = fields(error, depth)
      // Last, as they are the error's own whatever a field says.
      target.name = error.name
      target.message = cut(String(error.message))
      target.stack = cut(String(error.stack ?? ''))
      const { cause } = error
      if (cause !== undefined) target.cause = write(cause, 'cause', depth)
      const { errors } = error as { errors?: unknown }
      if (Array.isArray(errors)) target.errors = write(errors, 'errors', depth)
      return target
    }
    if (Array.isArray(value)) {
      // A header as a pair, as `[...headers]` gives them: the first says what the second is.
      if (value.length === 2 && typeof value[0] === 'string') {
        return [write(value[0], '', depth), write(value[1], value[0], depth)]
      }
      const items: unknown[] = []
      for (const item of value) {
        if (left <= 0 || text <= 0) {
          items.push('[Too much]')
          break
        }
        items.push(write(item, '', depth))
      }
      return items
    }
    return fields(value, depth)
  }

  const write = (given: unknown, key: string, depth: number): unknown => {
    left--
    let value = given
    const isNumber = typeof value === 'number' || typeof value === 'bigint'
    if (!isNumber && ((typeof value !== 'string' && typeof value !== 'object') || value === null))
      return value
    // Not a boolean or `null`, which say whether there is one.
    if (key !== '' && isSecret(key, isNumber)) return '[redacted]'
    // JSON has no BigInt, and a row of a `bigint` column has one.
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'number') return value
    if (typeof value === 'string') return cut(value)
    if (ArrayBuffer.isView(value)) return `[${value.byteLength} bytes]`
    if (!(value instanceof Error) && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
      value = (value as { toJSON(key: string): unknown }).toJSON(key)
      if (typeof value === 'bigint') return value.toString()
      if (typeof value === 'string') return cut(value)
      if (typeof value !== 'object' || value === null) return value
    }
    if (value instanceof String) return cut(value.valueOf())
    if (value instanceof Number || value instanceof Boolean) return value.valueOf()
    if (above.has(value as object)) return '[Circular]'
    // Node's `rawHeaders` is one flat list of names and values.
    if (key === 'rawHeaders' && Array.isArray(value)) {
      return value
        .slice(0, MOST)
        .map((item, index) => write(item, index % 2 ? String(value[index - 1]) : '', depth))
    }
    if (depth >= DEEPEST) return '[Too deep]'
    above.add(value as object)
    try {
      return inside(value as object, depth + 1)
    } finally {
      above.delete(value as object)
    }
  }

  return fields(root, 0)
}

/** What a line says of itself. A field of the same name is written with `_` in front. */
const OWN = new Set(['level', 'time', 'message'])

export interface ConsoleLoggerOptions {
  /** The least that is written. Default `info`. */
  level?: LogLevel
  /**
   * Which fields are written as `[redacted]`: those whose name matches, in place of Hino's own
   * list, or none with `false`. A boolean is always written. The password of a URL is redacted in any
   * text, but not with `false`.
   */
  redact?: RegExp | false
}

/**
 * Writes one JSON object per line: `info` and below to stdout, `warn` and `error` to stderr. The
 * value of a field whose name says that it is a secret is written as `[redacted]`, at any depth.
 */
export class ConsoleLogger extends Logger {
  readonly #threshold: number
  readonly #isSecret: IsSecret
  readonly #urls: boolean

  constructor(options: ConsoleLoggerOptions = {}) {
    super()
    this.#threshold = ORDER[options.level ?? 'info']
    const { redact } = options
    this.#urls = redact !== false
    this.#isSecret =
      redact === undefined
        ? namesSecret
        : redact === false
          ? () => false
          : // Not `test()`, which with the flag `g` goes on where it stopped the last time.
            (name) => name.search(redact) >= 0
  }

  override isLevelEnabled(level: LogLevel): boolean {
    return ORDER[level] >= this.#threshold
  }

  debug(message: string, fields?: LogFields): void {
    this.#write('debug', message, fields)
  }

  info(message: string, fields?: LogFields): void {
    this.#write('info', message, fields)
  }

  warn(message: string, fields?: LogFields): void {
    this.#write('warn', message, fields)
  }

  error(message: string, fields?: LogFields): void {
    this.#write('error', message, fields)
  }

  #write(level: LogLevel, message: string, fields?: LogFields): void {
    if (ORDER[level] < this.#threshold) return
    // No prototype: a field named `__proto__` is a field.
    const entry: Record<string, unknown> = Object.assign(Object.create(null), {
      level,
      time: new Date().toISOString(),
      message,
    })
    let line: string
    try {
      for (const key of Object.keys(fields ?? {})) entry[OWN.has(key) ? `_${key}` : key] = fields![key]
      line = JSON.stringify(plain(entry, this.#isSecret, this.#urls))
    } catch (error) {
      // A getter or a `toJSON` that throws. The line is written without its fields: a logger that
      // throws would turn a log line into an error.
      // These are texts, which are cut and lose the password of a URL as in any line.
      const why = error instanceof Error ? error.message : String(error)
      const kept = { level, time: entry.time, message, logError: `The fields could not be written: ${why}` }
      line = JSON.stringify(plain(kept, this.#isSecret, this.#urls))
    }
    if (ORDER[level] >= ORDER.warn) console.error(line)
    else console.log(line)
  }
}

class WrappedLogger extends Logger {
  readonly #target: LoggerLike

  constructor(target: LoggerLike) {
    super()
    this.#target = target
  }

  override isLevelEnabled(level: LogLevel): boolean {
    return typeof this.#target.isLevelEnabled !== 'function' || this.#target.isLevelEnabled(level) !== false
  }

  debug(message: string, fields?: LogFields): void {
    this.#target.debug(message, fields)
  }

  info(message: string, fields?: LogFields): void {
    this.#target.info(message, fields)
  }

  warn(message: string, fields?: LogFields): void {
    this.#target.warn(message, fields)
  }

  error(message: string, fields?: LogFields): void {
    this.#target.error(message, fields)
  }
}

/** A `Logger` for any object with the four methods; a `Logger` is returned as it is. */
export function toLogger(logger: LoggerLike): Logger {
  return logger instanceof Logger ? logger : new WrappedLogger(logger)
}

/** What `withFields` asks for the fields of a line: a plugin with `logFields`. */
interface FieldSource {
  logFields?(): LogFields | undefined
}

/** Adds to each line what the sources give when it is written. */
class SourcedLogger extends Logger {
  readonly #target: Logger
  readonly #sources: readonly FieldSource[]
  /** The fields that the target's `child()` was given: they win over those of the sources. */
  readonly #bound: LogFields

  constructor(target: Logger, sources: readonly FieldSource[], bound: LogFields = {}) {
    super()
    this.#target = target
    this.#sources = sources
    this.#bound = bound
  }

  #with(fields: LogFields | undefined): LogFields {
    const all: LogFields = {}
    for (const source of this.#sources) {
      try {
        Object.assign(all, source.logFields?.())
      } catch {
        // The line is written without them: whoever logs must not fail for it.
      }
    }
    // The target adds these to the line itself.
    for (const [name, value] of Object.entries(this.#bound)) if (value !== undefined) delete all[name]
    return Object.assign(all, fields)
  }

  override isLevelEnabled(level: LogLevel): boolean {
    return this.#target.isLevelEnabled(level)
  }

  debug(message: string, fields?: LogFields): void {
    this.#target.debug(message, this.#with(fields))
  }

  info(message: string, fields?: LogFields): void {
    this.#target.info(message, this.#with(fields))
  }

  warn(message: string, fields?: LogFields): void {
    this.#target.warn(message, this.#with(fields))
  }

  error(message: string, fields?: LogFields): void {
    this.#target.error(message, this.#with(fields))
  }

  // The logger's own, which it may have overridden with those of its library.
  override child(fields: LogFields): Logger {
    return new SourcedLogger(this.#target.child(fields), this.#sources, { ...this.#bound, ...fields })
  }

  override forRequest(c: Context<any, any, any>): Logger {
    const own = this.#target.forRequest(c)
    return own === this.#target ? this : new SourcedLogger(own, this.#sources, this.#bound)
  }
}

/** The logger as it is, or around it one that adds the fields of the sources that have some. */
export function withFields(logger: Logger, sources: readonly FieldSource[]): Logger {
  const having = sources.filter((source) => source.logFields)
  return having.length > 0 ? new SourcedLogger(logger, having) : logger
}

/** Discards everything. Used when the `logger` app option is `false`. */
export class SilentLogger extends Logger {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}

  // A subclass, or a spy, may put a method of its own in the place of one that discards.
  override isLevelEnabled(level: LogLevel): boolean {
    return this[level] !== DISCARDS[level]
  }

  override child(): Logger {
    return this
  }
}

const { debug, info, warn, error } = SilentLogger.prototype
const DISCARDS = { debug, info, warn, error }
