import { request } from 'node:http'
import { afterEach, expect, test, vi } from 'vitest'
import { Controller, createApp, Get, type Input, inject, type LogFields, Post, Sse } from '../../src/index.js'
import { LockAbortedError, Locks, locks, memoryStore } from '../../src/lock/index.js'
import { listen } from '../../src/node/index.js'

const ending: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const end of ending.splice(0)) await end()
})

const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))

/** An app on a real server, whose lock `export` another has. */
async function served() {
  const store = memoryStore()
  await store.acquire('export', 'another', 60_000)
  /** What each route ended with, and when it began to wait. */
  const settled: unknown[] = []
  const began = vi.fn()
  const never = vi.fn()
  const keep = async <T>(work: Promise<T>) => {
    began()
    return work.catch((error) => {
      settled.push(error)
      throw error
    })
  }

  @Controller('exports')
  class Exports {
    private locks = inject(Locks)

    @Post('wait')
    wait({ signal }: Input) {
      return keep(this.locks.run('export', never, { wait: 60_000, signal }))
    }

    @Get('stream')
    @Sse()
    async *stream({ signal }: Input) {
      yield await keep(this.locks.run('export', async () => never(), { wait: 60_000, signal }))
    }

    /** A failure that has the abort as its cause, and is one all the same. */
    @Post('refund')
    refund({ signal }: Input) {
      return keep(
        aborted(signal).then(() => {
          throw new Error('The refund failed', { cause: signal.reason })
        }),
      )
    }

    /** As `fetch(url, { signal })` in the middle of the work. */
    @Post('work')
    work({ signal }: Input) {
      const work = async () => {
        await aborted(signal)
        throw signal.reason
      }
      return keep(this.locks.run('free', work, { signal }))
    }
  }

  const faults: string[] = []
  const at = (message: string, fields?: LogFields) => void faults.push(`${message} ${fields?.path ?? ''}`)
  const app = await createApp({
    controllers: [Exports],
    plugins: [locks({ store })],
    logger: { debug: () => {}, info: () => {}, warn: at, error: at },
  })
  const { port } = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  ending.push(() => app.close())
  /** Sends a request, and goes away once its route waits. */
  const leave = async (method: string, path: string) => {
    const client = request({ port, host: '127.0.0.1', method, path })
    client.on('error', () => {})
    client.end()
    await vi.waitFor(() => expect(began).toHaveBeenCalled())
    client.destroy()
    await vi.waitFor(() => expect(settled).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return { app, store, port, settled, began, never, faults, leave }
}

test.each([
  ['POST', '/exports/wait'],
  ['GET', '/exports/stream'],
])('a client that has gone leaves the line, and is no fault to log: %s %s', async (method, path) => {
  const { app, store, settled, never, faults, leave } = await served()
  await leave(method, path)
  expect(settled[0]).toBeInstanceOf(LockAbortedError)
  expect(faults).toEqual([])
  await store.release('export', 'another')
  expect(await app.get(Locks).run('export', () => 'free')).toBe('free')
  expect(never).not.toHaveBeenCalled()
})

test.each(['/exports/refund', '/exports/work'])(
  'what else fails after the client has gone is logged: %s',
  async (path) => {
    const { faults, leave } = await served()
    await leave('POST', path)
    expect(faults).toEqual([`Unhandled error ${path}`])
  },
)

test('a stream that waits when the app closes is a 503 for the client that is there', async () => {
  const { app, port, settled, began, faults } = await served()
  const answer = fetch(`http://127.0.0.1:${port}/exports/stream`)
  await vi.waitFor(() => expect(began).toHaveBeenCalled())
  await app.close()
  expect((await answer).status).toBe(503)
  expect(settled[0]).toBeInstanceOf(LockAbortedError)
  // Closing is no fault.
  expect(faults).toEqual([])
})
