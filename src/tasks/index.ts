import { homedir } from 'node:os'
import { join } from 'node:path'
import { type ParseArgsOptionsConfig, parseArgs } from 'node:util'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { type App, type AppOptions, createApp } from '../app.js'
import { runInInjectionContext } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import { ConsoleLogger, type LogFields, Logger, type LoggerLike, type LogLevel, toLogger } from '../logger.js'

/** Milliseconds after a task and its app have ended before a process that lives on is told. */
const LINGER = 5_000
const SIGNALS = { SIGINT: 130, SIGTERM: 143 } as const

export interface TaskContext {
  readonly app: App
  /** Aborts on SIGINT and SIGTERM. Stop what you do; the app is closed when the task returns. */
  readonly signal: AbortSignal
}

/** One `--name`, as `util.parseArgs` describes it. */
export interface CommandOption {
  /** A `boolean` takes no value: `--name`, or `--no-name` for false. */
  type: 'string' | 'boolean'
  /** May be given more than once; the value is an array. */
  multiple?: boolean
  short?: string
}

export interface CommandDefinition<Args, Result = unknown> {
  description?: string
  /** The `--name`s it takes. Any other one is refused. */
  options?: Record<string, CommandOption>
  /** Names of the arguments without `--`, in order. A last `'files...'` takes all that are left. */
  positionals?: readonly string[]
  run(args: Args, context: TaskContext): Result
}

/** What `command()` makes. `Result` is what its `run` returns. */
export interface Command<Result = unknown> {
  readonly description?: string | undefined
  readonly options?: Record<string, CommandOption> | undefined
  readonly positionals?: readonly string[] | undefined
  readonly args?: StandardSchemaV1 | undefined
  run(args: any, context: TaskContext): Result
}

export type RawArgs = Record<string, string | boolean | (string | boolean)[] | undefined>

/** The keys of an object, of every member when it is a union of objects. */
// `z.object({})` takes a `Record<string, never>`, which has no names at all.
type KeysOf<T> = T extends unknown ? (T extends Record<string, never> ? never : keyof T) : never
/** The names that `options` and `positionals` declare. */
type Declared<O, P extends readonly string[]> =
  keyof O | (P[number] extends infer Name ? (Name extends `${infer Rest}...` ? Rest : Name) : never)

/**
 * Nothing when the schema takes exactly the declared names. Otherwise a property that no schema
 * has, so that the compiler refuses `args` and names what differs. A schema whose input type does
 * not list its keys cannot be compared, and is left to the check of the command line.
 */
type SameNames<In, Names> = unknown extends In
  ? unknown
  : string extends KeysOf<In>
    ? unknown
    : string extends Names
      ? unknown
      : ([Exclude<KeysOf<In>, Names>] extends [never]
          ? unknown
          : { 'hino: in the schema, not declared': Exclude<KeysOf<In>, Names> }) &
          ([Exclude<Names, KeysOf<In>>] extends [never]
            ? unknown
            : { 'hino: declared, not in the schema': Exclude<Names, KeysOf<In>> })

/**
 * A named command. `args` is a Standard Schema, as routes take it, for one object that has every
 * option and positional by its name. Values are strings (`z.coerce.number()` for a number) and
 * booleans; what was not given is not in the object. Without `args`, `run` gets them as they are.
 */
export function command<
  S extends StandardSchemaV1,
  const O extends Record<string, CommandOption> = Record<never, CommandOption>,
  const P extends readonly string[] = readonly [],
  Result = unknown,
>(
  definition: CommandDefinition<StandardSchemaV1.InferOutput<S>, Result> & {
    options?: O
    positionals?: P
    args: S & SameNames<StandardSchemaV1.InferInput<S>, Declared<O, P>>
  },
): Command<Result>
export function command<Result = unknown>(
  definition: CommandDefinition<RawArgs, Result> & { args?: undefined },
): Command<Result>
export function command(definition: Command): Command {
  const { options = {}, positionals = [] } = definition
  const taken = new Set<string>()
  const shorts = new Set<string>()
  for (const [name, option] of Object.entries(options)) {
    if (name === 'help' || option.short === 'h') {
      throw new Error('hino: --help and -h are every command’s own. Give the option another name.')
    }
    taken.add(name)
    const { short } = option
    if (short === undefined) continue
    if ([...short].length !== 1 || short === '-') {
      throw new Error(`hino: the option --${name}: \`short\` is one character, not '${short}'.`)
    }
    if (shorts.has(short)) throw new Error(`hino: a command has two options with the short name -${short}.`)
    shorts.add(short)
  }
  for (const [index, positional] of positionals.entries()) {
    const name = positional.replace(/\.\.\.$/, '')
    if (name !== positional && index !== positionals.length - 1) {
      throw new Error(`hino: the positional "${positional}" takes all that are left, so it comes last.`)
    }
    if (taken.has(name)) throw new Error(`hino: a command has two arguments named "${name}".`)
    taken.add(name)
  }
  return definition
}

