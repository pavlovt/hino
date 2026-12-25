import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getRequestListener } from '@hono/node-server'
import { afterEach, expect, test, vi } from 'vitest'
import { Controller, createApp, Get, Injectable, type OnApplicationShutdown } from '../../src/index.js'
import { gracefulShutdown } from '../../src/node/index.js'

// A signal that nothing else in the test process listens for, emitted on `process` as Node does.
const SIGNAL = 'SIGUSR2'

const exitCode = process.exitCode
afterEach(() => {
  process.exitCode = exitCode
})

const events: string[] = []
let asked = false

@Injectable()
class Store implements OnApplicationShutdown {
  onApplicationShutdown(signal?: string) {
    events.push(`store closed (${signal})`)
  }
}

@Controller('slow')
class Slow {
  @Get()
  async wait() {
    asked = true
    await new Promise((done) => setTimeout(done, 150))
    events.push('answered')
    return { done: true }
  }
}

/** A server of the application's own: the app under /api, something else for the rest. */
async function serveBoth() {
  const app = await createApp({ controllers: [Slow], providers: [Store], prefix: 'api', logger: false })
  const api = getRequestListener(app.fetch)
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api')) return void api(req, res)
    res.end('a page')
  })
  await new Promise<void>((done) => server.listen(0, done))
  const { port } = server.address() as AddressInfo
  return { app, server, url: `http://localhost:${port}` }
}

test('gracefulShutdown() closes a server made by hand: requests in flight finish, then the app closes', async () => {
  events.length = 0
  const { app, server, url } = await serveBoth()
  const before = process.listenerCount(SIGNAL)
  const { close } = gracefulShutdown(app, server, { signals: [SIGNAL] })
  expect(process.listenerCount(SIGNAL)).toBe(before + 1)
  expect(await (await fetch(`${url}/`)).text()).toBe('a page')

  const pending = fetch(`${url}/api/slow`)
  // Not a fixed wait: on a slow machine the request is not there yet, and is cut off.
  await vi.waitFor(() => expect(asked).toBe(true))
  const closing = close('SIGTERM')
  expect(close()).toBe(closing)
  expect(await (await pending).json()).toEqual({ done: true })
  await closing
  expect(events).toEqual(['answered', 'store closed (SIGTERM)'])
  expect(server.listening).toBe(false)
  expect(process.listenerCount(SIGNAL)).toBe(before)
  await expect(fetch(`${url}/`)).rejects.toThrow()
})

test('a signal starts it', async () => {
  events.length = 0
  const { app, server } = await serveBoth()
  gracefulShutdown(app, server, { signals: [SIGNAL] })
  process.emit(SIGNAL, SIGNAL)
  await new Promise<void>((done) => server.once('close', done))
  await app.close()
  expect(events).toEqual([`store closed (${SIGNAL})`])
})

test('a request that does not end is cut after shutdownTimeout', async () => {
  const app = await createApp({ logger: false })
  const server = createServer(() => {
    // never answers
  })
  await new Promise<void>((done) => server.listen(0, done))
  const { port } = server.address() as AddressInfo
  const { close } = gracefulShutdown(app, server, { signals: false, shutdownTimeout: 80 })
  const pending = fetch(`http://localhost:${port}/`).catch(() => 'cut')
  await new Promise((done) => setTimeout(done, 30))
  const started = Date.now()
  await close()
  expect(await pending).toBe('cut')
  expect(Date.now() - started).toBeLessThan(2000)
})

test('a server that is not listening closes the app all the same', async () => {
  events.length = 0
  const app = await createApp({ providers: [Store], logger: false })
  const { close } = gracefulShutdown(app, createServer(), { signals: false })
  await close()
  expect(events).toEqual(['store closed (undefined)'])
})
