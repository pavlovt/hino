import { timeout } from 'hono/timeout'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import {
  Controller,
  Injectable,
  type Input,
  inject,
  type OnApplicationShutdown,
  UseGuards,
} from '../../src/index.js'
import { connect } from '../../src/testing/index.js'
import { type Connection, Socket, Sockets, type SocketsOptions, sockets } from '../../src/ws/index.js'
import {
  as,
  ChatController,
  HANDSHAKE,
  handmade,
  lines,
  refusal,
  settle,
  socketApp,
  User,
} from './fixture.js'

afterEach(() => {
  vi.useRealTimers()
})

let release: () => void = () => {}
const ends: Array<{ code: number; reason: string }> = []
const signals: AbortSignal[] = []

/** `wait` runs until the test releases it. */
@Controller('a')
class A {
  @Socket('', { receive: { wait: z.undefined(), quick: z.undefined() }, send: { x: z.string() } })
  open({ signal }: Input, socket: Connection<{ send: { x: z.ZodString } }>) {
    signals.push(signal)
    socket.join('all')
    socket.onClose((closed) => void ends.push(closed))
    return {
      wait: () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
      quick: () => {},
    }
  }
}

const WAIT = '{"event":"wait"}'

async function opened(options?: SocketsOptions, more: Parameters<typeof socketApp>[1] = {}) {
  ends.length = 0
  signals.length = 0
  const app = await socketApp([A], { sockets: options, ...more })
  const { answered, wire } = handmade(app, '/a')
  ;(await answered()).opened(wire)
  return { app, wire }
}

describe('a client that is gone without a word', () => {
  test('is cut when a ping was not answered until the next one', async () => {
    vi.useFakeTimers()
    const { wire } = await opened()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.ping).toHaveBeenCalledTimes(1)
    wire.onPong()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.ping).toHaveBeenCalledTimes(2)
    // A message says as much as a pong.
    wire.onMessage('{"event":"quick"}')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.cut).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.cut).toHaveBeenCalledTimes(1)
    expect(ends).toEqual([{ code: 1006, reason: '' }])
    // Nothing is left that would run.
    expect(vi.getTimerCount()).toBe(0)
  })

  test('is not taken for gone while its handler runs, since nothing is read then', async () => {
    vi.useFakeTimers()
    const { wire } = await opened()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.ping).toHaveBeenCalledTimes(1)
    // The pong is on its way when the socket is paused.
    wire.onMessage(WAIT)
    expect(wire.pause).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(wire.cut).not.toHaveBeenCalled()
    release()
    await settle()
    expect(wire.resume).toHaveBeenCalledTimes(1)
    // Asked again, and only now does the silence count.
    const asked = wire.ping.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.ping).toHaveBeenCalledTimes(asked + 1)
    expect(wire.cut).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(wire.cut).toHaveBeenCalledTimes(1)
  })
})

describe('maxAge', () => {
  test('closes a socket with 1000, not all at one moment, and also one whose handler never ends', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const { wire } = await opened({ maxAge: 100_000 })
    wire.onMessage(WAIT)
    await vi.advanceTimersByTimeAsync(89_000)
    expect(wire.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(wire.close).toHaveBeenCalledExactlyOnceWith(1000, 'Reconnect')
    // It reads again, or it would not hear the client's answer.
    expect(wire.resume).toHaveBeenCalledTimes(1)
    // What still comes is dropped.
    wire.onMessage(WAIT)
    wire.onClose(1000, 'Reconnect')
    expect(ends.length).toBe(0)
    await settle()
    expect(ends).toEqual([{ code: 1000, reason: 'Reconnect' }])
    expect(vi.getTimerCount()).toBe(0)
    vi.mocked(Math.random).mockRestore()
  })

  test('`false` leaves it open', async () => {
    vi.useFakeTimers()
    const { wire } = await opened({ maxAge: false })
    for (let i = 0; i < 300; i++) {
      await vi.advanceTimersByTimeAsync(30_000)
      wire.onPong()
    }
    expect(wire.close).not.toHaveBeenCalled()
    expect(wire.cut).not.toHaveBeenCalled()
  })
})