/** A command line that a command does not take. Its message is for the person who typed it. */
export class UsageError extends Error {
  override name = 'UsageError'
}

/** The arguments of a command line, checked; `undefined` when it asks for help. */
async function read(definition: Command, argv: readonly string[]): Promise<{ args: unknown } | undefined> {
  const { options = {}, positionals = [], args: schema } = definition
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({
      args: [...argv],
      options: { ...options, help: { type: 'boolean', short: 'h' } } as ParseArgsOptionsConfig,
      allowPositionals: true,
      allowNegative: true,
      strict: true,
      tokens: true,
    })
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
  const { help, ...given } = parsed.values
  if (help) return undefined

  const seen = new Set<string>()
  for (const token of parsed.tokens ?? []) {
    if (token.kind !== 'option' || options[token.name]?.multiple) continue
    // parseArgs would take the last one and say nothing.
    if (seen.has(token.name)) throw new UsageError(`--${token.name} is given more than once`)
    seen.add(token.name)
  }

  const values: Record<string, unknown> = { ...given }
  const named = Object.keys(values)
  const rest = [...parsed.positionals]
  for (const positional of positionals) {
    const name = positional.replace(/\.\.\.$/, '')
    if (rest.length > 0) named.push(name)
    if (positional !== name) values[name] = rest.splice(0)
    else if (rest.length > 0) values[name] = rest.shift()
  }
  if (rest.length > 0) throw new UsageError(`Unexpected argument: ${rest.join(' ')}`)
  if (!schema) return { args: values }

  // A schema cannot be asked for its names. What it reads can be watched: what it was given and
  // never looked at, it dropped, and a `--dry-run` that is dropped deletes for real.
  const unread = new Set(named)
  const input = {}
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(input, name, {
      enumerable: true,
      configurable: true,
      get: () => {
        unread.delete(name)
        return value
      },
    })
  }
  const result = await schema['~standard'].validate(input)
  if (!result.issues) {
    // Before `run` or anything else reads it: a schema may give back the very object it got.
    const ignored = [...unread].map((name) => (Object.hasOwn(options, name) ? `--${name}` : `<${name}>`))
    if (ignored.length > 0) {
      throw new UsageError(
        `The command's schema does not take ${ignored.join(', ')}: it would be ignored. ` +
          'Nothing was run. The schema needs the same names as `options` and `positionals`.',
      )
    }
    return { args: result.value }
  }
  const lines = result.issues.map((issue) => {
    const [first, ...path] = (issue.path ?? []).map((part) =>
      String(typeof part === 'object' ? part.key : part),
    )
    if (first === undefined) return issue.message
    const name = Object.hasOwn(options, first) ? `--${first}` : `<${first}>`
    return `${[name, ...path].join('.')}: ${issue.message}`
  })
  throw new UsageError(lines.join('\n'))
}

function usage(name: string, { description, options = {}, positionals = [] }: Command): string {
  const places = positionals.map((positional) => `<${positional}>`)
  const lines = Object.entries(options).map(([option, { type, multiple, short }]) => {
    const flag = `${short ? `-${short}, ` : ''}--${option}${type === 'string' ? ' <value>' : ''}`
    return `  ${flag}${multiple ? '  (may be repeated)' : ''}`
  })
  return [
    `Usage: ${[name, ...places].join(' ')}${lines.length > 0 ? ' [options]' : ''}`,
    ...(description ? ['', description] : []),
    ...(lines.length > 0 ? ['', 'Options:', ...lines] : []),
  ].join('\n')
}

