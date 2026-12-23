import { afterEach, expect, test, vi } from 'vitest'
import { createApp, Injectable, type LoggerLike, type OnApplicationShutdown } from '../../src/index.js'
import { listen } from '../../src/node/index.js'

// A signal that nothing else in the test process listens for. It is emitted on `process`, as
// Node does when the signal arrives, so no real signal is sent.
const SIGNAL = 'SIGUSR2'
const send = () => process.emit(SIGNAL, SIGNAL)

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

/**
 * The handler of a signal sets a last-resort timer that ends the process. It is found here,
 * so that a test can run it by hand, and it is always cleared: the test process lives on.
 */
function lastResort(after: number) {
  const timers: Array<{ handle: ReturnType<typeof setTimeout>; run: () => void }> = []
  const original = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
    const handle = original(run, ms)
    if (ms === after) timers.push({ handle, run })
    return handle
  }) as typeof setTimeout)
  return {
    timers,
    clear() {
      for (const timer of timers) clearTimeout(timer.handle)
    },
  }
}

const exitCode = process.exitCode
afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = exitCode
})

test('a signal shuts the app down, and its listener is removed', async () => {
  const events: string[] = []
  @Injectable()
  class Db implements OnApplicationShutdown {
    onApplicationShutdown(signal?: string) {
      events.push(`db:down:${signal}`)
    }
  }
  const { logger, lines } = recordingLogger()
  const app = await createApp({ providers: [Db], logger })
  const before = process.listenerCount(SIGNAL)
  const timer = lastResort(100 + 10_000)
  const cleared = vi.spyOn(globalThis, 'clearTimeout')
  const server = await listen(app, {
    port: 0,
    hostname: '127.0.0.1',
    signals: [SIGNAL],
    shutdownTimeout: 100,
  })
  expect(process.listenerCount(SIGNAL)).toBe(before + 1)

  send()
  // The same shutdown as the one the signal began.
  await server.close()
  await new Promise((done) => setTimeout(done, 10))
  // A shutdown that ended is not one that timed out: the last resort is called off.
  expect(timer.timers).toHaveLength(1)
  expect(cleared).toHaveBeenCalledWith(timer.timers[0]!.handle)
  timer.clear()

  expect(events).toEqual([`db:down:${SIGNAL}`])
  expect(lines).toContain('info: Shutting down')
  expect(process.listenerCount(SIGNAL)).toBe(before)
  expect(timer.timers).toHaveLength(1)
  await expect(fetch(`http://127.0.0.1:${server.port}/`)).rejects.toThrow()
})

test('`signals: false` installs no listener', async () => {
  const app = await createApp({ logger: false })
  const before =
    process.listenerCount(SIGNAL) + process.listenerCount('SIGTERM') + process.listenerCount('SIGINT')
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  expect(
    process.listenerCount(SIGNAL) + process.listenerCount('SIGTERM') + process.listenerCount('SIGINT'),
  ).toBe(before)
  await server.close()
})

test('a shutdown that fails is logged and the process is to exit with 1', async () => {
  const { logger, lines } = recordingLogger()
  const app = await createApp({ logger })
  const timer = lastResort(100 + 10_000)
  const server = await listen(app, {
    port: 0,
    hostname: '127.0.0.1',
    signals: [SIGNAL],
    shutdownTimeout: 100,
  })
  const close = vi.spyOn(app, 'close').mockRejectedValueOnce(new Error('the database would not close'))

  send()
  await expect(server.close()).rejects.toThrow('the database would not close')
  // The handler's own `catch` runs after this one.
  await new Promise((done) => setTimeout(done, 10))
  timer.clear()

  expect(lines).toContain('error: Shutdown failed')
  expect(process.exitCode).toBe(1)
  close.mockRestore()
  await app.close()
})

test('a shutdown that does not end in time exits the process', async () => {
  const { logger, lines } = recordingLogger()
  const app = await createApp({ logger })
  // The delay, the timeout for requests in flight, and the time the app has to close.
  const timer = lastResort(30 + 100 + 400)
  const server = await listen(app, {
    port: 0,
    hostname: '127.0.0.1',
    signals: [SIGNAL],
    shutdownTimeout: 100,
    shutdownDelay: 30,
    closeTimeout: 400,
  })
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)

  send()
  await server.close()
  timer.clear()
  expect(exit).not.toHaveBeenCalled()

  // What the timer would do, had the process still been alive.
  timer.timers[0]!.run()
  expect(lines).toContain('error: Shutdown timed out; exiting')
  expect(exit).toHaveBeenCalledWith(1)
})

test('a port that is taken rejects, and leaves no listener behind', async () => {
  const first = await listen(await createApp({ logger: false }), {
    port: 0,
    hostname: '127.0.0.1',
    signals: false,
  })
  const before = process.listenerCount(SIGNAL)
  await expect(
    listen(await createApp({ logger: false }), {
      port: first.port,
      hostname: '127.0.0.1',
      signals: [SIGNAL],
    }),
  ).rejects.toThrow(/EADDRINUSE/)
  expect(process.listenerCount(SIGNAL)).toBe(before)
  await first.close()
})
