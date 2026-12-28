// The edges of an upgrade, over real connections.
import { spawnSync } from 'node:child_process'
import { request } from 'node:http'
import { connect as connectTcp, type Socket as TcpSocket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { WebSocket as Client } from 'ws'
import { z } from 'zod'
import {
  All,
  Controller,
  clientAddress,
  type ExecutionContext,
  Get,
  Post,
  UseGuards,
} from '../../src/index.js'
import { type Listening, listen } from '../../src/node/index.js'
import { type Connection, Socket, Sockets } from '../../src/ws/index.js'
import { lines, type Options, socketApp } from '../ws/fixture.js'

const servers: Listening[] = []
const clients: Client[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) client.terminate()
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

let began = 0
let calls = 0
/** The server's side of the connection. */
let tcp: TcpSocket
const handled: number[] = []
let go: () => void = () => {}
const addresses: unknown[] = []
const wait = () =>
  new Promise<void>((resolve) => {
    began++
    go = resolve
  })

@Controller('edge')
class Edge {
  @Socket('open', { send: { text: z.string() } })
  open(_input: unknown, socket: Connection<{ send: { text: z.ZodString } }>) {
    addresses.push(clientAddress(socket.c))
    socket.join('all')
  }

  @Socket('guarded')
  @UseGuards(async (_context: ExecutionContext) => {
    await wait()
    return true
  })
  guarded() {
    calls++
  }

  @Socket('private', { send: { text: z.string() } })
  async private(_input: unknown, socket: Connection<{ send: { text: z.ZodString } }>) {
    await socket.send('text', 'private')
    await wait()
  }

  @Socket('busy', { receive: { n: z.number() } })
  busy() {
    return {
      n: async (n: number) => {
        handled.push(n)
        if (n === 0) await wait()
      },
    }
  }

  @Socket('dropped')
  dropped() {
    tcp.destroy()
  }
}

const ran: string[] = []
@Controller('plain')
class Plain {
  @Get()
  get() {
    ran.push('GET')
    return 'got'
  }
  @Post()
  post() {
    ran.push('POST')
    return 'posted'
  }
  @All('any')
  any() {
    return 'any'
  }
}

async function serve(options: Options = {}) {
  began = 0
  calls = 0
  ran.length = 0
  addresses.length = 0
  handled.length = 0
  const app = await socketApp([Edge, Plain], options)
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  servers.push(server)
  return { app, server, url: `ws://127.0.0.1:${server.port}` }
}

/** `open`, or the status that refused it. */
function open(
  url: string,
  options: { origin?: string; headers?: Record<string, string> } = {},
  protocols: string[] = [],
) {
  const client = new Client(url, protocols, options)
  clients.push(client)
  client.on('error', () => {})
  return new Promise<number | 'open'>((resolve) => {
    client.on('open', () => resolve('open'))
    client.on('unexpected-response', (_request, answer) => resolve(answer.statusCode!))
  })
}

describe('a method that fails after its upgrade was refused', () => {
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(new URL('late-upgrade.fixture.ts', import.meta.url)), ...args],
      { encoding: 'utf8', timeout: 60_000 },
    )

  test('does not end the process', () => {
    const { status, stdout, stderr } = run()
    expect(stdout, stderr).toContain(' 503 ')
    expect(stdout, stderr).toContain('alive')
    expect(status).toBe(0)
  }, 70_000)

  test('and this would show it, if it did', () => {
    const { status, stdout, stderr } = run('control')
    expect(status).not.toBe(0)
    expect(stdout).not.toContain('alive')
    expect(stderr).toContain('nobody waits')
  }, 70_000)
})

