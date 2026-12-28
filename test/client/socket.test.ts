import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { WebSocket as WsClient } from 'ws'
import { type ClientOptions, createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import { Controller, type Input, UseGuards, Version } from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { type Connection, type Handlers, Socket } from '../../src/ws/index.js'
import { ChatController, chat, signedIn, socketApp } from '../ws/fixture.js'

/** A `WebSocket` that the test plays the server for. */
class Fake {
  static all: Fake[] = []
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  sent: string[] = []
  closing = false

  constructor(
    readonly url: string,
    readonly protocols?: string[],
  ) {
    Fake.all.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.closing = true
  }
  message(event: string, data?: unknown) {
    this.onmessage?.({ data: JSON.stringify({ event, data }) })
  }
  end(code: number, reason = '') {
    this.onclose?.({ code, reason })
  }
}

const manifest = createClientManifest(await socketApp([ChatController]), { chat: ChatController })
type Api = { chat: typeof ChatController }
const make = (options: ClientOptions = {}) =>
  createClient<Api>(manifest, { baseUrl: 'https://api.example.com/', WebSocket: Fake, ...options })
const tick = () => vi.advanceTimersByTimeAsync(0)
const last = () => Fake.all.at(-1)!

beforeEach(() => {
  Fake.all = []
  vi.useFakeTimers()
  // The longest wait, so that it can be said to the millisecond.
  vi.spyOn(Math, 'random').mockReturnValue(0)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('the manifest says that a route is a socket', () => {
  expect(manifest).toEqual({ chat: { join: { method: 'GET', path: '/chat/:room', socket: true } } })
})

test('a socket route opens at once, and gives and takes events', async () => {
  const room = make().chat.join({ params: { room: 'lobby' }, query: { since: 5 } })
  expect(room.state).toBe('connecting')
  const events: unknown[] = []
  room.on('open', () => events.push('open'))
  const off = room.on('said', (message) => events.push(message))
  room.on('error', (problem) => events.push(problem.title))
  await tick()
  expect(last()).toMatchObject({ url: 'wss://api.example.com/chat/lobby?since=5', protocols: undefined })
  last().onopen?.({})
  expect(room.state).toBe('open')
  expect(room.send('say', { text: 'x' })).toBe(true)
  expect(room.send('bye')).toBe(true)
  expect(last().sent).toEqual(['{"event":"say","data":{"text":"x"}}', '{"event":"bye"}'])
  last().message('said', { from: 'ada', text: 'x' })
  last().message('error', { title: 'Bad Request', status: 400 })
  // Nobody listens, or these are the client's own words.
  last().message('hello')
  last().message('__proto__')
  last().message('open')
  off()
  last().message('said', { from: 'ada', text: 'y' })
  expect(events).toEqual(['open', { from: 'ada', text: 'x' }, 'Bad Request'])
})

describe('connecting again', () => {
  test('waits longer each time, up to 30 seconds, and begins again after a connection that lasted', async () => {
    const room = make().chat.join({ params: { room: 'lobby' } })
    const waits: number[] = []
    await tick()
    const again = async () => {
      const count = Fake.all.length
      const start = Date.now()
      while (Fake.all.length === count) await vi.advanceTimersByTimeAsync(100)
      waits.push(Date.now() - start)
    }
    for (let i = 0; i < 7; i++) {
      last().end(1006)
      expect(room.state).toBe('connecting')
      await again()
    }
    expect(waits.splice(0)).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
    // Open for a moment only: the server is not well.
    last().onopen?.({})
    await vi.advanceTimersByTimeAsync(9_000)
    last().end(1001)
    await again()
    last().onopen?.({})
    await vi.advanceTimersByTimeAsync(10_000)
    last().end(1000, 'Reconnect')
    await again()
    expect(waits).toEqual([30_000, 1000])
    // Each wait is shorter by up to a quarter.
    vi.mocked(Math.random).mockReturnValue(0.999)
    last().end(1006)
    await again()
    expect(waits.at(-1)).toBeLessThan(2000)
    expect(waits.at(-1)).toBeGreaterThanOrEqual(1500)
  })

  test('does not happen after 4400 to 4499, 1003 and 1007', async () => {
    for (const [code, reconnecting] of [
      [4400, false],
      [4401, false],
      [4499, false],
      [1003, false],
      [1007, false],
      [4500, true],
      [1008, true],
      [1009, true],
    ] as const) {
      const room = make().chat.join({ params: { room: 'lobby' } })
      const closed = vi.fn()
      room.on('close', closed)
      await tick()
      const count = Fake.all.length
      last().end(code, 'why')
      expect(closed).toHaveBeenCalledExactlyOnceWith({ code, reason: 'why', reconnecting })
      expect(room.state).toBe(reconnecting ? 'connecting' : 'closed')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(Fake.all.length > count, String(code)).toBe(reconnecting)
      room.close()
    }
  })

  test('send() is false while it is not open, and open fires after each connect', async () => {
    const room = make().chat.join({ params: { room: 'lobby' } })
    const open = vi.fn()
    room.on('open', open)
    expect(room.send('say', { text: 'x' })).toBe(false)
    await tick()
    last().onopen?.({})
    last().end(1006)
    expect(room.send('say', { text: 'x' })).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    last().onopen?.({})
    expect(open).toHaveBeenCalledTimes(2)
    expect(Fake.all.flatMap((socket) => socket.sent)).toEqual([])
  })

  test('ends with close(), at any moment', async () => {
    // While it waits.
    const waiting = make().chat.join({ params: { room: 'lobby' } })
    await tick()
    last().end(1006)
    waiting.close()
    // Before the first attempt.
    const early = make().chat.join({ params: { room: 'lobby' } })
    early.close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(Fake.all).toHaveLength(1)
    // While it is open, and while it connects.
    for (const isOpen of [true, false]) {
      const room = make().chat.join({ params: { room: 'lobby' } })
      const events: unknown[] = []
      room.on('open', () => events.push('open'))
      room.on('said', () => events.push('said'))
      room.on('close', (closed) => events.push(closed))
      await tick()
      const count = Fake.all.length
      if (isOpen) last().onopen?.({})
      room.close()
      expect(last().closing).toBe(true)
      if (!isOpen) last().onopen?.({})
      last().message('said', {})
      last().end(1005)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(events).toEqual([...(isOpen ? ['open'] : []), { code: 1005, reason: '', reconnecting: false }])
      expect(Fake.all).toHaveLength(count)
    }
  })
})

describe('a token', () => {
  test('of the headers option becomes the subprotocol, and is asked for before each connect', async () => {
    let n = 0
    const headers = vi.fn(async () => ({ Authorization: `Bearer a.jwt_${++n}`, 'x-other': 'y' }))
    make({ headers }).chat.join({ params: { room: 'lobby' } })
    await tick()
    expect(last().protocols).toEqual(['hino.bearer', 'a.jwt_1'])
    last().end(1006)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(last().protocols).toEqual(['hino.bearer', 'a.jwt_2'])
    make({ headers: { 'x-other': 'y' } }).chat.join({ params: { room: 'lobby' } })
    await tick()
    expect(last().protocols).toBeUndefined()
  })

  test('that cannot be a subprotocol is a clear error, which does not show it, and no attempt', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [authorization, says] of [
      ['Bearer s3cret==', 'this token cannot be sent with a socket'],
      ['Bearer s3c/ret', 'this token cannot be sent with a socket'],
      ['Bearer s3c ret', 'this token cannot be sent with a socket'],
      ['Basic s3cret', 'and no other kind'],
    ] as const) {
      const room = make({ headers: { authorization } }).chat.join({ params: { room: 'lobby' } })
      const error = vi.fn()
      const closed = vi.fn()
      room.on('error', error)
      room.on('close', closed)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ title: 'Not connected', detail: expect.stringContaining(says) }),
      )
      expect(closed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 4400, reconnecting: false }),
      )
      expect(room.state).toBe('closed')
      expect(JSON.stringify([error.mock.calls, closed.mock.calls])).not.toMatch(/s3c/)
    }
    expect(complain).not.toHaveBeenCalled()
    // Nobody listens: it is not silent.
    make({ headers: { authorization: 'Bearer s3cret==' } }).chat.join({ params: { room: 'lobby' } })
    await tick()
    expect(complain).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('hino client: this token'))
    expect(Fake.all).toEqual([])
  })

  test('that could not be fetched is a failed attempt, and the next one asks again', async () => {
    const headers = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
    const room = make({ headers }).chat.join({ params: { room: 'lobby' } })
    const closed = vi.fn()
    room.on('close', closed)
    await tick()
    expect(closed).toHaveBeenCalledWith({
      code: 1006,
      reason: 'headers() failed: offline',
      reconnecting: true,
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(Fake.all).toHaveLength(1)
  })
})

