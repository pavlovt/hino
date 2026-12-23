export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

/** Logging interface. Inject it with `inject(Logger)`; replace it with the `logger` app option. */
export abstract class Logger {
  abstract debug(message: string, fields?: LogFields): void
  abstract info(message: string, fields?: LogFields): void
  abstract warn(message: string, fields?: LogFields): void
  abstract error(message: string, fields?: LogFields): void
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

function serialise(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack, cause: value.cause }
  }
  return value
}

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
    const line = JSON.stringify({ level, time: new Date().toISOString(), message, ...fields }, serialise)
    if (ORDER[level] >= ORDER.warn) console.error(line)
    else console.log(line)
  }
}

/** Discards everything. Used when the `logger` app option is `false`. */
export class SilentLogger extends Logger {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}
}
