// `@Socket()` in a Durable Object, on workerd. The clients are here: the `WebSocket` of Node, and a plain
// handshake where the answer to it counts. One test needs PostgreSQL:
// POSTGRES_URL=postgres://postgres:hino@127.0.0.1:5432/postgres pnpm test:workers
// And one lets a socket rest for two and a half minutes: SOCKETS_IDLE=1 pnpm test:workers
import http from 'node:http'
import net from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ClientSocket, createClient } from '../../src/client/index.js'
import { root } from './harness.js'

const postgres = process.env.POSTGRES_URL

const worker = (name: string) => ({
  config: {
    name,
    main: name === 'data' ? 'sockets-data.fixture.ts' : 'sockets.fixture.ts',
    ...(name === 'data' && {
      hyperdrive: [{ binding: 'HYPERDRIVE', id: 'db', localConnectionString: postgres }],
    }),
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    vars: { CASE: name },
    ...(name !== 'unbound' && {
      durable_objects: { bindings: [{ name: 'SOCKETS', class_name: 'HinoSockets' }] },
      // The two ways that the documentation of `socketObject()` has.
      ...(name === 'short'
        ? { exports: { HinoSockets: { type: 'durable-object' as const, storage: 'sqlite' as const } } }
        : { migrations: [{ tag: 'sockets', new_sqlite_classes: ['HinoSockets'] }] }),
    }),
  },
})

type Server = ReturnType<typeof import('wrangler')['createTestHarness']>
/** Each Worker in a runtime of its own, for only the first of one is reached from outside. */
const servers: Record<string, { server: Server; url: URL }> = {}

const logs = (name = 'chat'): Array<Record<string, any>> =>
  servers[name]!.server.getLogs().map(({ level, message }) => {
    try {
      return JSON.parse(message)
    } catch {
      return { level, message }
    }
  })
const logged = (message: string | RegExp, times = 1, name = 'chat') =>
  vi.waitFor(
    () => {
      const lines = logs(name).filter(({ message: text }) =>
        typeof message === 'string' ? text === message : message.test(text),
      )
      expect(lines).toHaveLength(times)
      return lines
    },
    { timeout: 12_000, interval: 50 },
  )
const send = (path: string, method = 'POST', name = 'chat') =>
  fetch(new URL(path, servers[name]!.url), { method }).then((response) => response.json() as Promise<any>)

/** As `send`, for the status. */
const status = (path: string) =>
  fetch(new URL(path, servers.chat!.url), { method: 'POST' }).then((response) => response.status)

const opened = new Set<WebSocket>()

/** Opens a socket, and collects what arrives. */
async function open(path: string, { user, name = 'chat' }: { user?: string; name?: string } = {}) {
  const ws = new WebSocket(
    `ws://${servers[name]!.url.host}${path}`,
    user === undefined ? [] : ['hino.bearer', user],
  )
  opened.add(ws)
  const messages: Array<{ event: string; data: any }> = []
  let closed: { code: number; reason: string } | undefined
  ws.onmessage = ({ data }) => messages.push(JSON.parse(String(data)))
  ws.onclose = ({ code, reason }) => {
    opened.delete(ws)
    closed = { code, reason }
  }
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error(`The socket ${path} did not open`))
  })
  return {
    ws,
    messages,
    send: (event: string, data?: unknown) => ws.send(JSON.stringify({ event, data })),
    /** Waits until so many of an event have come, and returns their data. */
    got: (event: string, times = 1) =>
      vi.waitFor(
        () => {
          const data = messages.filter((message) => message.event === event).map((message) => message.data)
          expect(data).toHaveLength(times)
          return data
        },
        { timeout: 5000, interval: 10 },
      ),
    closed: (timeout = 5000) =>
      vi.waitFor(
        () => {
          expect(closed).toBeDefined()
          return closed!
        },
        { timeout, interval: 10 },
      ),
  }
}

/** The answer to a handshake, with a status and headers that a `WebSocket` does not show. */
function handshake(path: string, headers: Record<string, string> = {}, name = 'chat') {
  const { url } = servers[name]!
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: any }>((resolve, reject) => {
    const request = http.request(new URL(path, url), {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': Buffer.from('0123456789abcdef').toString('base64'),
        ...headers,
      },
    })
    request.on('upgrade', (response, socket) => {
      // The other side may cut it before this one does.
      socket.on('error', () => {})
      socket.destroy()
      resolve({ status: response.statusCode!, headers: response.headers, body: undefined })
    })
    request.on('response', async (response) => {
      let text = ''
      try {
        for await (const chunk of response) text += chunk
      } catch (error) {
        reject(error)
        return
      }
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {}
      resolve({ status: response.statusCode!, headers: response.headers, body })
    })
    request.on('error', reject)
    request.end()
  })
}