describe('a client that reads slowly', () => {
  test('is cut when more than maxBuffered waits for it, and the others get the message', async () => {
    const { all, logger } = lines()
    const { app, wire } = await opened({ maxBuffered: 10 }, { logger })
    const other = await connect(app, '/a')
    const room = app.get(Sockets).of(A, 'open').room('all')
    wire.buffered = 10
    await room.send('x', 'one')
    expect(wire.send).toHaveBeenCalledTimes(1)
    wire.buffered = 11
    await room.send('x', 'two')
    expect(wire.send).toHaveBeenCalledTimes(1)
    expect(wire.cut).toHaveBeenCalledTimes(1)
    expect(other.messages).toHaveLength(2)
    expect(all.filter((line) => line.message.includes('reads too slowly'))).toHaveLength(1)
  })

  test('also before the socket is open, when what waits in line is too much', async () => {
    const app = await socketApp([A], { sockets: { maxBuffered: 100 } })
    const { answered, wire } = handmade(app, '/a')
    const opening = await answered()
    const room = app.get(Sockets).of(A, 'open').all()
    for (let i = 0; i < 10; i++) await room.send('x', 'x'.repeat(50))
    opening.opened(wire)
    expect(wire.send).not.toHaveBeenCalled()
    expect(wire.cut).toHaveBeenCalledTimes(1)
  })
})

