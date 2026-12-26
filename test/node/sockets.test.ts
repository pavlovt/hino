import { createServer, get } from 'node:http'
import { type AddressInfo, connect as connectTcp, Socket as TcpSocket } from 'node:net'
import { createAdaptorServer, getRequestListener } from '@hono/node-server'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { WebSocket as Client } from 'ws'
import { z } from 'zod'
import { memoryTransport } from '../../src/events/index.js'
import {
  Controller,
  Get,
  Header,
  Injectable,
  type Input,
  inject,
  type OnApplicationShutdown,
} from '../../src/index.js'
import {
  gracefulShutdown,
  type Listening,
  type ListenOptions,
  listen,
  websocket,
} from '../../src/node/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { TIMES } from '../../src/ws/connection.js'
import { type Connection, type Handlers, Socket, Sockets } from '../../src/ws/index.js'
import { ChatController, lines, type Options, socketApp } from '../ws/fixture.js'

const servers: Listening[] = []
const clients: Client[] = []
const times = { ...TIMES }
afterEach(async () => {
  Object.assign(TIMES, times)
  for (const client of clients.splice(0)) client.terminate()
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const schemas = {
  receive: { echo: z.string(), slow: z.number(), log: z.string() },
  send: { echo: z.string(), done: z.undefined() },
}

@Injectable()
class Database implements OnApplicationShutdown {
  readonly events: string[] = []
  onApplicationShutdown() {
    this.events.push('closed')
  }
}

const ends: number[] = []
let calls = 0
/** The handlers of `slow` that have begun. */
let began = 0

@Controller('echo')
class EchoController {
  private database = inject(Database)

  @Socket('', schemas)
  @Header('x-route', 'echo')
  open(_input: Input<typeof schemas>, socket: Connection<typeof schemas>): Handlers<typeof schemas> {
    calls++
    socket.join('all')
    socket.onClose(({ code }) => void ends.push(code))
    return {
      echo: (text) => socket.send('echo', text),
      slow: async (ms) => {
        began++
        await new Promise((done) => setTimeout(done, ms))
        this.database.events.push('saved')
        await socket.send('done')
      },
      log: (text) => void this.database.events.push(text),
    }
  }
}

@Controller('plain')
class PlainController {
  @Get()
  get(input: Input) {
    return { plain: true, upgrade: input.headers.upgrade }
  }
}

async function serve(options: Options = {}, listening: ListenOptions = {}) {
  ends.length = 0
  calls = 0
  began = 0
  const app = await socketApp([EchoController, ChatController, PlainController], options)
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false, ...listening })
  servers.push(server)
  return { app, server, url: `ws://127.0.0.1:${server.port}`, port: server.port }
}

function client(url: string, protocols: string[] = [], options: object = {}) {
  const socket = new Client(url, protocols, options)
  clients.push(socket)
  const messages: Array<{ event: string; data?: unknown }> = []
  socket.on('message', (data) => messages.push(JSON.parse(String(data))))
  socket.on('error', () => {})
  const opened = new Promise<void>((resolve) => socket.on('open', resolve))
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on('close', (code, reason) => resolve({ code, reason: String(reason) })),
  )
  const refused = new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve) =>
    socket.on('unexpected-response', (_request, response) => {
      let body = ''
      response.on('data', (chunk) => {
        body += chunk
      })
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }))
    }),
  )
  return {
    socket,
    messages,
    opened,
    closed,
    refused,
    send: (event: string, data?: unknown) => socket.send(JSON.stringify({ event, data })),
    /** Its side of the TCP connection. */
    tcp: () => (socket as unknown as { _socket: TcpSocket })._socket,
  }
}

const HANDSHAKE = (path: string, key = 'dGhlIHNhbXBsZSBub25jZQ==', method = 'GET') =>
  `${method} ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`

