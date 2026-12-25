import type { Context } from 'hono'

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
}

/** Logging interface. Inject it with `inject(Logger)`; replace it with the `logger` app option. */
export abstract class Logger {
  abstract debug(message: string, fields?: LogFields): void
  abstract info(message: string, fields?: LogFields): void
  abstract warn(message: string, fields?: LogFields): void
  abstract error(message: string, fields?: LogFields): void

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

function serialise(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    // Its own fields too: the `code` and `constraint` of a database error say what happened.
    // Of the `command` in an error of ioredis only the name: its arguments are the data.
    const { command } = value as { command?: { name?: unknown; args?: unknown } }
    return {
      ...value,
      ...(Array.isArray(command?.args) ? { command: command.name } : {}),
      name: value.name,
      message: value.message,
      stack: value.stack,
      cause: value.cause,
      ...(value instanceof AggregateError ? { errors: value.errors } : {}),
    }
  }
  // JSON has no BigInt, and a row of a `bigint` column has one.
  if (typeof value === 'bigint') return value.toString()
  return value
}

/**
 * `JSON.stringify` for a value that contains itself: an object that was written before is
 * `[Circular]` the next time.
 */
function stringifyOnce(value: unknown): string {
  const seen = new WeakSet<object>()
  return JSON.stringify(value, (key, item: unknown) => {
    if (typeof item === 'object' && item !== null) {
      if (seen.has(item)) return '[Circular]'
      seen.add(item)
    }
    return serialise(key, item)
  })
}

/** What a line says of itself. A field of the same name is written with `_` in front. */
const OWN = new Set(['level', 'time', 'message'])

/** Writes one JSON object per line: `info` and below to stdout, `warn` and `error` to stderr. */
export class ConsoleLogger extends Logger {
  readonly #threshold: number

  constructor(options: { level?: LogLevel } = {}) {
    super()
    this.#threshold = ORDER[options.level ?? 'info']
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
    const entry: Record<string, unknown> = { level, time: new Date().toISOString(), message }
    for (const key of Object.keys(fields ?? {})) entry[OWN.has(key) ? `_${key}` : key] = fields![key]
    let line: string
    try {
      line = JSON.stringify(entry, serialise)
    } catch {
      // A value that contains itself. A logger that throws would turn a log line into an error.
      try {
        line = stringifyOnce(entry)
      } catch (error) {
        // A getter or a `toJSON` that throws. The line is written without its fields.
        line = JSON.stringify({
          level,
          time: entry.time,
          message,
          logError: `The fields could not be written: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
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

  constructor(target: Logger, sources: readonly FieldSource[]) {
    super()
    this.#target = target
    this.#sources = sources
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
    return Object.assign(all, fields)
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
    return new SourcedLogger(this.#target.child(fields), this.#sources)
  }

  override forRequest(c: Context<any, any, any>): Logger {
    const own = this.#target.forRequest(c)
    return own === this.#target ? this : new SourcedLogger(own, this.#sources)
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

  override child(): Logger {
    return this
  }
}