beforeAll(async () => {
  const { createTestHarness } = await import('wrangler')
  await Promise.all(
    ['chat', 'short', 'unbound', 'flaky', ...(postgres ? ['data'] : [])].map(async (name) => {
      const server = createTestHarness({ root, workers: [worker(name)] })
      servers[name] = { server, url: (await server.listen()).url }
    }),
  )
}, 90_000)
afterAll(() => Promise.all(Object.values(servers).map(({ server }) => server.close())))
beforeEach(async () => {
  for (const ws of opened) ws.close()
  // The object hears of the last one a little later.
  await vi.waitFor(
    () => {
      expect(opened.size).toBe(0)
      for (const name of Object.keys(servers)) {
        const count = (message: string) => logs(name).filter((line) => line.message === message).length
        expect(count('Left')).toBe(count('Joined'))
      }
    },
    { timeout: 10_000 },
  )
  for (const { server } of Object.values(servers)) server.clearLogs()
})

describe('the handshake', () => {
  it('opens a socket, with the headers of the answer', async () => {
    const { status, headers } = await handshake('/chat/lobby', {
      'sec-websocket-protocol': 'hino.bearer, ada',
    })
    expect(status).toBe(101)
    expect(headers).toMatchObject({
      'sec-websocket-protocol': 'hino.bearer',
      'set-cookie': ['seen=yes'],
      'x-app': 'chat',
    })
  })

  it('selects the bearer protocol wherever it is among those offered, as Node does', async () => {
    const { status, headers } = await handshake('/chat/lobby', {
      authorization: 'Bearer ada',
      'sec-websocket-protocol': 'chat.v1, hino.bearer',
    })
    expect(status).toBe(101)
    expect(headers['sec-websocket-protocol']).toBe('hino.bearer')
  })

  it('runs middleware, guard, validation and method in the object, and gives their status', async () => {
    const nobody = await handshake('/chat/lobby', { authorization: 'Bearer nobody' })
    expect(nobody).toMatchObject({
      status: 401,
      body: { detail: 'Who are you?' },
    })
    expect((await handshake('/chat/much-too-long')).status).toBe(400)
    expect((await handshake('/chat/broken')).status).toBe(500)
    expect((await handshake('/nowhere')).status).toBe(404)
  })

  it('checks the origin', async () => {
    const { host } = servers.chat!.url
    expect((await handshake('/chat/lobby', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await handshake('/chat/lobby', { origin: `http://${host}` })).status).toBe(101)
  })

  it('leaves other requests to the Worker', async () => {
    const plain = await fetch(new URL('/chat/lobby', servers.chat!.url))
    expect(plain.status).toBe(426)
    // A plain Hono route may open a socket of its own, there.
    await (await open('/plain')).got('plain')
  })

  it('logs one line for a request, from the object', async () => {
    await handshake('/chat/lobby')
    await vi.waitFor(() =>
      expect(logs().filter((line) => line.path === '/chat/lobby')).toEqual([
        expect.objectContaining({ status: 101 }),
      ]),
    )
  })

  it('knows the address of the client', async () => {
    const [hello] = await (await open('/chat/lobby')).got('hello')
    expect(hello.address).toMatch(/^127\.0\.0\.1$|^::1$/)
  })

  it('refuses a caller with too many sockets, and an app with too many', async () => {
    const mine = await Promise.all(Array.from({ length: 10 }, () => open('/chat/full', { user: 'ada' })))
    const asAda = { authorization: 'Bearer ada' }
    expect((await handshake('/chat/full', asAda)).status).toBe(429)
    await open('/chat/full', { user: 'bob' })
    await open('/chat/full', { user: 'cleo' })
    const full = await handshake('/chat/full')
    expect(full).toMatchObject({ status: 503, body: { detail: 'Too many open sockets' } })
    await handshake('/chat/full')
    // `maxSockets` of the fixture. Two were refused, and it is said once.
    await logged(/is full, and refuses/)
    mine[0]!.ws.close()
    await vi.waitFor(async () => expect((await handshake('/chat/full')).status).toBe(101))
  })

  it('stops the boot without the binding', async () => {
    const answer = servers.unbound!.server.getWorker('unbound').fetch('http://app.test/counter')
    await expect(answer).rejects.toThrow(/`socketObjects`.*needs the binding.*got undefined/)
  })

  it('answers with 503 when the object cannot start, and tries again', async () => {
    expect((await handshake('/chat/a', {}, 'flaky')).status).toBe(503)
    const [line] = await logged('The Durable Object of the sockets did not answer', 1, 'flaky')
    expect(JSON.stringify(line)).toContain('The object does not start')
    expect((await handshake('/chat/a', {}, 'flaky')).status).toBe(101)
  })
})

describe('messages', () => {
  it('gives what a handler leaves in the background to waitUntil of the object', async () => {
    const socket = await open('/chat/lobby')
    socket.send('background')
    expect(await socket.got('kept')).toEqual([{ promises: 1 }])
  })

  it('sends to the others in a room, and not to another room', async () => {
    const [ada, bob, cleo] = await Promise.all([open('/chat/a'), open('/chat/a'), open('/chat/b')])
    ada.send('say', { text: 'Hello' })
    expect(await bob.got('said')).toEqual([{ text: 'Hello' }])
    bob.send('leave')
    bob.send('count')
    await bob.got('count')
    ada.send('say', { text: 'Still there?' })
    ada.send('count')
    await ada.got('count')
    await bob.got('said')
    await cleo.got('said', 0)
    await ada.got('said', 0)
  })

  it('answers a wrong message, and keeps the socket', async () => {
    const socket = await open('/chat/a')
    socket.send('say', { text: '' })
    socket.send('nothing')
    expect(await socket.got('error', 2)).toMatchObject([
      { status: 400, event: 'say', errors: [{ path: 'text' }] },
      { status: 400, event: 'nothing' },
    ])
    socket.send('count')
    await socket.got('count')
  })

  it('handles them one at a time and in their order', async () => {
    const socket = await open('/chat/a')
    for (const [ms, name] of [
      [150, 'first'],
      [50, 'second'],
      [0, 'third'],
    ]) {
      socket.send('slow', { ms, name })
    }
    socket.send('bye')
    expect(await socket.closed()).toEqual({ code: 4123, reason: 'Told' })
    expect(await socket.got('done', 3)).toEqual([{ name: 'first' }, { name: 'second' }, { name: 'third' }])
  })

  it('closes for what no client of the app sends', async () => {
    const [binary, text, large, very] = await Promise.all(Array.from({ length: 4 }, () => open('/chat/a')))
    binary!.ws.send(new Uint8Array(3))
    text!.ws.send('hello')
    large!.send('say', { text: 'x'.repeat(2000) })
    very!.ws.send('x'.repeat(33 * 1024 * 1024))
    expect((await binary!.closed()).code).toBe(1003)
    expect((await text!.closed()).code).toBe(1007)
    expect((await large!.closed()).code).toBe(1009)
    expect((await very!.closed(10_000)).code).toBe(1009)
    await logged('Left', 4)
    const codes = (await logged('Left', 4)).map((line) => line.code)
    expect(codes.sort()).toEqual([1003, 1007, 1009, 1009])
  })

  it('closes when too much waits for a handler that runs', async () => {
    const socket = await open('/chat/a')
    // Longer than the test waits, so it is not the handler's end that closes.
    socket.send('slow', { ms: 30_000, name: 'x' })
    for (let sent = 0; sent < 20; sent++) socket.send('say', { text: 'x'.repeat(1500) })
    expect(await socket.closed()).toEqual({ code: 1008, reason: 'Too many messages' })
    expect(await logged('Left')).toMatchObject([{ code: 1008 }])
  })

  it('closes for a binary message while a handler runs', async () => {
    const socket = await open('/chat/a')
    socket.send('slow', { ms: 30_000, name: 'x' })
    for (let sent = 0; sent < 100; sent++) socket.ws.send(new Uint8Array(1))
    expect((await socket.closed()).code).toBe(1003)
    expect(await logged('Left')).toMatchObject([{ code: 1003 }])
  })

  it('cuts a client for which too much waits', async () => {
    const socket = await open('/chat/a')
    // Without a rest between them, so that none is on its way when the next one is written.
    socket.send('flood', { frames: 100, size: 1000 })
    expect((await socket.closed()).code).toBe(1013)
    await logged('A socket was cut: its client reads too slowly')
    expect(await logged('Left')).toMatchObject([{ code: 1006 }])
    expect(socket.messages.length).toBeLessThan(40)
  })
})

describe('from the Worker', () => {
  it('sends to a room from a request, in order', async () => {
    const [ada, cleo] = await Promise.all([open('/chat/a'), open('/chat/b')])
    expect(await send('/news/a')).toEqual({ sent: true })
    const said = await ada.got('said', 10)
    expect(said.map(({ text }) => text)).toEqual(Array.from({ length: 10 }, (_, n) => `news ${n + 1}`))
    await cleo.got('said', 0)
  })

  it('says when the object could not send', async () => {
    const socket = await open('/chat/a')
    expect(await status('/news/fails')).toBe(500)
    const failed = await logged('A message did not reach the sockets', 10)
    expect(JSON.stringify(failed[0])).toContain('The object is ill')
    expect(await status('/news/a')).toBe(201)
    await socket.got('said', 10)
  })

  it('sends to all from a cron job', async () => {
    const all = await Promise.all([open('/chat/a'), open('/chat/b')])
    await servers
      .chat!.server.getWorker('chat')
      .scheduled({
        cron: '0 * * * *',
        scheduledTime: new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 - 75_600_000),
      })
    for (const socket of all) expect(await socket.got('said')).toEqual([{ text: 'one more hour' }])
    // Once: the job is not run by the app in the object too.
    await logged('Hour told')
  })

  it('signs a caller out, also one whose socket is on its way', async () => {
    const [ada, bob] = await Promise.all([open('/chat/a', { user: 'ada' }), open('/chat/a', { user: 'bob' })])
    const late = open('/chat/late', { user: 'ada' })
    await logged('Late')
    await send('/sign-out/ada')
    expect(await ada.closed()).toEqual({ code: 4401, reason: 'Signed out' })
    expect((await (await late).closed()).code).toBe(4401)
    bob.send('count')
    await bob.got('count')
  })

  it('has singletons of its own', async () => {
    const socket = await open('/chat/a')
    const { app } = await send('/counter', 'GET')
    socket.send('count')
    socket.send('count')
    const [, second] = await socket.got('count', 2)
    const next = await send('/counter', 'GET')
    // Two counters: none counts what the other has.
    expect(next.app).toBe(app + 1)
    expect(second.count).toBe(2)
  })
})