describe('listen()', () => {
  test('a real client connects: an event each way, with the headers of the app on the 101', async () => {
    const { all, logger } = lines()
    const { url } = await serve({ logger, accessLog: true, middleware: [requestId(), secureHeaders()] })
    const { socket, opened, send, messages, closed } = client(`${url}/echo`)
    let headers: Record<string, unknown> = {}
    socket.on('upgrade', (response) => {
      headers = response.headers
    })
    await opened
    expect(headers).toMatchObject({ 'x-route': 'echo', 'x-frame-options': 'SAMEORIGIN' })
    expect(headers['x-request-id']).toBeTruthy()
    // Not negotiated: a small message cannot unpack to a large one.
    expect(socket.extensions).toBe('')
    expect(socket.protocol).toBe('')
    send('echo', 'hello')
    await vi.waitFor(() => expect(messages).toEqual([{ event: 'echo', data: 'hello' }]))
    socket.close(4001)
    expect((await closed).code).toBe(4001)
    await vi.waitFor(() => expect(ends).toEqual([4001]))
    expect(all.filter((line) => line.message === 'Request')).toMatchObject([
      { fields: { status: 101, path: '/echo' } },
    ])
  })

  test('the WebSocket of Node connects, and the server takes hino.bearer and no other subprotocol', async () => {
    const { url } = await serve()
    const socket = new WebSocket(`${url}/echo`, ['hino.bearer', 'a.token'])
    await new Promise((resolve) => socket.addEventListener('open', resolve))
    expect(socket.protocol).toBe('hino.bearer')
    const closed = new Promise((resolve) => socket.addEventListener('close', resolve))
    socket.close()
    await closed
    const other = client(`${url}/echo`, ['graphql-ws'])
    // `ws` as a client: the server chose none of what it offered.
    expect((await other.closed).code).toBe(1006)
  })

  test('a refusal is the status and the headers, without a body', async () => {
    const { url } = await serve()
    const refused = await client(`${url}/chat/lobby`).refused
    expect(refused).toMatchObject({ status: 401, headers: { 'www-authenticate': 'Bearer' }, body: '' })
    expect((await client(`${url}/chat/LOBBY`, [], { headers: { 'x-user': 'ada' } }).refused).status).toBe(400)
    expect((await client(`${url}/nothing`).refused).status).toBe(404)
    const evil = await client(`${url}/echo`, [], { origin: 'https://evil.example.com' }).refused
    expect(evil.status).toBe(403)
  })

  test('other requests are answered as before, also one that offers another protocol', async () => {
    const { all, logger } = lines()
    const { port } = await serve({ logger, sockets: { transport: memoryTransport() } })
    const warnings = () => all.filter(({ level }) => level === 'warn').map(({ message }) => message)
    const ask = (headers: Record<string, string>) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const request = get({ port, host: '127.0.0.1', path: '/plain', headers }, (response) => {
          let body = ''
          response.on('data', (chunk) => {
            body += chunk
          })
          response.on('end', () => resolve({ status: response.statusCode!, body }))
        })
        request.on('error', reject)
      })
    expect(await ask({})).toEqual({ status: 200, body: '{"plain":true}' })
    // What Java's client sends to every server it does not know. Node can tell since 22.21 and 24.9.
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
    if (major > 24 || (major === 24 && minor >= 9) || (major === 22 && minor >= 21)) {
      const h2c = { connection: 'Upgrade, HTTP2-Settings', upgrade: 'h2c', 'http2-settings': 'AAEAAEAA' }
      expect(await ask(h2c)).toEqual({ status: 200, body: '{"plain":true,"upgrade":"h2c"}' })
      expect(warnings()).toEqual([])
    } else {
      expect(await ask({ connection: 'Upgrade', upgrade: 'h2c' })).toEqual({ status: 400, body: '' })
      expect(warnings()).toEqual([expect.stringContaining('Node 22.21')])
    }
  })

  test('a message over maxMessage closes with 1009', async () => {
    const { all, logger } = lines()
    const { url } = await serve({ logger, sockets: { maxMessage: 1024 } })
    const { opened, send, closed } = client(`${url}/echo`)
    await opened
    send('echo', 'x'.repeat(2000))
    expect((await closed).code).toBe(1009)
    await vi.waitFor(() => expect(ends).toEqual([1009]))
    expect(all.filter((line) => line.message.includes('maxMessage'))).toHaveLength(1)
  })

  test('on a Node that cannot tell WebSockets from other protocols, one line says so', async () => {
    vi.doMock('@hono/node-server', async (original) => {
      const real = await original<typeof import('@hono/node-server')>()
      const serve: typeof real.serve = (...args) => {
        const server = real.serve(...args)
        Reflect.deleteProperty(server, 'shouldUpgradeCallback')
        return server
      }
      return { ...real, serve }
    })
    vi.resetModules()
    try {
      const { listen: fresh } = await import('../../src/node/index.js')
      const warned = async (controllers: Parameters<typeof socketApp>[0]) => {
        const { all, logger } = lines()
        const app = await socketApp(controllers, { logger, sockets: { transport: memoryTransport() } })
        await (await fresh(app, { port: 0, hostname: '127.0.0.1', signals: false })).close()
        return all.filter(({ level }) => level === 'warn').map(({ message }) => message)
      }
      expect(await warned([EchoController])).toEqual([expect.stringContaining('Node 22.21 and 24.9 do not')])
      expect(await warned([PlainController])).toEqual([])
    } finally {
      vi.doUnmock('@hono/node-server')
      vi.resetModules()
    }
  })

  test('without `ws`, the start says what to install', async () => {
    vi.doMock('ws', () => {
      throw new Error('Cannot find package')
    })
    vi.resetModules()
    try {
      const { websocket: fresh } = await import('../../src/node/sockets.js')
      await expect(fresh(await socketApp([EchoController]))).rejects.toThrow('npm install ws')
      expect(await fresh(await createTestApp({ controllers: [PlainController] }))).toBeUndefined()
    } finally {
      vi.doUnmock('ws')
      vi.resetModules()
    }
  })
})