test('a call that cannot work throws at once', async () => {
  const client = make()
  const params = { room: 'lobby' }
  expect(() => client.chat.join({ params, headers: { a: 'b' } } as never)).toThrow('not `headers`')
  expect(() => client.chat.join({ params, cookies: { a: 'b' } } as never)).toThrow('not `cookies`')
  expect(() => (client.chat.join as any)({ params }, { signal: null })).toThrow('not `signal`')
  expect(() => (client.chat.join as any)()).toThrow('missing path parameter room')
  expect(() => make({ baseUrl: '' }).chat.join({ params })).toThrow('needs the `baseUrl` option')
  const { WebSocket: standard } = globalThis
  try {
    Reflect.deleteProperty(globalThis, 'WebSocket')
    expect(() => make({ WebSocket: undefined }).chat.join({ params })).toThrow('no global WebSocket')
  } finally {
    globalThis.WebSocket = standard
  }

  @Controller('v')
  class Versioned {
    @Socket()
    @Version('2')
    open(_input: Input, _socket: Connection) {}
  }
  const app = await socketApp([Versioned], { versioning: { type: 'header', header: 'x-version' } })
  const byHeader = createClient<{ v: typeof Versioned }>(createClientManifest(app, { v: Versioned }), {
    baseUrl: 'http://x',
    WebSocket: Fake,
  })
  expect(() => byHeader.v.open()).toThrow('Use versions in the path')
  expect(Fake.all).toEqual([])

  // A constructor that refuses, as a browser's does for `ws:` on a page with `https:`.
  const events: unknown[] = []
  class Refusing extends Fake {
    constructor(url: string) {
      super(url)
      throw new Error('insecure')
    }
  }
  const refused = make({ WebSocket: Refusing }).chat.join({ params })
  refused.on('error', (problem) => events.push(problem.detail))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(events).toEqual(['insecure'])
  expect(refused.state).toBe('closed')
})

