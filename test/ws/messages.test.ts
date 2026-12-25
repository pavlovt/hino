import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import {
  ConflictException,
  Controller,
  HttpException,
  type Input,
  type Plugin,
  type Work,
} from '../../src/index.js'
import { connect } from '../../src/testing/index.js'
import { type Connection, Socket } from '../../src/ws/index.js'
import { as, ChatController, handmade, lines, settle, socketApp } from './fixture.js'

afterEach(() => {
  vi.useRealTimers()
})

/** A promise that the test settles. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

describe('a message of the client', () => {
  test('that does not match its schema does not reach the handler, and the socket stays', async () => {
    const got: unknown[] = []
    @Controller('a')
    class A {
      @Socket('', {
        receive: { say: z.object({ text: z.string().min(1), to: z.array(z.string()) }), done: z.undefined() },
      })
      open() {
        return { say: (data: unknown) => void got.push(data), done: () => void got.push('done') }
      }
    }
    const app = await socketApp([A])
    const socket = await connect(app, '/a')
    socket.send('say', { text: '', to: ['x', 1] })
    expect(await socket.next()).toEqual({
      event: 'error',
      data: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'Message validation failed',
        event: 'say',
        errors: [
          { path: 'text', message: expect.any(String) },
          { path: 'to.1', message: expect.any(String) },
        ],
      },
    })
    expect(got).toEqual([])
    // What the schema makes of the data is what the handler gets.
    socket.send('say', { text: 'x', to: [], more: true })
    socket.send('done')
    await vi.waitFor(() => expect(got).toEqual([{ text: 'x', to: [] }, 'done']))
  })

  test('with an unknown event is answered, also when the name is one that every object has', async () => {
    const app = await socketApp([ChatController])
    const socket = await connect(app, '/chat/lobby', as('ada'))
    for (const event of ['nope', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '']) {
      socket.send(event, { text: 'x' })
      expect((await socket.next('error')).data).toEqual({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'This socket takes no such event',
        event,
      })
    }
  })

  test('that is not JSON or has no event closes with 1007, a binary one with 1003', async () => {
    const app = await socketApp([ChatController])
    for (const [frame, code] of [
      ['hello', 1007],
      ['', 1007],
      ['null', 1007],
      ['[]', 1007],
      ['"say"', 1007],
      ['{"event":1}', 1007],
      ['{"__proto__":{"event":"say"}}', 1007],
      [new Uint8Array([1, 2]), 1003],
    ] as const) {
      const socket = await connect(app, '/chat/lobby', as('ada'))
      socket.sendRaw(frame)
      expect((await socket.closed).code, String(frame)).toBe(code)
    }
  })

  test('over maxMessage closes with 1009, and one line says so', async () => {
    const { all, logger } = lines()
    const app = await socketApp([ChatController], { logger, sockets: { maxMessage: 100 } })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    socket.send('say', { text: 'x'.repeat(60) })
    await socket.next('said')
    socket.send('say', { text: 'é'.repeat(50) })
    expect((await socket.closed).code).toBe(1009)
    expect(all.filter((line) => line.message.includes('larger than maxMessage'))).toHaveLength(1)
  })

  test('over the rate closes with 1008, and invalid ones count', async () => {
    vi.useFakeTimers()
    const { all, logger } = lines()
    const app = await socketApp([ChatController], {
      logger,
      sockets: { rate: { limit: 3, window: 1000 } },
    })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    for (let i = 0; i < 3; i++) socket.send('say', { text: 'x' })
    vi.advanceTimersByTime(1000)
    // A new window.
    socket.send('say', { text: 'x' })
    socket.send('nope')
    socket.send('say', { text: '' })
    socket.send('say', { text: 'one too many' })
    expect(await socket.closed).toEqual({ code: 1008, reason: 'Too many messages' })
    expect(JSON.stringify(socket.messages)).not.toContain('one too many')
    expect(all.filter((line) => line.level === 'info')).toMatchObject([
      { message: 'A socket was closed: too many messages', fields: { route: '/chat/:room' } },
    ])
  })

  test('`rate: false` is no limit', async () => {
    const app = await socketApp([ChatController], { sockets: { rate: false } })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    for (let i = 0; i < 500; i++) socket.send('say', { text: 'x' })
    await vi.waitFor(() => expect(socket.messages).toHaveLength(500))
  })
})

describe('handlers', () => {
  test('of one socket run in order, one at a time, and the socket is paused meanwhile', async () => {
    const events: string[] = []
    const gates = [gate(), gate(), gate()]
    @Controller('a')
    class A {
      @Socket('', { receive: { n: z.number(), now: z.undefined() } })
      open() {
        return {
          n: async (n: number) => {
            events.push(`start ${n}`)
            await gates[n]!.opened
            events.push(`end ${n}`)
          },
          now: () => void events.push('now'),
        }
      }
    }
    const app = await socketApp([A])
    const { answered, wire } = handmade(app, '/a')
    ;(await answered()).opened(wire)
    // A handler that is done at once does not stop the reading.
    wire.onMessage('{"event":"now"}')
    expect(events.splice(0)).toEqual(['now'])
    expect(wire.pause).not.toHaveBeenCalled()

    // `ws` may still give what it had parsed when it was paused.
    for (const n of [0, 1, 2]) wire.onMessage(JSON.stringify({ event: 'n', data: n }))
    await settle()
    expect(events).toEqual(['start 0'])
    expect(wire.pause).toHaveBeenCalledTimes(1)
    expect(wire.resume).not.toHaveBeenCalled()
    gates[1]!.open()
    gates[0]!.open()
    await settle(20)
    expect(events).toEqual(['start 0', 'end 0', 'start 1', 'end 1', 'start 2'])
    expect(wire.resume).not.toHaveBeenCalled()
    gates[2]!.open()
    await vi.waitFor(() => expect(wire.resume).toHaveBeenCalledTimes(1))
    expect(wire.pause).toHaveBeenCalledTimes(1)
  })

  test('that throw an HttpException answer with its problem, and mapError is asked', async () => {
    class Taken extends Error {}
    @Controller('a')
    class A {
      @Socket('', { receive: { known: z.undefined(), own: z.undefined(), response: z.undefined() } })
      open() {
        return {
          known: async () => {
            throw new ConflictException({ detail: 'Taken', name: 'x' })
          },
          own: () => {
            throw new Taken('internal words')
          },
          response: () => {
            throw new HttpException({ big: 1n }, 409)
          },
        }
      }
    }
    const { all, logger } = lines()
    const app = await socketApp([A], {
      logger,
      mapError: (error) => (error instanceof Taken ? new ConflictException('Taken') : undefined),
    })
    const socket = await connect(app, '/a')
    socket.send('known')
    expect((await socket.next('error')).data).toEqual({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      detail: 'Taken',
      name: 'x',
      event: 'known',
    })
    socket.send('own')
    expect((await socket.next('error')).data).toMatchObject({ status: 409, detail: 'Taken', event: 'own' })
    expect(all.filter((line) => line.level === 'error')).toEqual([])
    // One that cannot be written as JSON is the 500, and does not end the socket.
    socket.send('response')
    expect((await socket.next('error')).data).toMatchObject({ status: 500, event: 'response' })
  })

  test('that fail otherwise are logged and answered with a 500 without details; the socket stays', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    @Controller('a')
    class A {
      @Socket('', { receive: { later: z.undefined(), now: z.undefined(), ok: z.undefined() } })
      open(_input: Input, socket: Connection) {
        return {
          later: async () => {
            throw new Error('the password is 1234')
          },
          now: () => {
            throw new Error('the password is 1234')
          },
          ok: () => socket.close(4000),
        }
      }
    }
    const { all, logger } = lines()
    const app = await socketApp([A], { logger })
    const socket = await connect(app, '/a')
    for (const event of ['later', 'now']) {
      socket.send(event)
      expect((await socket.next('error')).data).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        event,
      })
    }
    expect(all.filter((line) => line.level === 'error')).toMatchObject([
      { message: 'Unhandled error', fields: { event: 'later', path: '/a', socket: expect.any(String) } },
      { message: 'Unhandled error', fields: { event: 'now' } },
    ])
    socket.send('ok')
    expect((await socket.closed).code).toBe(4000)
    await new Promise((done) => setImmediate(done))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })

  test('run through aroundWork, which is told the route and the event', async () => {
    const seen: Work[] = []
    const watch: Plugin = {
      name: 'watch',
      aroundWork: (work, run) => {
        seen.push(work)
        return run()
      },
    }
    const app = await socketApp([ChatController], { plugins: [watch] })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    socket.send('say', { text: 'x' })
    await socket.next('said')
    // What does not reach a handler is no work, whatever name the client gives it.
    socket.send('made up')
    await socket.next('error')
    expect(seen).toEqual([{ kind: 'socket.message', name: '/chat/:room say', detached: true }])
  })

  test('of a socket that has ended are not called, and one that runs may still send', async () => {
    const first = gate()
    const events: string[] = []
    const { all, logger } = lines()
    @Controller('a')
    class A {
      @Socket('', { receive: { n: z.number() }, send: { n: z.number() } })
      open(_input: Input, socket: Connection<{ send: { n: z.ZodNumber } }>) {
        return {
          n: async (n: number) => {
            events.push(`start ${n}`)
            await first.opened
            await socket.send('n', n)
            await socket.room('x').send('n', n)
            events.push(`sent ${n}`)
          },
        }
      }
    }
    const app = await socketApp([A], { logger })
    const { answered, wire } = handmade(app, '/a')
    ;(await answered()).opened(wire)
    wire.onMessage('{"event":"n","data":1}')
    wire.onMessage('{"event":"n","data":2}')
    await settle()
    wire.onClose(1001, '')
    first.open()
    await vi.waitFor(() => expect(events).toEqual(['start 1', 'sent 1']))
    await settle(20)
    expect(events).toEqual(['start 1', 'sent 1'])
    expect(wire.send).not.toHaveBeenCalled()
    expect(all.filter((line) => line.level === 'error')).toEqual([])
  })
})

describe('send()', () => {
  const said = z.object({ text: z.string() })

  test('before the socket is open arrives first, in order, also through a room', async () => {
    @Controller('a')
    class A {
      @Socket('', { send: { n: z.number() } })
      async open(_input: Input, socket: Connection<{ send: { n: z.ZodNumber } }>) {
        await socket.send('n', 1)
        socket.join('x')
        await socket.room('x').send('n', 2)
        void socket.send('n', 3)
      }
    }
    const app = await socketApp([A])
    const socket = await connect(app, '/a')
    expect(socket.messages.map(({ data }) => data)).toEqual([1, 2, 3])
  })

  test('passes the data through the schema: what is not in it is not sent, and a wrong value rejects', async () => {
    let connection!: Connection<{ send: { said: typeof said } }>
    @Controller('a')
    class A {
      @Socket('', { send: { said } })
      open(_input: Input, socket: Connection<{ send: { said: typeof said } }>) {
        connection = socket
      }
    }
    const { all, logger } = lines()
    const app = await socketApp([A], { logger })
    const socket = await connect(app, '/a')
    await connection.send('said', { text: 'x', password: '1234' } as { text: string })
    expect(socket.messages).toEqual([{ event: 'said', data: { text: 'x' } }])
    for (const sending of [
      () => connection.send('said', { text: 1 } as never),
      () => connection.room('x').send('said', { text: 1 } as never),
      () => connection.send('nope' as never, {} as never),
      () => connection.send('constructor' as never, {} as never),
    ]) {
      await expect(sending()).rejects.toMatchObject({ status: 500, message: 'Internal Server Error' })
    }
    expect(socket.messages).toHaveLength(1)
    // Each once, and the values are not in the log.
    const errors = all.filter((line) => line.level === 'error')
    expect(errors).toHaveLength(4)
    expect(errors[0]).toMatchObject({ fields: { route: 'A.open', event: 'said' } })
  })

  test('that is not waited for does not end the process when it fails', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    @Controller('a')
    class A {
      @Socket('', { send: { said } })
      open(_input: Input, socket: Connection<{ send: { said: typeof said } }>) {
        void socket.send('said', { text: 1 } as never)
        void socket.room('x').send('said', { text: 1 } as never)
      }
    }
    const app = await socketApp([A])
    await connect(app, '/a')
    await new Promise((done) => setImmediate(done))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })

  test('`validateResponses: false` sends the data as it is, and a schema that waits is waited for', async () => {
    const slow = z.string().refine(async () => true)
    let connection!: Connection<any>
    @Controller('a')
    class A {
      @Socket('', { receive: { slow }, send: { said, slow } })
      open(_input: Input, socket: Connection<any>) {
        connection = socket
        return { slow: () => {} }
      }
    }
    const loose = await connect(await socketApp([A], { validateResponses: false }), '/a')
    await connection.send('said', { text: 1, more: true })
    expect(loose.messages).toEqual([{ event: 'said', data: { text: 1, more: true } }])

    const strict = await connect(await socketApp([A]), '/a')
    await connection.send('slow', 'x')
    expect(strict.messages).toEqual([{ event: 'slow', data: 'x' }])
    strict.send('slow', 1)
    expect((await strict.next('error')).data).toMatchObject({ status: 400 })
  })
})