describe('the end', () => {
  it('calls onClose, with the code of the client and the rooms', async () => {
    const socket = await open('/chat/a')
    socket.send('count')
    await socket.got('count')
    socket.ws.close(4001, 'Mine')
    expect(await logged('Left')).toMatchObject([
      { room: 'a', code: 4001, reason: 'Mine', count: 1, rooms: ['a'] },
    ])
  })

  it('calls onClose for a client that goes without a word, and gives its place back', async () => {
    for (let time = 0; time < 14; time++) expect((await handshake('/chat/gone')).status).toBe(101)
    const left = await logged('Left', 14)
    expect(new Set(left.map((line) => line.code))).toEqual(new Set([1006]))
  })

  it('hears of a client that goes while the method runs', async () => {
    const { host, hostname, port } = servers.chat!.url
    const client = net.connect(Number(port), hostname)
    client.on('error', () => {})
    client.write(
      `GET /chat/late HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\n\r\n',
    )
    await logged('Late')
    client.destroy()
    expect(await logged('Left')).toMatchObject([{ room: 'late', code: 1006 }])
  })

  it('closes a socket at maxAge', async () => {
    const socket = await open('/chat/a', { name: 'short' })
    const { code, reason } = await socket.closed(10_000)
    expect({ code, reason }).toEqual({ code: 1000, reason: 'Reconnect' })
    await logged('Left', 1, 'short')
  })

  it('calls onClose when a handler hangs and the client has left', async () => {
    const socket = await open('/chat/a', { name: 'short' })
    socket.send('slow', { ms: 60_000, name: 'x' })
    socket.ws.close(4001, 'Mine')
    // At `maxAge` here, and else when the sweep comes by.
    expect(await logged('Left', 1, 'short')).toMatchObject([{ code: 4001, reason: 'Mine' }])
  })

  it.runIf(process.env.SOCKETS_IDLE)(
    'keeps a socket that rests for long, and has something to write now and then',
    async () => {
      const socket = await open('/chat/idle')
      socket.send('count')
      await socket.got('count')
      await new Promise((resolve) => setTimeout(resolve, 150_000))
      socket.send('count')
      expect(await socket.got('count', 2)).toMatchObject([{ count: 1 }, { count: 2 }])
      const still = socket.messages.filter((message) => Object.keys(message).length === 0)
      expect(still.length).toBeGreaterThanOrEqual(3)
    },
    200_000,
  )

  it('keeps an idle socket, its variables and its rooms', async () => {
    const socket = await open('/chat/idle')
    socket.send('count')
    const [before] = await socket.got('count')
    await new Promise((resolve) => setTimeout(resolve, 14_000))
    socket.send('count')
    const [, after] = await socket.got('count', 2)
    expect(after).toEqual({ count: 2, app: before.app + 1 })
    await send('/news/idle')
    await socket.got('said', 10)
    await socket.got('hello')
  }, 40_000)

  it('connects again with the client of Hino when the object starts anew', async () => {
    const { url } = servers.chat!
    const manifest = { chat: { join: { method: 'GET', path: '/chat/:room', socket: true as const } } }
    const client: any = createClient(manifest, {
      baseUrl: url.href,
      headers: () => ({ authorization: 'Bearer ada' }),
    })
    const room: ClientSocket = client.chat.join({ params: { room: 'again' } })
    const heard: unknown[] = []
    for (const event of ['open', 'hello', 'said', 'close']) {
      room.on(event, (data: any) => heard.push([event, data?.code ?? data?.text ?? data?.user]))
    }
    await vi.waitFor(
      () =>
        expect(heard).toEqual([
          ['open', undefined],
          ['hello', 'ada'],
        ]),
      15_000,
    )
    await fetch(new URL('/_restart', url))
    await vi.waitFor(() => expect(heard).toHaveLength(5), 15_000)
    expect(heard.slice(2)).toEqual([
      ['close', 1006],
      ['open', undefined],
      ['hello', 'ada'],
    ])
    expect(logs().filter((line) => line.message === 'Left')).toEqual([])
    await send('/news/again')
    await vi.waitFor(() => expect(heard).toHaveLength(15), 5000)
    room.close()
    await logged('Left')
    // The one that the restart took has no such line, and the next test would wait for it.
    servers.chat!.server.clearLogs()
  })
})

describe.runIf(postgres)('a handler that uses the database', () => {
  it('keeps one pool, for each message, and lets its connections go', { timeout: 40_000 }, async () => {
    const { default: pg } = await import('pg')
    const client = new pg.Client({ connectionString: postgres })
    await client.connect()
    const connections = async () => {
      const { rows } = await client.query(
        "select count(*)::int as open from pg_stat_activity where application_name = 'hino-sockets'",
      )
      return rows[0].open as number
    }
    try {
      await client.query('drop table if exists socket_hits')
      await client.query('create table socket_hits (id integer primary key, count integer not null)')
      await client.query('insert into socket_hits values (1, 0)')
      const both = await Promise.all([
        open('/hits/live', { name: 'data' }),
        open('/hits/live', { name: 'data' }),
      ])
      const [first, second] = both as [(typeof both)[0], (typeof both)[0]]
      for (let sent = 1; sent <= 100; sent++) {
        first.send('hit')
        await first.got('count', sent)
      }
      first.send('fail')
      expect(await first.got('error')).toMatchObject([{ status: 500 }])
      const seen = await first.got('count', 100)
      expect(seen.map(({ count }) => count)).toEqual(Array.from({ length: 100 }, (_, n) => n + 3))
      expect(new Set(seen.map(({ pools }) => pools)).size).toBe(1)
      second.send('hit')
      expect(await second.got('count')).toMatchObject([{ count: 103 }])
      expect(await connections()).toBeLessThanOrEqual(3)
      // The sockets rest, and the pool gives its connections back after ten seconds, as on Node.
      await vi.waitFor(async () => expect(await connections()).toBe(0), { timeout: 15_000, interval: 500 })
      second.send('hit')
      expect(await second.got('count', 2)).toMatchObject([{}, { count: 104 }])
      expect(await send('/hits', 'GET', 'data')).toEqual({ count: 104 })
      first.ws.close()
      expect(await logged('Last hit', 1, 'data')).toMatchObject([{ count: 105 }])
    } finally {
      await client.query('drop table if exists socket_hits')
      await client.end()
    }
  })
})