describe('a page of http, behind a proxy that ends TLS', () => {
  const headers = { host: 'app.example.com', 'x-forwarded-proto': 'https' }
  const http = { origin: 'http://app.example.com', headers }
  const https = { origin: 'https://app.example.com', headers }

  test('opens no socket when trustProxy says that the header counts', async () => {
    for (const trustProxy of [1, ['127.0.0.0/8']]) {
      const { url } = await serve({ trustProxy })
      expect(await open(`${url}/edge/open`, http)).toBe(403)
      expect(await open(`${url}/edge/open`, https)).toBe('open')
      // Said by the proxy: the page and the app are both of http.
      const plain = { ...headers, 'x-forwarded-proto': 'http' }
      expect(await open(`${url}/edge/open`, { ...http, headers: plain })).toBe('open')
      // The outermost proxy is the first in a list.
      const list = { ...headers, 'x-forwarded-proto': 'https, http' }
      expect(await open(`${url}/edge/open`, { ...http, headers: list })).toBe(403)
      // The same in the header of the standard.
      const { host } = headers
      for (const [forwarded, answer] of [
        ['for=192.0.2.1;proto=https;by=10.0.0.1, for=10.0.0.1;proto=http', 403],
        ['Proto="HTTPS"', 403],
        ['for=192.0.2.1;proto=http', 'open'],
        ['for=192.0.2.1;host=proto=https.example.com', 'open'],
      ] as const) {
        expect(await open(`${url}/edge/open`, { ...http, headers: { host, forwarded } })).toBe(answer)
      }
    }
  })

  test('goes on without trustProxy, and one line in the log says what is seen', async () => {
    for (const trustProxy of [undefined, ['10.0.0.0/8']]) {
      const { all, logger } = lines()
      const { url } = await serve({ logger, trustProxy })
      expect(await open(`${url}/edge/open`, https)).toBe('open')
      expect(all.filter(({ message }) => message.includes('X-Forwarded-Proto'))).toHaveLength(0)
      expect(await open(`${url}/edge/open`, http)).toBe('open')
      expect(await open(`${url}/edge/open`, http)).toBe('open')
      expect(all.filter(({ message }) => message.includes('X-Forwarded-Proto'))).toMatchObject([
        { level: 'warn', message: expect.stringContaining('trustProxy') },
      ])
    }
  })
})

test('without a rate, what a client sends to a busy handler waits with the client, not in the process', async () => {
  const { server, url } = await serve({ sockets: { rate: false } })
  server.server.once('connection', (connection: TcpSocket) => {
    tcp = connection
  })
  expect(await open(`${url}/edge/busy`)).toBe('open')
  const client = clients.at(-1)!
  // Small ones, for they come many to a read, and 14 MB in all.
  const count = 400_000
  for (let n = 0; n < count; n++) client.send(`{"event":"n","data":${n}}`)
  await vi.waitFor(() => expect(began).toBe(1))
  // Nothing more leaves the client: the system's own buffers are full.
  let left = -1
  while (left !== client.bufferedAmount) {
    left = client.bufferedAmount
    await new Promise((done) => setTimeout(done, 300))
  }
  // All that the process has read, and so more than what waits in it.
  expect(tcp.bytesRead).toBeLessThan(512 * 1024)
  expect(handled).toEqual([0])
  // And none is lost.
  go()
  await vi.waitFor(() => expect(handled).toHaveLength(count), { timeout: 40_000, interval: 100 })
  expect(handled.every((n, i) => n === i)).toBe(true)
}, 60_000)

test('a caller who signs out while the socket opens gets the close alone', async () => {
  const { app, url } = await serve({ sockets: { caller: () => 'ada' } })
  const opening = open(`${url}/edge/private`)
  const client = clients.at(-1)!
  const messages: string[] = []
  client.on('message', (data) => messages.push(String(data)))
  const closed = new Promise((resolve) =>
    client.on('close', (code, reason) => resolve([code, String(reason)])),
  )
  await vi.waitFor(() => expect(began).toBe(1))
  await app.get(Sockets).disconnect('ada')
  go()
  expect(await opening).toBe('open')
  expect(await closed).toEqual([4401, 'Signed out'])
  expect(messages).toEqual([])
})

