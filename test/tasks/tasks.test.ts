import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { EventBus, events, OnEvent } from '../../src/events/index.js'
import { createApp, createToken, Injectable, inject, type LoggerLike, Scope } from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { Consume, createQueue, memoryQueue, Queues, queues } from '../../src/queue/index.js'
import { Interval, schedule } from '../../src/schedule/index.js'
import {
  command,
  consoleCommand,
  runCommand,
  runCommands,
  runTask,
  UsageError,
} from '../../src/tasks/index.js'
import { createTestApp } from '../../src/testing/index.js'

// The console in this process, without a terminal. test/tasks/process.test.ts has the real one.
const repl = vi.hoisted(() => ({
  context: {} as Record<string, any>,
  history: [] as string[],
  reset: (_context: object) => {},
  exit: () => {},
}))
vi.mock('node:repl', () => ({
  start: () => ({
    context: repl.context,
    on: (_event: string, listener: (context: object) => void) => {
      repl.reset = listener
    },
    once: (_event: string, listener: () => void) => {
      repl.exit = listener
    },
    close: () => repl.exit(),
    setupHistory: (path: string) => void repl.history.push(path),
  }),
}))

const Greeting = createToken<string>('greeting')
const jobs = createQueue<{ n: number }>('jobs')

function recordingLogger() {
  const lines: string[] = []
  const record = (level: string) => (message: string) => void lines.push(`${level}: ${message}`)
  const logger: LoggerLike = {
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
  }
  return { logger, lines }
}

let out: string
let err: string
const exitCode = process.exitCode
beforeEach(() => {
  out = ''
  err = ''
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    out += String(text)
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
    err += String(text)
    return true
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = exitCode
})

const ran: string[] = []

@Injectable()
class Work {
  onApplicationBootstrap() {
    ran.push('boot')
  }
  onApplicationShutdown() {
    ran.push('shutdown')
  }
  @Consume(jobs)
  consume() {
    ran.push('consumed')
  }
  @Interval(1)
  tick() {
    ran.push('tick')
  }
  @OnEvent('seen')
  async seen() {
    await new Promise((resolve) => setImmediate(resolve))
    ran.push('heard')
  }
}

describe('runTask', () => {
  beforeEach(() => {
    ran.length = 0
  })

  test('nothing starts by itself; adding jobs and emit work; the app is closed', async () => {
    const adapter = memoryQueue()
    const consume = vi.spyOn(adapter, 'consume')
    const { logger, lines } = recordingLogger()
    await runTask(
      { providers: [Work], plugins: [queues({ adapter }), schedule(), events()], logger },
      async ({ app }) => {
        const bus = inject(EventBus)
        expect(app.serving).toBe(false)
        await app.get(Queues).add(jobs, { n: 1 })
        // Not awaited: closing waits for the listener.
        void bus.emit('seen')
        await expect(listen(app, { port: 0 })).rejects.toThrow('serve: false')
      },
    )
    expect(ran).toEqual(['boot', 'heard', 'shutdown'])
    expect(consume).not.toHaveBeenCalled()
    expect(lines).toEqual([expect.stringMatching(/^warn: Jobs were added .* they are lost/)])
    expect(process.exitCode).toBe(exitCode)
  })

  test('an app that serves has started them, and says so', async () => {
    const adapter = memoryQueue()
    const consume = vi.spyOn(adapter, 'consume')
    const app = await createApp({ providers: [Work], plugins: [queues({ adapter })], logger: false })
    expect(app.serving).toBe(true)
    expect(consume).toHaveBeenCalled()
    await app.close()
  })

  test('a failure sets the exit code, closes the app and is logged', async () => {
    const { logger, lines } = recordingLogger()
    await runTask({ providers: [Work], logger }, () => {
      throw new Error('no')
    })
    expect(ran).toEqual(['boot', 'shutdown'])
    expect(lines).toEqual(['error: The task failed'])
    expect(process.exitCode).toBe(1)
  })

  test('a failure at boot: the task does not run', async () => {
    const task = vi.fn()
    await runTask({ providers: [{ provide: Greeting, useFactory: () => inject(createToken('none')) }] }, task)
    expect(task).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })

  test('the default logger writes to stderr, and a failure is told with logger: false too', async () => {
    const log = vi.spyOn(console, 'log')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await runTask({ logger: false }, () => Promise.reject(new Error('quiet')))
    await runTask({}, ({ app }) => app.logger.info('to stderr'))
    expect(log).not.toHaveBeenCalled()
    expect(error.mock.calls.join()).toMatch(/quiet[\s\S]*to stderr/)
  })

  test('a task may close the app itself', async () => {
    await runTask({ providers: [Work], logger: false }, ({ app }) => app.close())
    expect(ran).toEqual(['boot', 'shutdown'])
    expect(process.exitCode).toBe(exitCode)
  })

  test('a signal that arrives during the boot: the task does not run', async () => {
    const task = vi.fn()
    await runTask(
      {
        providers: [{ provide: Greeting, useFactory: () => process.emit('SIGINT', 'SIGINT') }],
        logger: false,
      },
      task,
    )
    expect(task).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(130)
  })

  test('what the task throws because of the signal is not reported as a failure', async () => {
    const { logger, lines } = recordingLogger()
    const listeners = process.listenerCount('SIGTERM')
    await runTask({ logger }, ({ signal }) => {
      process.emit('SIGTERM', 'SIGTERM')
      signal.throwIfAborted()
    })
    expect(lines).toEqual([])
    expect(process.exitCode).toBe(143)
    expect(process.listenerCount('SIGTERM')).toBe(listeners)
  })

  test('a task is a piece of work for aroundWork', async () => {
    const seen: string[] = []
    await runTask(
      {
        logger: false,
        plugins: [
          {
            name: 'spy',
            aroundWork: (work, run) => {
              seen.push(`${work.kind} ${work.name}`)
              return run()
            },
          },
        ],
      },
      () => {},
    )
    expect(seen).toEqual(['task run'])
  })
})