function list(commands: Record<string, Command>): string {
  const width = Math.max(0, ...Object.keys(commands).map((name) => name.length))
  return [
    'Usage: <command> [arguments]',
    '',
    'Commands:',
    ...Object.entries(commands).map(([name, { description }]) =>
      `  ${name.padEnd(width)}  ${description ?? ''}`.trimEnd(),
    ),
    '',
    '<command> --help says what a command takes.',
  ].join('\n')
}

/** Runs `fn` where `inject()` works, until its first `await`. */
function injected<T>(app: App, fn: () => T): T {
  const { container } = app
  return runInInjectionContext(
    {
      resolve: (token, options) => container.resolve(token, options),
      resolveAll: (token) => container.resolveAll(token),
      lazy: (token) => container.lazy(token),
    },
    fn,
  )
}

/**
 * The default logger of a task: the app's JSON lines, all of them on stderr, so that stdout has
 * what the task itself writes and nothing else.
 */
function stderrLogger(): LoggerLike {
  const base = new ConsoleLogger()
  const at = (level: LogLevel) => (message: string, fields?: LogFields) => {
    const { log } = console
    console.log = console.error
    try {
      base[level](message, fields)
    } finally {
      console.log = log
    }
  }
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') }
}

const say = (text: string) => void process.stderr.write(`${text}\n`)

/** Tasks that have not ended, and the timer that watches for a process that lives on after them. */
let running = 0
let linger: ReturnType<typeof setTimeout> | undefined

/** Boots, runs, closes, and sets the exit code. Never rejects. */
async function execute(
  options: AppOptions,
  name: string,
  task: (context: TaskContext) => unknown,
): Promise<void> {
  const logger = options.logger ?? stderrLogger()
  const report = toLogger(logger || stderrLogger())
  const abort = new AbortController()
  let stopped: keyof typeof SIGNALS | undefined
  // A task that follows another in one process is not what keeps it alive.
  clearTimeout(linger)
  running++
  const onSignal = (signal: keyof typeof SIGNALS) => {
    if (!stopped) {
      stopped = signal
      say(`${signal}: stopping the task. Send it again to end at once, without closing the app.`)
      abort.abort(new DOMException(`The task was stopped by ${signal}`, 'AbortError'))
    } else {
      process.exit(SIGNALS[stopped])
    }
  }
  // Nothing is left that could run, and this function has not come to its end.
  const unsettled = () => {
    say('The task did not finish: it waits for a promise that nothing can settle. The app was not closed.')
    process.exitCode = 1
  }
  const signals = Object.keys(SIGNALS) as (keyof typeof SIGNALS)[]
  for (const signal of signals) process.on(signal, onSignal)
  process.once('beforeExit', unsettled)

  try {
    const app = await createApp({ ...options, logger, serve: false })
    try {
      if (!abort.signal.aborted) {
        const run = async () => injected(app, () => task({ app, signal: abort.signal }))
        await (app._aroundWork ? app._aroundWork({ kind: 'task', name, detached: true }, run) : run())
      }
    } finally {
      await app.close(stopped)
      // Logged by the app, which goes on closing; the task did not end well.
      if (app._closeFailed) process.exitCode = 1
    }
  } catch (error) {
    // What the task threw because it was told to stop is not a failure to report.
    if (!(stopped && (error as Error)?.name === 'AbortError'))
      report.error('The task failed', { error: forLog(error) })
    process.exitCode = 1
  } finally {
    for (const signal of signals) process.off(signal, onSignal)
    process.off('beforeExit', unsettled)
  }
  if (stopped) process.exitCode = SIGNALS[stopped]
  running--
  if (running > 0) return

  // Fires only when something else keeps the process alive: the timer itself does not.
  linger = setTimeout(() => {
    say(
      'The task has ended and its app is closed, and the process is still running. If code of your ' +
        'own goes on after the task, that is expected. If not, something was not closed: ' +
        `${[...new Set(process.getActiveResourcesInfo())].join(', ')}. Close it in ` +
        'onApplicationShutdown().',
    )
  }, LINGER)
  linger.unref()
}

/**
 * Boots the app without a server, runs `task` and closes the app. Nothing of the app starts by
 * itself (`serve: false`). `inject()` works in `task` before its first `await`, `app.get()`
 * everywhere. A failure sets `process.exitCode`; the promise does not reject.
 */