describe('the end of a socket', () => {
  test('aborts input.signal and runs onClose once, whatever ended it', async () => {
    const causes: Array<[string, (given: Awaited<ReturnType<typeof opened>>) => unknown, number]> = [
      ['the client closes', ({ wire }) => wire.onClose(1001, ''), 1001],
      ['the connection breaks', ({ wire }) => wire.onClose(1006, ''), 1006],
      ['the rate', ({ wire }) => [WAIT, WAIT, WAIT].map((frame) => wire.onMessage(frame)), 1008],
      [
        'a slow client',
        ({ app, wire }) => {
          wire.buffered = 2 ** 30
          return app.get(Sockets).of(A, 'open').all().send('x', 'x')
        },
        1006,
      ],
      ['the app closes', ({ app }) => void app.close(), 1001],
    ]
    for (const [cause, act, code] of causes) {
      const given = await opened({ rate: { limit: 2, window: 1000 } })
      const { wire } = given
      // A client answers a close, and the server tells of a cut.
      wire.close.mockImplementation((code, reason) => wire.onClose(code, reason))
      wire.cut.mockImplementation(() => wire.onClose(1006, ''))
      expect(signals[0]!.aborted).toBe(false)
      await act(given)
      wire.onClose(1005, '')
      await settle(20)
      expect(signals[0]!.aborted, cause).toBe(true)
      expect(ends, cause).toMatchObject([{ code }])
    }
  })

  test('an upgrade whose client goes away before the handshake runs onClose and gives its place back', async () => {
    ends.length = 0
    const app = await socketApp([A], { sockets: { maxPerCaller: 1 } })
    const opening = await handmade(app, '/a').answered()
    expect((await refusal(connect(app, '/a'))).status).toBe(429)
    opening.abandoned()
    await settle()
    expect(ends).toEqual([{ code: 1006, reason: '' }])
    const next = await connect(app, '/a')
    // And one that goes while the method still runs.
    next.close()
    const gone = new AbortController()
    let go!: () => void
    @Controller('slow')
    class Slow {
      @Socket()
      open(_input: Input, socket: Connection) {
        socket.onClose((closed) => void ends.push(closed))
        return new Promise<void>((resolve) => {
          go = resolve
        })
      }
    }
    const slow = await socketApp([Slow], { sockets: { maxPerCaller: 1 } })
    const request = new Request('http://localhost/slow', {
      headers: HANDSHAKE,
      signal: gone.signal,
    })
    const response = slow.fetch(request)
    await vi.waitFor(() => expect(go).toBeDefined())
    ends.length = 0
    gone.abort()
    await settle()
    expect(ends).toHaveLength(1)
    go()
    expect((await response).status).toBe(503)
  })

  test('a socket that does not open in time gives its place back, and its request is answered', async () => {
    vi.useFakeTimers()
    ends.length = 0
    const { all, logger } = lines()
    @Controller('stuck')
    class Stuck {
      @Socket()
      open(_input: Input, socket: Connection) {
        socket.onClose((closed) => void ends.push(closed))
        return new Promise<void>(() => {})
      }
    }
    const app = await socketApp([A, Stuck], { logger, sockets: { maxPerCaller: 2 } })
    // The server says nothing of the first after the answer, and the method of the second never ends.
    const silent = handmade(app, '/a')
    const opening = await silent.answered()
    const stuck = handmade(app, '/stuck')
    await settle()
    expect((await handmade(app, '/a').response).status).toBe(429)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(ends).toEqual([
      { code: 1006, reason: '' },
      { code: 1006, reason: '' },
    ])
    expect((await stuck.response).status).toBe(503)
    expect(all.filter((line) => line.message.includes('did not open in time'))).toHaveLength(2)
    // A server that opens it after all is told to cut it.
    opening.opened(silent.wire)
    expect(silent.wire.cut).toHaveBeenCalledTimes(1)
    await handmade(app, '/a').answered()
  })

  test('that the sweep and a close bring in one turn is one end', async () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const all: Connection[] = []
    @Controller('many')
    class Many {
      @Socket()
      open(_input: Input, socket: Connection) {
        const nth = all.push(socket)
        socket.onClose(({ code }) => {
          seen.push(`${nth}: ${code}`)
          for (const each of all) each.close(4000)
        })
      }
    }
    const app = await socketApp([Many], { sockets: { maxAge: false } })
    const wires = []
    for (let i = 0; i < 3; i++) {
      const { answered, wire } = handmade(app, '/many')
      ;(await answered()).opened(wire)
      wires.push(wire)
    }
    // None answers the ping, so the next sweep cuts them, but for the one that is closing by then.
    await vi.advanceTimersByTimeAsync(59_999)
    all[2]!.close(4001)
    await vi.advanceTimersByTimeAsync(1)
    expect(wires.map((wire) => wire.cut.mock.calls.length)).toEqual([1, 1, 0])
    expect(wires.map((wire) => wire.close.mock.calls)).toEqual([[], [], [[4001, '']]])
    // The wires say it too, as a real one does after a cut.
    for (const wire of wires) wire.onClose(4001, '')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(seen).toEqual(['1: 1006', '2: 1006', '3: 4001'])
    expect(vi.getTimerCount()).toBe(0)
  })

  test('an onClose that throws is logged, and the next one runs', async () => {
    const ran = vi.fn()
    @Controller('b')
    class B {
      @Socket()
      open(_input: Input, socket: Connection) {
        socket.onClose(() => {
          throw new Error('x')
        })
        socket.onClose(ran)
      }
    }
    const { all, logger } = lines()
    const app = await socketApp([B], { logger })
    ;(await connect(app, '/b')).close()
    await settle(20)
    expect(ran).toHaveBeenCalledTimes(1)
    expect(all.filter((line) => line.level === 'error')).toMatchObject([
      { message: 'The onClose of a socket failed' },
    ])
  })

  test('close() checks the code and the reason, which a frame has little place for', async () => {
    let connection!: Connection
    @Controller('b')
    class B {
      @Socket()
      open(_input: Input, socket: Connection) {
        connection = socket
        expect(() => socket.close(200)).toThrow('a close code is 1000')
        expect(() => socket.close(1006)).toThrow('a close code is 1000')
        expect(() => socket.close(4000, 'é'.repeat(62))).toThrow('longer than 123 bytes')
      }
    }
    const app = await socketApp([B])
    const socket = await connect(app, '/b')
    connection.close(4400, 'Bye')
    connection.close(4401)
    expect(await socket.closed).toEqual({ code: 4400, reason: 'Bye' })
  })

  test('a close before the socket is open is done when it opens, after what was sent', async () => {
    const schemas = { send: { x: z.string() } }
    @Controller('b')
    class B {
      @Socket('', schemas)
      open(_input: Input, socket: Connection<typeof schemas>) {
        void socket.send('x', 'before')
        socket.close(4400, 'Full')
        void socket.send('x', 'after')
      }
    }
    const socket = await connect(await socketApp([B]), '/b')
    expect(await socket.closed).toEqual({ code: 4400, reason: 'Full' })
    expect(socket.messages).toEqual([{ event: 'x', data: 'before' }])
  })

  test('a socket that does not answer a close is cut after two seconds', async () => {
    vi.useFakeTimers()
    const { app, wire } = await opened({ rate: { limit: 1, window: 1000 } })
    wire.onMessage(WAIT)
    wire.onMessage(WAIT)
    expect(wire.close).toHaveBeenCalledWith(1008, 'Too many messages')
    // It gets nothing more from the moment it was closed.
    await app.get(Sockets).of(A, 'open').all().send('x', 'x')
    expect(wire.send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_999)
    expect(wire.cut).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(wire.cut).toHaveBeenCalledTimes(1)
  })
})