describe('commands', () => {
  const given: unknown[] = []
  const plain = command({
    options: {
      name: { type: 'string', short: 'n' },
      force: { type: 'boolean' },
      tag: { type: 'string', multiple: true },
    },
    positionals: ['from', 'rest...'],
    description: 'Takes things',
    run: (args) => void given.push(args),
  })
  const typed = command({
    options: { count: { type: 'string' } },
    positionals: ['file'],
    args: z.object({ count: z.coerce.number().int().default(1), file: z.string() }),
    run: (args) => args.count + args.file.length,
  })
  beforeEach(() => {
    given.length = 0
  })

  test('options, booleans, repeated options and positionals', async () => {
    const app = await createTestApp()
    await runCommand(app, plain, ['a', '-n', 'x', '--force', '--tag', '1', '--tag=2', 'b', 'c'])
    await runCommand(app, plain, ['--no-force'])
    expect(given).toEqual([
      { name: 'x', force: true, tag: ['1', '2'], from: 'a', rest: ['b', 'c'] },
      { force: false, rest: [] },
    ])
    await app.close()
  })

  test('the schema gives the types, and run returns to a test', async () => {
    const app = await createTestApp()
    await expect(runCommand(app, typed, ['--count', '4', 'ab'])).resolves.toBe(6)
    await app.close()
  })

  test.each([
    [['--cout', '1', 'f'], "Unknown option '--cout'"],
    [['--count', '1', '--count', '2', 'f'], '--count is given more than once'],
    [['f', 'g'], 'Unexpected argument: g'],
    [['--count', 'x', 'f'], '--count: '],
    [[], '<file>: '],
    [['--help'], '--help asks'],
  ])('%j is refused', async (argv, message) => {
    const app = await createTestApp()
    const refused = runCommand(app, typed, argv)
    await expect(refused).rejects.toThrow(UsageError)
    await expect(runCommand(app, typed, argv)).rejects.toThrow(message)
    await app.close()
  })

  test('a definition that cannot work is refused', () => {
    const run = () => {}
    expect(() => command({ options: { help: { type: 'boolean' } }, run })).toThrow('every command')
    expect(() => command({ options: { a: { type: 'boolean', short: 'h' } }, run })).toThrow('every command')
    expect(() => command({ positionals: ['a...', 'b'], run })).toThrow('comes last')
    expect(() => command({ options: { a: { type: 'string' } }, positionals: ['a'], run })).toThrow(
      'two arguments',
    )
  })

  const commands = { take: plain, typed }
  const boot = vi.fn()
  const options = { logger: false as const, providers: [{ provide: Greeting, useFactory: () => boot() }] }

  test('help lists the commands, and says what one takes, without booting', async () => {
    boot.mockClear()
    await runCommands(options, commands, ['--help'])
    await runCommands(options, commands, ['take', '-h'])
    expect(out).toContain('take   Takes things')
    expect(out).toContain('Usage: take <from> <rest...> [options]')
    expect(out).toContain('-n, --name <value>')
    expect(out).toContain('--tag <value>  (may be repeated)')
    expect(boot).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  test.each([
    [[], 'Commands:'],
    [['nope'], 'Unknown command: nope'],
    [['toString'], 'Unknown command: toString'],
    [['typed'], '<file>: '],
  ])('%j ends with 1 and does not boot', async (argv, message) => {
    boot.mockClear()
    await runCommands(options, commands, argv)
    expect(err).toContain(message)
    expect(boot).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })

  test('the named command runs in the app', async () => {
    await runCommands(options, commands, ['take', 'here'])
    expect(given).toEqual([{ from: 'here', rest: [] }])
    expect(boot).toHaveBeenCalled()
  })

  test('a request-scoped provider is a clear error', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {}
    const app = await createTestApp({ providers: [PerRequest] })
    expect(() => app.get(PerRequest)).toThrow('request-scoped PerRequest was resolved outside a request')
    await app.close()
  })
})

test('with a transport, broadcast is published and nothing is heard from the other instances', async () => {
  const transport = { publish: vi.fn(async () => {}), subscribe: vi.fn() }
  await runTask({ plugins: [events({ transport })], logger: false }, ({ app }) =>
    app.get(EventBus).broadcast('seen', 1),
  )
  expect(transport.publish).toHaveBeenCalledTimes(1)
  expect(transport.subscribe).not.toHaveBeenCalled()
})

describe('the process', () => {
  test('a second signal ends at once', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as typeof process.exit)
    await runTask({ logger: false }, () => {
      process.emit('SIGINT', 'SIGINT')
      expect(exit).not.toHaveBeenCalled()
      process.emit('SIGTERM', 'SIGTERM')
    })
    // The code of the first: what the task was stopped by.
    expect(exit).toHaveBeenCalledWith(130)
  })

  test('a process with nothing left to do before the task has ended is not a success', async () => {
    await runTask({ logger: false }, () => {
      const unsettled = process.listeners('beforeExit').at(-1) as () => void
      unsettled()
      expect(process.exitCode).toBe(1)
    })
    expect(err).toContain('did not finish')
  })

  test('what keeps the process alive is named, by a timer that does not', async () => {
    const original = globalThis.setTimeout
    let warn: (() => void) | undefined
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== 5_000) return original(run, ms)
      warn = run
      return { unref: () => {} }
    }) as typeof setTimeout)
    await runTask({ logger: false }, () => {})
    warn?.()
    expect(err).toContain('the process is still running')
  })

  test('the console keeps no history when Node is told to keep none', async () => {
    const tty = process.stdin.isTTY
    process.stdin.isTTY = true
    vi.stubEnv('NODE_REPL_HISTORY', '')
    repl.history.length = 0
    try {
      const app = await createTestApp({})
      const stop = new AbortController()
      const running = runCommand(app, consoleCommand, [], stop.signal)
      await vi.waitFor(() => expect(repl.context.app).toBe(app))
      stop.abort()
      await running
      await app.close()
      expect(repl.history).toEqual([])
    } finally {
      vi.unstubAllEnvs()
      process.stdin.isTTY = tty
    }
  })

  test('a short name that parseArgs would refuse, or that two options have, is an error of the code', () => {
    const run = () => {}
    const make = (...shorts: string[]) =>
      command({
        options: Object.fromEntries(shorts.map((short, n) => [`o${n}`, { type: 'boolean', short }])),
        run,
      })
    expect(() => make('ab')).toThrow('is one character')
    expect(() => make('')).toThrow('is one character')
    expect(() => make('a', 'a')).toThrow('two options with the short name -a')
    expect(() => make('a', 'b')).not.toThrow()
  })

  test('the console has app, get and the services by their names, also after .clear', async () => {
    @Injectable()
    class Mailer {}
    const tty = process.stdin.isTTY
    process.stdin.isTTY = true
    try {
      const app = await createTestApp({ providers: [Mailer] })
      const stop = new AbortController()
      const running = runCommand(app, consoleCommand, [], stop.signal)
      await vi.waitFor(() => expect(repl.context.app).toBe(app))
      expect(repl.context.Mailer).toBe(app.get(Mailer))
      expect(repl.context.get(Mailer)).toBe(app.get(Mailer))
      const cleared: Record<string, unknown> = {}
      repl.reset(cleared)
      expect(cleared.Mailer).toBe(app.get(Mailer))
      expect(repl.history[0]).toContain('.hino_console_history')
      // A signal closes it.
      stop.abort()
      await running
      await app.close()
    } finally {
      process.stdin.isTTY = tty
    }
  })
})