describe('a request that is no handshake for the server', () => {
  const answer = (port: number, request: string) =>
    new Promise<string>((resolve) => {
      const tcp = connectTcp(port, '127.0.0.1')
      connections.push(tcp)
      tcp.on('error', () => {})
      tcp.once('data', (data) => resolve(String(data).split('\r\n')[0]!))
      tcp.write(request)
    })
  const connections: TcpSocket[] = []
  afterEach(() => {
    for (const tcp of connections.splice(0)) tcp.destroy()
  })

  test('takes no place, though its connection stays: without `Connection: Upgrade`, HEAD and POST', async () => {
    const { port, url } = await serve({ sockets: { maxPerCaller: 1 } })
    const without = HANDSHAKE('/echo').replace('Connection: Upgrade', 'Connection: keep-alive')
    for (let i = 0; i < 3; i++) expect(await answer(port, without)).toContain(' 426 ')
    expect(await answer(port, HANDSHAKE('/echo', undefined, 'HEAD'))).toContain(' 426 ')
    // An ordinary POST, to a path that has none: not made a GET.
    expect(await answer(port, HANDSHAKE('/echo', undefined, 'POST'))).toContain(' 404 ')
    expect(calls).toBe(0)
    await client(`${url}/echo`).opened
    expect(calls).toBe(1)
  })

  test('gives its place back, when it comes through a server that upgrades nothing', async () => {
    const { app, url } = await serve({ sockets: { maxPerCaller: 1 } })
    const plain = createServer(getRequestListener(app.fetch))
    await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve))
    const { port } = plain.address() as AddressInfo
    for (let i = 0; i < 2; i++) expect(await answer(port, HANDSHAKE('/echo'))).toContain(' 500 ')
    expect(ends).toEqual([1006, 1006])
    // Like the event of a server, but not of one that the adapter knows.
    const socket = new TcpSocket()
    const request = new Request('http://x/echo', { headers: { connection: 'upgrade', upgrade: 'websocket' } })
    expect((await app.fetch(request, { incoming: { socket } })).status).toBe(500)
    expect(ends).toEqual([1006, 1006, 1006])
    expect(socket.listenerCount('close')).toBe(new TcpSocket().listenerCount('close'))
    await client(`${url}/echo`).opened
    plain.closeAllConnections()
    plain.close()
  })
})