describe('close() of the app', () => {
  test('ends open sockets with 1001, and an upgrade after it is a 503', async () => {
    const { all, logger } = lines()
    const app = await socketApp([ChatController], { logger })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    const closing = app.close()
    expect(await socket.closed).toEqual({ code: 1001, reason: 'Server shutting down' })
    await closing
    expect((await refusal(connect(app, '/chat/lobby', as('ada')))).status).toBe(503)
    // That is no error of the app.
    expect(all.filter((line) => line.level === 'error')).toEqual([])
    await app.endSockets()
  })

  test('cuts a socket that does not answer after the grace', async () => {
    const { app, wire } = await opened(undefined, { streamGrace: 40 })
    const start = performance.now()
    await app.close()
    expect(performance.now() - start).toBeGreaterThan(30)
    expect(performance.now() - start).toBeLessThan(1_500)
    expect(wire.close).toHaveBeenCalledWith(1001, 'Server shutting down')
    expect(wire.cut).toHaveBeenCalledTimes(1)
  })

  test('closes a socket that opens after it began', async () => {
    const { app } = await opened()
    const { answered, wire } = handmade(app, '/a')
    wire.close.mockImplementation((code, reason) => wire.onClose(code, reason))
    const opening = await answered()
    const closing = app.endSockets()
    opening.opened(wire)
    expect(wire.close).toHaveBeenCalledWith(1001, 'Server shutting down')
    await closing
  })

  test('refuses an upgrade whose method or guard still runs, and does not wait for ever', async () => {
    let go!: () => void
    const wait = () =>
      new Promise<boolean>((resolve) => {
        go = () => resolve(true)
      })
    @Controller('guarded')
    class Guarded {
      @Socket()
      @UseGuards(wait)
      open() {}
    }
    @Controller('slow')
    class Slow {
      @Socket()
      async open() {
        await wait()
      }
    }
    for (const [cls, path] of [
      [Guarded, '/guarded'],
      [Slow, '/slow'],
    ] as const) {
      const app = await socketApp([cls], { streamGrace: 40 })
      const connecting = refusal(connect(app, path))
      await settle(20)
      const ending = app.endSockets()
      expect((await connecting).status, path).toBe(503)
      await ending
      go()
      await settle(20)
      expect((await refusal(connect(app, path))).status).toBe(503)
    }
  })

  test('a guard or a method that fails after its upgrade was refused is no unhandled rejection', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    let fail!: () => void
    const failLater = () =>
      new Promise<never>((_resolve, reject) => {
        fail = () => reject(new Error('after the refusal'))
      })
    @Controller('guarded')
    class Guarded {
      @Socket()
      @UseGuards(failLater)
      open() {}
    }
    @Controller('slow')
    class Slow {
      @Socket()
      open() {
        return failLater()
      }
    }
    // What a guard or a method throws is made an answer inside the route. Only when that fails too, as
    // with this logger, does the route itself reject, long after nobody waits for it any more.
    const broken = {
      ...lines().logger,
      error: () => {
        throw new Error('the logger is broken')
      },
    }
    try {
      // The time to open is over only for a socket whose guards have let it in.
      for (const [cls, path, refusedBy, logger] of [
        [Guarded, '/guarded', 'the end of the app', false],
        [Guarded, '/guarded', 'the end of the app', broken],
        [Slow, '/slow', 'the end of the app', broken],
        [Slow, '/slow', 'the time to open', false],
        [Slow, '/slow', 'the time to open', broken],
      ] as const) {
        vi.useFakeTimers()
        fail = undefined as never
        const app = await socketApp([cls], { streamGrace: 40, logger })
        const { response } = handmade(app, path)
        await settle(50)
        expect(fail, path).toBeDefined()
        const ending = refusedBy === 'the end of the app' ? app.endSockets() : undefined
        await vi.advanceTimersByTimeAsync(ending ? 40 : 30_000)
        expect((await response).status, `${path}, ${refusedBy}`).toBe(503)
        await ending
        fail()
        // Node tells of it after the microtasks of the turn.
        vi.useRealTimers()
        await new Promise((done) => setTimeout(done, 5))
        expect(unhandled, `${path}, ${refusedBy}`).not.toHaveBeenCalled()
      }
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  test('waits for a handler that runs and for onClose, before a plugin stops and the database goes', async () => {
    const events: string[] = []
    @Injectable()
    class Database implements OnApplicationShutdown {
      onApplicationShutdown() {
        events.push('database closed')
      }
    }
    let finish!: () => void
    @Controller('b')
    class B {
      @Socket('', { receive: { save: z.undefined() } })
      open(_input: Input, socket: Connection) {
        socket.onClose(async () => {
          await new Promise((done) => setTimeout(done, 5))
          events.push('left')
        })
        return {
          save: async () => {
            await new Promise<void>((resolve) => {
              finish = resolve
            })
            events.push('saved')
          },
        }
      }
    }
    const app = await socketApp([B], {
      providers: [Database],
      plugins: [{ name: 'other', stop: () => void events.push('plugin stopped') }],
    })
    const socket = await connect(app, '/b')
    socket.send('save')
    const closing = app.close()
    await socket.closed
    setTimeout(() => finish(), 30)
    await closing
    expect(events).toEqual(['left', 'saved', 'plugin stopped', 'database closed'])
  })

  test('does not wait for ever for a handler that never ends', async () => {
    vi.useFakeTimers()
    const { all, logger } = lines()
    const { app, wire } = await opened(undefined, { logger })
    wire.close.mockImplementation((code, reason) => wire.onClose(code, reason))
    wire.onMessage(WAIT)
    let closed = false
    const closing = app.close().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(4_900)
    expect(closed).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await closing
    expect(all.filter((line) => line.level === 'warn')).toMatchObject([
      { message: expect.stringContaining('Rooms reach') },
      { message: 'Handlers of sockets still run, and the app closes without them', fields: { handlers: 1 } },
    ])
  })
})

test('one plugin object for two apps: each has its own sockets', async () => {
  const plugins = [sockets({ caller: (c) => User.find(c), maxPerCaller: 1 })]
  const { createTestApp } = await import('../../src/testing/index.js')
  const one = await createTestApp({ controllers: [ChatController], plugins })
  const two = await createTestApp({ controllers: [ChatController], plugins })
  const first = await connect(one, '/chat/lobby', as('ada'))
  const second = await connect(two, '/chat/lobby', as('ada'))
  first.send('say', { text: 'x' })
  await first.next('said')
  expect(second.messages).toEqual([])
  await one.close()
  second.send('say', { text: 'y' })
  await second.next('said')
})

test('an app with the plugin and no socket route starts, closes, and has nothing to serve', async () => {
  const { all, logger } = lines()
  @Injectable()
  class Service {
    sockets = inject(Sockets)
  }
  const app = await socketApp([], { logger, providers: [Service] })
  expect(app._sockets).toBeUndefined()
  await app.close()
  expect(all).toEqual([])
})

test('an answer in front of the route, before the route has one, leaves no socket behind', async () => {
  let go!: () => void
  @Controller('slow')
  class Slow {
    @Socket()
    async open(_input: Input, socket: Connection) {
      socket.onClose((closed) => void ends.push(closed))
      await new Promise<void>((resolve) => {
        go = resolve
      })
    }
  }
  ends.length = 0
  const app = await socketApp([Slow], { middleware: [timeout(20)] })
  expect((await refusal(connect(app, '/slow'))).status).toBe(504)
  go()
  await settle(20)
  expect(ends).toEqual([{ code: 1006, reason: '' }])
  await app.close()
})

test('connect(): next() leaves the others for later, and says what is missing', async () => {
  const app = await socketApp([ChatController])
  const socket = await connect(app, '/chat/lobby', as('ada'))
  socket.send('say', { text: '1' })
  socket.send('nope')
  expect((await socket.next('error')).event).toBe('error')
  expect((await socket.next()).data).toEqual({ from: 'ada', text: '1' })
  const waiting = socket.next('said')
  socket.send('bye')
  await expect(waiting).rejects.toThrow(
    'The socket ended with 4400 Bye, and no message "said" came. Received so far: said, error.',
  )
  await expect(refusal(connect(app, '/nothing'))).resolves.toMatchObject({
    status: 404,
    message: 'The socket was refused with status 404',
  })
})