describe('a given argument is never dropped', () => {
  const ran = vi.fn()
  // What the types refuse, for a command made without them: JavaScript, or a cast.
  const loose = (args: z.ZodType) =>
    command({
      options: { 'dry-run': { type: 'boolean' }, a: { type: 'string' } },
      positionals: ['rest...'],
      run: ran,
      args: args as any,
    })

  test.each([
    [z.object({ dryRun: z.boolean().default(false) }), ['--dry-run'], '--dry-run'],
    [z.object({ dryRun: z.boolean().default(false) }), ['--no-dry-run'], '--dry-run'],
    [z.object({ a: z.string() }), ['--a', '1', 'x'], '<rest>'],
    [
      z.discriminatedUnion('a', [
        z.object({ a: z.literal('1') }),
        z.object({ a: z.literal('2'), 'dry-run': z.boolean() }),
      ]),
      ['--a', '1', '--dry-run'],
      '--dry-run',
    ],
  ])('%# is refused before run', async (schema, argv, name) => {
    ran.mockClear()
    const app = await createTestApp()
    await expect(runCommand(app, loose(schema), argv)).rejects.toThrow(`does not take ${name}`)
    expect(ran).not.toHaveBeenCalled()
    await app.close()
  })

  test.each([
    [z.object({ a: z.coerce.number().default(3) }), ['--a', '3'], { a: 3 }],
    [z.object({ a: z.string() }).transform(({ a }) => ({ b: a })), ['--a', '1'], { b: '1' }],
    [z.looseObject({}), ['--dry-run'], { 'dry-run': true, rest: [] }],
    [z.object({ a: z.string().optional() }), [], {}],
  ])('%# takes what it is given', async (schema, argv, args) => {
    ran.mockClear()
    const app = await createTestApp()
    await runCommand(app, loose(schema), argv)
    expect(ran.mock.calls[0]?.[0]).toEqual(args)
    await app.close()
  })

  test('--no-help is not an argument, and a leading -- is skipped', async () => {
    const given = vi.fn()
    await runCommands({ logger: false }, { take: command({ run: given }) }, ['--', 'take', '--no-help'])
    expect(given.mock.calls[0]?.[0]).toEqual({})
    expect(process.exitCode).toBe(exitCode)
  })
})