export function runTask(options: AppOptions, task: (context: TaskContext) => unknown): Promise<void> {
  return execute(options, 'run', task)
}

/**
 * Runs the command that the command line names, as {@link runTask} runs a function. Help, and a
 * command or an argument that there is not, are answered without booting the app.
 */
export async function runCommands(
  options: AppOptions,
  commands: Record<string, Command>,
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  // `pnpm task -- hello` passes the `--` on; npm takes it for itself.
  const [name, ...rest] = argv[0] === '--' ? argv.slice(1) : argv
  if (name === undefined || !Object.hasOwn(commands, name)) {
    if (name === 'help' || name === '--help' || name === '-h') {
      process.stdout.write(`${list(commands)}\n`)
      return
    }
    say(`${name === undefined ? '' : `Unknown command: ${name}\n\n`}${list(commands)}`)
    process.exitCode = 1
    return
  }
  const chosen = commands[name]!
  let input: { args: unknown } | undefined
  try {
    input = await read(chosen, rest)
  } catch (error) {
    if (!(error instanceof UsageError)) {
      toLogger(options.logger || stderrLogger()).error('The task failed', { error: forLog(error) })
    } else say(`${error.message}\n\n${usage(name, chosen)}`)
    process.exitCode = 1
    return
  }
  if (!input) {
    process.stdout.write(`${usage(name, chosen)}\n`)
    return
  }
  const { args } = input
  await execute(options, name, (context) => chosen.run(args, context))
}

/**
 * Runs one command in an app that you made, for a test: the same parsing and schema, no process.
 * Gives what `run` returns. A bad command line is a {@link UsageError}.
 */
export async function runCommand<Result>(
  app: App,
  definition: Command<Result>,
  argv: readonly string[] = [],
  signal: AbortSignal = new AbortController().signal,
): Promise<Awaited<Result>> {
  const input = await read(definition, argv)
  if (!input) throw new UsageError('--help asks for the usage, which runCommands() writes')
  return await injected(app, () => definition.run(input.args, { app, signal }))
}

/**
 * A console with the app at hand, to list among the commands: `{ console: consoleCommand }`. It
 * has `app`, `get(Token)`, and every singleton by the name of its class, and takes `await`.
 */
export const consoleCommand: Command = command({
  description: 'A console with the app and its services at hand',
  async run(_args, { app, signal }) {
    const { start } = await import('node:repl')
    const named = new Map<string, unknown[]>()
    for (const instance of app.instances()) {
      const name = (instance as object | null)?.constructor?.name
      if (!name || instance === app || instance instanceof Logger) continue
      if (name === 'Object' || typeof instance !== 'object') continue
      named.set(name, [...(named.get(name) ?? []), instance])
    }
    const services: [string, unknown][] = []
    const left: string[] = []
    for (const [name, found] of named) {
      // Two classes of one name: neither, rather than the wrong one.
      if (found.length > 1) left.push(`${name} (${found.length} classes of that name)`)
      else if (name in globalThis) left.push(`${name} (a global has that name)`)
      else services.push([name, found[0]])
    }
    const hand = ['app', 'get(Token)', 'logger', ...services.map(([name]) => name)]
    say(`At hand: ${hand.join(', ')}. .exit ends.`)
    if (left.length > 0) say(`Left out, ask get(Token) for them: ${left.join(', ')}.`)

    const server = start({ prompt: 'hino> ' })
    const fill = (scope: object) => {
      Object.assign(scope, Object.fromEntries(services), {
        app,
        logger: app.logger,
        get: app.get.bind(app),
      })
    }
    fill(server.context)
    server.on('reset', fill)
    // In the home folder: what is typed here can be a secret, and has no place in a repository.
    // Node makes the file for its owner alone. Its own variable for no history counts here too.
    if (process.stdin.isTTY && process.env.NODE_REPL_HISTORY?.trim() !== '')
      server.setupHistory(join(homedir(), '.hino_console_history'), () => {})
    await new Promise<void>((resolve) => {
      server.once('exit', () => resolve())
      signal.addEventListener('abort', () => server.close(), { once: true })
    })
  },
})