describe('a real connection', () => {
  test('whose client answers no ping is cut', async () => {
    TIMES.ping = 60
    const { url } = await serve({ sockets: { maxAge: false } })
    const { opened, tcp } = client(`${url}/echo`)
    await opened
    tcp().pause()
    await vi.waitFor(() => expect(ends).toEqual([1006]), { timeout: 3_000 })
  })

  test('that is healthy stays, though its handler takes many times the ping interval', async () => {
    TIMES.ping = 300
    const { url } = await serve({ sockets: { maxAge: false } })
    const { opened, send, messages, closed } = client(`${url}/echo`)
    await opened
    send('slow', 1_500)
    send('echo', 'after')
    let ended = false
    void closed.then(() => {
      ended = true
    })
    await vi.waitFor(() => expect(messages).toHaveLength(2), { timeout: 5_000 })
    expect(messages).toEqual([{ event: 'done' }, { event: 'echo', data: 'after' }])
    // And it is still asked, and still answers.
    await new Promise((done) => setTimeout(done, 900))
    expect(ended).toBe(false)
    expect(ends).toEqual([])
  })

  test('whose handler never ends is closed by maxAge, and the client hears the code', async () => {
    const { url } = await serve({ sockets: { maxAge: 300 } })
    const { opened, send, closed } = client(`${url}/echo`)
    await opened
    send('slow', 2_000)
    expect(await closed).toEqual({ code: 1000, reason: 'Reconnect' })
    await vi.waitFor(() => expect(ends).toEqual([1000]))
  })

  test('whose client reads nothing is cut at maxBuffered', async () => {
    const { app, server, url } = await serve({ sockets: { maxBuffered: 1000 } })
    let tcp!: TcpSocket
    server.server.once('connection', (socket: TcpSocket) => {
      tcp = socket
    })
    const { opened, messages } = client(`${url}/echo`)
    await opened
    const room = app.get(Sockets).of(EchoController, 'open').room('all')
    await room.send('echo', 'one')
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    // As when the system takes no more, which on loopback is after many megabytes.
    tcp.cork()
    await room.send('echo', 'x'.repeat(2_000))
    expect(tcp.destroyed).toBe(false)
    await room.send('echo', 'y')
    expect(tcp.destroyed).toBe(true)
    await vi.waitFor(() => expect(ends).toEqual([1006]))
  })

  test('that is reset between the handshake and the answer gives its place back', async () => {
    const { app, port, url } = await serve({ sockets: { maxPerCaller: 1 } })
    // Refused by `ws` after the route has answered: the key is not one.
    const bad = connectTcp(port, '127.0.0.1')
    bad.write(HANDSHAKE('/echo', 'x'))
    await new Promise((resolve) => bad.on('close', resolve).resume())
    await vi.waitFor(() => expect(ends).toEqual([1006]))
    // Reset at once: the route's method may not have been called yet.
    for (let i = 0; i < 5; i++) {
      const tcp = connectTcp(port, '127.0.0.1')
      await new Promise((resolve) => tcp.on('connect', resolve))
      tcp.on('error', () => {})
      tcp.write(HANDSHAKE('/echo'))
      tcp.resetAndDestroy()
    }
    await vi.waitFor(async () => {
      const next = client(`${url}/echo`)
      await Promise.race([
        next.opened,
        next.refused.then(() => {
          throw new Error('still taken')
        }),
      ])
    })
    expect(app.closing).toBe(false)
  })

  test('that sends a frame together with the handshake has it handled', async () => {
    const { app, port } = await serve()
    const tcp = connectTcp(port, '127.0.0.1')
    const text = Buffer.from('{"event":"log","data":"early"}')
    const mask = Buffer.from([1, 2, 3, 4])
    const masked = text.map((byte, index) => byte ^ mask[index % 4]!)
    tcp.write(
      Buffer.concat([Buffer.from(HANDSHAKE('/echo')), Buffer.from([0x81, 0x80 | text.length]), mask, masked]),
    )
    await vi.waitFor(() => expect(app.get(Database).events).toEqual(['early']))
    tcp.destroy()
  })
})