test('an origin that is no web page is not the same host', async () => {
  const { url } = await serve()
  for (const scheme of ['ws', 'ftp', 'custom']) {
    const headers = { host: 'app.example.com' }
    expect(await open(`${url}/edge/open`, { origin: `${scheme}://app.example.com`, headers }), scheme).toBe(
      403,
    )
  }
})

test('a request of another method is not made a GET, whatever its Upgrade header says', async () => {
  const { server } = await serve()
  const ask = (method: string, path: string) =>
    new Promise<string>((resolve, reject) => {
      const asked = request(
        {
          host: '127.0.0.1',
          port: server.port,
          method,
          path,
          headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13' },
        },
        (answer) => {
          let body = ''
          answer.on('data', (chunk) => {
            body += chunk
          })
          answer.on('end', () => resolve(`${answer.statusCode} ${body}`))
        },
      )
      asked.on('error', reject)
      asked.end()
    })
  expect(await ask('POST', '/plain')).toBe('201 posted')
  expect(await ask('DELETE', '/plain')).toMatch(/^40[45] /)
  expect(ran).toEqual(['POST'])
})

describe('a connection that has ended', () => {
  /** What the access log says of the one request, and that nothing was an error. */
  const statusOf = async (all: ReturnType<typeof lines>['all']) => {
    const found = () => all.filter(({ message }) => message === 'Request')
    await vi.waitFor(() => expect(found()).toHaveLength(1))
    expect(all.filter(({ level }) => level === 'error')).toEqual([])
    return found()[0]!.fields.status
  }

  // From the server's side: Node reads nothing before the upgrade, so it does not see a client leave.
  test.each([[[]], [['hino.bearer', 'a.token']]])(
    'while the guards ran: the method does not run (%j)',
    async (protocols: string[]) => {
      const { all, logger } = lines()
      const { server, url } = await serve({ logger, accessLog: true })
      server.server.once('connection', (socket: TcpSocket) => {
        tcp = socket
      })
      void open(`${url}/edge/guarded`, {}, protocols)
      await vi.waitFor(() => expect(began).toBe(1), { timeout: 10_000 })
      tcp.destroy()
      await new Promise((done) => setTimeout(done, 50))
      go()
      expect(await statusOf(all)).toBe(503)
      expect(calls).toBe(0)
    },
  )

  test('as the method returned: it is no 101 in the log', async () => {
    const { all, logger } = lines()
    const { server, url } = await serve({ logger, accessLog: true })
    server.server.once('connection', (socket: TcpSocket) => {
      tcp = socket
    })
    void open(`${url}/edge/dropped`)
    expect(await statusOf(all)).toBe(503)
  })
})

test('a bearer token as a subprotocol keeps the address of the client', async () => {
  const { url } = await serve()
  expect(await open(`${url}/edge/open`, {}, ['hino.bearer', 'a.token'])).toBe('open')
  expect(addresses).toEqual(['127.0.0.1'])
})

test('maxBuffered is in bytes, not in characters', async () => {
  const { app, server, url } = await serve({ sockets: { maxBuffered: 1_000 } })
  server.server.once('connection', (socket: TcpSocket) => {
    tcp = socket
  })
  expect(await open(`${url}/edge/open`)).toBe('open')
  await vi.waitFor(() => expect(tcp).toBeDefined())
  const room = app.get(Sockets).of(Edge, 'open').room('all')
  tcp.cork()
  // 800 characters, and 2400 bytes.
  await room.send('text', '\u20ac'.repeat(800))
  expect(tcp.destroyed).toBe(false)
  await room.send('text', 'x')
  expect(tcp.destroyed).toBe(true)
})

test('the connection of a raw client that sends no key is not kept', async () => {
  const { server } = await serve()
  const tcp = connectTcp(server.port, '127.0.0.1')
  tcp.on('error', () => {})
  tcp.write(
    'POST /plain HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: close, Upgrade\r\nContent-Length: 0\r\n\r\n',
  )
  await new Promise((resolve) => tcp.on('close', resolve).resume())
  expect(ran).toEqual(['POST'])
})
