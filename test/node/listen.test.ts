import type { Server } from 'node:http'
import { connect } from 'node:net'
import { expect, test, vi } from 'vitest'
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
import { Socket, sockets } from '../../src/ws/index.js'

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

/** One connection, held open: what is sent on it and whether the server has closed it. */
async function keptAlive(port: number) {
  const socket = connect(port, '127.0.0.1')
  let received = ''
  let ended = false
  socket.on('data', (chunk) => {
    received += chunk
  })
  // A connection that is cut may end with a reset, which is a close all the same.
  socket.on('error', () => {})
  const closed = new Promise<void>((done) => {
    socket.once('close', () => {
      ended = true
      done()
    })
  })
  const request = async () => {
    received = ''
    socket.write('GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n')
    await vi.waitFor(() => expect(received).toContain('"status"'))
    return received.split('\r\n')[0]
  }
  return { request, closed, ended: () => ended, destroy: () => socket.destroy() }
}

test('keepAliveTimeout is the time that an idle connection stays open', { timeout: 20_000 }, async () => {
  const start = async (options: { keepAliveTimeout?: number; shutdownTimeout?: number }) => {
    const app = await createApp({ logger: false, health: true })
    return listen(app, { port: 0, hostname: '127.0.0.1', signals: false, ...options })
  }
  const servers = [
    await start({ keepAliveTimeout: 65_000 }),
    await start({ keepAliveTimeout: 100 }),
    await start({}),
  ] as const
  const long = await keptAlive(servers[0].port)
  const short = await keptAlive(servers[1].port)
  const usual = await keptAlive(servers[2].port)
  try {
    expect(await long.request()).toBe('HTTP/1.1 200 OK')
    await short.request()
    // Last, so that the others have been idle for longer when Node's default closes this one.
    await usual.request()

    await usual.closed
    expect(short.ended()).toBe(true)
    expect(long.ended()).toBe(false)
    expect(await long.request()).toBe('HTTP/1.1 200 OK')

    // The shutdown closes the idle connection, long before its own time and the shutdown's.
    const started = Date.now()
    await servers[0].close()
    await long.closed
    expect(Date.now() - started).toBeLessThan(5_000)
  } finally {
    for (const connection of [long, short, usual]) connection.destroy()
    await Promise.all(servers.map((server) => server.close()))
  }
})

test('keepAliveTimeout is set with WebSockets too, and Node checks it', async () => {
  @Controller()
  class Echo {
    @Socket('echo')
    echo() {
      return {}
    }
  }
  const app = await createApp({ controllers: [Echo], logger: false, plugins: [sockets()] })
  const options = { port: 0, hostname: '127.0.0.1', signals: false } as const
  const listening = await listen(app, { ...options, keepAliveTimeout: 65_000 })
  expect((listening.server as Server).keepAliveTimeout).toBe(65_000)
  await listening.close()
  const other = await createApp({ logger: false })
  await expect(listen(other, { ...options, keepAliveTimeout: -1 })).rejects.toThrow(RangeError)
  await other.close()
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