describe('the shutdown', () => {
  test('of listen() ends with a socket open, and the client sees 1001', async () => {
    const { server, url } = await serve()
    const { opened, closed } = client(`${url}/echo`)
    await opened
    const start = performance.now()
    await server.close()
    expect(performance.now() - start).toBeLessThan(1_500)
    expect(await closed).toEqual({ code: 1001, reason: 'Server shutting down' })
  })

  test('cuts a client that never answers after the grace', async () => {
    const { server, url } = await serve({ streamGrace: 150 })
    const { opened, tcp } = client(`${url}/echo`)
    await opened
    tcp().pause()
    const start = performance.now()
    await server.close()
    const took = performance.now() - start
    expect(took).toBeGreaterThan(120)
    expect(took).toBeLessThan(2_000)
    expect(ends).toEqual([1006])
  })

  test('gives a running handler the time of a request in flight before the database goes', async () => {
    const { app, server, url } = await serve({ streamGrace: 50 })
    const { opened, send, closed } = client(`${url}/echo`)
    await opened
    send('slow', 400)
    send('log', 'after the close')
    await vi.waitFor(() => expect(began).toBe(1))
    const closing = server.close()
    expect((await closed).code).toBe(1001)
    await closing
    expect(app.get(Database).events).toEqual(['saved', 'closed'])
  })

  test('does not wait longer than shutdownTimeout for a handler, and closes the app then', async () => {
    const { app, server, url } = await serve({}, { shutdownTimeout: 100 })
    const { opened, send } = client(`${url}/echo`)
    await opened
    send('slow', 600)
    await vi.waitFor(() => expect(began).toBe(1))
    await server.close()
    // The app itself gives it a few seconds more, as it does an idempotent request.
    expect(app.get(Database).events).toEqual(['saved', 'closed'])
  })

  test('cuts an upgrade that waits in front of its route, and leaves an open socket its grace', async () => {
    let waits = 0
    const { server, url } = await serve(
      {
        streamGrace: 600,
        middleware: [
          async (c, next) => {
            if (c.req.query('wait') === undefined) return next()
            waits++
            await new Promise(() => {})
          },
        ],
      },
      { shutdownTimeout: 200 },
    )
    const open = client(`${url}/echo`)
    await open.opened
    // It does not answer the close, so it is there until the grace is over.
    open.tcp().pause()
    const stuck = client(`${url}/echo?wait`)
    await vi.waitFor(() => expect(waits).toBe(1))
    const start = performance.now()
    const closing = server.close()
    expect((await stuck.closed).code).toBe(1006)
    expect(performance.now() - start).toBeLessThan(550)
    expect(ends).toEqual([])
    await closing
    expect(performance.now() - start).toBeGreaterThan(550)
    expect(ends).toEqual([1006])
  })

  test('ends though the method of an upgrade does not', async () => {
    let release!: () => void
    @Controller('never')
    class Never {
      @Socket()
      open() {
        return new Promise<void>((resolve) => {
          release = resolve
        })
      }
    }
    const app = await socketApp([Never], { streamGrace: 100 })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    const { refused } = client(`ws://127.0.0.1:${server.port}/never`)
    await vi.waitFor(() => expect(release).toBeDefined())
    const down = new Promise((resolve) => server.server.once('close', resolve))
    const closing = server.close()
    expect((await refused).status).toBe(503)
    // `closeAllConnections()` does not know such a connection, so this is what ends the server.
    await down
    release()
    await closing
  })
})

test('websocket(app) is for a server of the application, with gracefulShutdown()', async () => {
  ends.length = 0
  const app = await socketApp([EchoController])
  const option = await websocket(app)
  const server = createAdaptorServer({ fetch: app.fetch, websocket: option! })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const { opened, send, messages, closed } = client(`ws://127.0.0.1:${port}/echo`)
  await opened
  send('echo', 'x')
  await vi.waitFor(() => expect(messages).toHaveLength(1))
  // A request that did not come through the server cannot be upgraded.
  const inside = await app.request('/echo', { headers: { connection: 'upgrade', upgrade: 'websocket' } })
  expect(inside.status).toBe(500)
  await gracefulShutdown(app, server as never, { signals: false }).close()
  expect((await closed).code).toBe(1001)
})
