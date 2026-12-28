import { afterEach, describe, expect, test, vi } from 'vitest'
import { createWorker } from '../src/cloudflare/index.js'
import { createApp, Injectable, type LogFields, Logger } from '../src/index.js'
import { gracefulShutdown, type ShutdownOptions } from '../src/node/index.js'
import { Cron, schedule } from '../src/schedule/index.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('gracefulShutdown() with a time that no timer can take', () => {
  const warnings: Array<{ message: string; fields: LogFields | undefined }> = []
  class Kept extends Logger {
    debug(): void {}
    info(): void {}
    error(): void {}
    warn(message: string, fields?: LogFields): void {
      warnings.push({ message, fields })
    }
  }

  /** How a shutdown ends whose requests take `busy` milliseconds. */
  const shutdown = async (options: ShutdownOptions, busy: number) => {
    const app = await createApp({ logger: new Kept() })
    const cut = vi.fn()
    const server = { close: (done?: () => void) => setTimeout(done!, busy), closeAllConnections: cut }
    const { close } = gracefulShutdown(app, server, { signals: false, ...options })
    vi.useFakeTimers()
    const closed = close()
    await vi.advanceTimersByTimeAsync(busy)
    await closed
    vi.useRealTimers()
    return cut.mock.calls.length
  }

  test('takes the longest one for a longer time, and does not cut the requests at once', async () => {
    expect(await shutdown({ shutdownTimeout: Number.POSITIVE_INFINITY }, 5_000)).toBe(0)
    expect(await shutdown({ shutdownTimeout: 3_000_000_000 }, 5_000)).toBe(0)
  })

  test('takes the default for what is no number, and says so', async () => {
    warnings.length = 0
    expect(await shutdown({ shutdownTimeout: Number.NaN }, 5_000)).toBe(0)
    expect(warnings).toEqual([
      { message: expect.stringContaining('shutdownTimeout'), fields: { given: 'NaN', taken: 10_000 } },
    ])
  })

  test('cuts after the time that was given, also as a text', async () => {
    expect(await shutdown({ shutdownTimeout: 1_000 }, 5_000)).toBe(1)
    expect(await shutdown({ shutdownTimeout: '1000' as unknown as number }, 5_000)).toBe(1)
  })

  test('does not end the process at once after a signal, when the times add up to too much', async () => {
    const app = await createApp({ logger: false })
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const server = { close: (done?: () => void) => setTimeout(done!, 5_000) }
    gracefulShutdown(app, server, { signals: ['SIGUSR2'], shutdownTimeout: 2_147_483_647 })
    vi.useFakeTimers()
    process.emit('SIGUSR2', 'SIGUSR2')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(exit).not.toHaveBeenCalled()
    exit.mockRestore()
  })
})

test('a Cron Trigger finds the job whose numbers begin with a 0', async () => {
  const ran: string[] = []
  @Injectable()
  class Jobs {
    @Cron('05 03 01 01 *')
    run() {
      ran.push('ran')
    }
  }
  const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule()] })
  const event = { cron: '5 3 1 1 *', scheduledTime: Date.now(), noRetry: () => {} }
  await worker.scheduled(event, {} as never, { waitUntil() {} })
  expect(ran).toEqual(['ran'])
})
