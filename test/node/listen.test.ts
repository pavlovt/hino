import type { Server } from 'node:http'
import { expect, test } from 'vitest'
import {
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type OnApplicationShutdown,
  Sse,
} from '../../src/index.js'
import { listen } from '../../src/node/index.js'

test('listen() serves the app and shuts down gracefully', async () => {
  const events: string[] = []
  // Settles when the request has reached its handler: only then is it a request in flight.
  let arrived!: () => void
  const inHandler = new Promise<void>((resolve) => {
    arrived = resolve
  })
  @Injectable()
  class Db implements OnApplicationShutdown {
    onApplicationShutdown(signal?: string) {
      events.push(`db:down:${signal}`)
    }
  }
  @Controller()
  class Slow {
    db = inject(Db)

    @Get('slow')
    async slow() {
      arrived()
      await new Promise((done) => setTimeout(done, 150))
      events.push('slow:done')
      return { done: true }
    }
  }
  const app = await createApp({ controllers: [Slow], logger: false })
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  expect(server.port).toBeGreaterThan(0)

  const inFlight = fetch(`http://127.0.0.1:${server.port}/slow`)
  await inHandler
  const closed = server.close('SIGTERM')

  // The request that was already running still completes.
  expect(await (await inFlight).json()).toEqual({ done: true })
  await closed
  expect(events).toEqual(['slow:done', 'db:down:SIGTERM'])
  await expect(fetch(`http://127.0.0.1:${server.port}/slow`)).rejects.toThrow()
  await server.close()
})

test('an open stream does not hold the shutdown for the whole timeout', async () => {
  const state = { ended: false, disconnected: false }
  @Controller()
  class Feed {
    @Sse()
    @Get('feed')
    async *feed({ signal }: Input) {
      try {
        let count = 0
        while (!signal.aborted) {
          yield { count: count++ }
          await new Promise((done) => setTimeout(done, 20))
        }
      } finally {
        state.ended = true
      }
    }

    @Sse()
    @Get('watched')
    async *watched({ signal }: Input) {
      signal.addEventListener('abort', () => {
        state.disconnected = true
      })
      while (true) {
        yield 'tick'
        await new Promise((done) => setTimeout(done, 20))
      }
    }
  }
  const app = await createApp({ controllers: [Feed], logger: false, streamGrace: 200 })
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false, shutdownTimeout: 5_000 })

  // A client that goes away ends the handler over a real connection too.
  const watching = new AbortController()
  const watched = await fetch(`http://127.0.0.1:${server.port}/watched`, { signal: watching.signal })
  await watched.body!.getReader().read()
  watching.abort()
  await new Promise((done) => setTimeout(done, 100))
  expect(state.disconnected).toBe(true)

  const response = await fetch(`http://127.0.0.1:${server.port}/feed`)
  expect(response.headers.get('content-type')).toBe('text/event-stream')
  const reader = response.body!.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: {"count":0}\n\n')

  const started = Date.now()
  await server.close('SIGTERM')
  expect(Date.now() - started).toBeLessThan(2_000)
  expect(state.ended).toBe(true)
  // The stream was closed, not cut: the client reads to its end without an error.
  while (!(await reader.read()).done) {}
})

test('requestTimeout is the time that a whole request may take', async () => {
  const start = async (options: { requestTimeout?: number }) => {
    const app = await createApp({ logger: false })
    const listening = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false, ...options })
    const { requestTimeout } = listening.server as Server
    await listening.close()
    return requestTimeout
  }
  expect(await start({})).toBe(300_000)
  expect(await start({ requestTimeout: 3_600_000 })).toBe(3_600_000)
  expect(await start({ requestTimeout: 0 })).toBe(0)
})