test('against a real server, with the WebSocket of Node and that of `ws`', async () => {
  vi.useRealTimers()
  @Controller('chat')
  @UseGuards(({ c }) => {
    c.req.raw.headers.set('x-user', c.req.header('authorization')?.slice(7) ?? '')
    return true
  }, signedIn)
  class Rooms extends ChatController {
    @Socket(':room', chat)
    override join(input: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
      return super.join(input, socket)
    }
  }
  const app = await socketApp([Rooms])
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  for (const Implementation of [undefined, WsClient]) {
    const client = createClient<{ chat: typeof Rooms }>(createClientManifest(app, { chat: Rooms }), {
      baseUrl: `http://127.0.0.1:${server.port}`,
      headers: { authorization: 'Bearer ada' },
      WebSocket: Implementation,
    })
    const room = client.chat.join({ params: { room: 'lobby' } })
    const said = new Promise((resolve) => room.on('said', resolve))
    const closed = new Promise((resolve) => room.on('close', resolve))
    room.on('open', () => room.send('say', { text: 'x' }))
    expect(await said).toEqual({ from: 'ada', text: 'x' })
    room.send('bye')
    expect(await closed).toEqual({ code: 4400, reason: 'Bye', reconnecting: false })
  }
  await server.close()
})

test('a socket that opens after close() is closed again', async () => {
  const room = make().chat.join({ params: { room: 'lobby' } })
  await tick()
  room.close()
  // As a `WebSocket` of its own that does not give up a connection that is on its way.
  last().closing = false
  last().onopen?.({})
  expect(last().closing).toBe(true)
  expect(room.state).toBe('closed')
})