describe('after the task', () => {
  test.each([
    ['a shutdown hook', { onApplicationShutdown: true }],
    ['the stop of a plugin', { stop: true }],
  ])('%s that fails ends with 1, and close() still resolves', async (_name, fails) => {
    const fail = () => {
      throw new Error('closing broke')
    }
    @Injectable()
    class Hooked {
      onApplicationShutdown() {
        if ('onApplicationShutdown' in fails) fail()
      }
    }
    const options = {
      logger: false as const,
      providers: [Hooked],
      plugins: 'stop' in fails ? [{ name: 'p', stop: fail }] : [],
    }
    await runTask(options, () => {})
    expect(process.exitCode).toBe(1)
    const app = await createApp(options)
    await expect(app.close()).resolves.toBeUndefined()
  })

  test('the watch for a process that lives on ends when another task starts', async () => {
    const original = globalThis.setTimeout
    const timers: object[] = []
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== 5_000) return original(run, ms)
      const timer = { unref: () => {} }
      timers.push(timer)
      return timer
    }) as typeof setTimeout)
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    await runTask({ logger: false }, () => {})
    expect(cleared).not.toHaveBeenCalledWith(timers[0])
    let finish = () => {}
    const long = runTask({ logger: false }, () => new Promise<void>((resolve) => (finish = resolve)))
    expect(cleared).toHaveBeenCalledWith(timers[0])
    await vi.waitFor(() => expect(finish.toString()).toContain('native'))
    // A short one ends beside the long one: no watch while a task runs.
    await runTask({ logger: false }, () => {})
    expect(timers).toHaveLength(1)
    finish()
    await long
    expect(timers).toHaveLength(2)
  })
})
