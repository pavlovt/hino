import type { Context } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { EventBus, type EventTransport, events, memoryTransport } from '../../src/events/index.js'
import {
  type AppOptions,
  Controller,
  type ExecutionContext,
  Injectable,
  type Input,
  inject,
  Post,
  UseGuards,
} from '../../src/index.js'
import { connect, createTestApp } from '../../src/testing/index.js'
import { type Connection, type Handlers, Socket, Sockets, type SocketsOptions } from '../../src/ws/index.js'
import { as, ChatController, handmade, lines, refusal, settle, signedIn, socketApp, User } from './fixture.js'

afterEach(() => {
  vi.useRealTimers()
})

const n = { receive: { join: z.string(), leave: z.string(), others: z.number() }, send: { n: z.number() } }

@Controller('a')
class A {
  @Socket(':room', n)
  open({ params }: Input, socket: Connection<typeof n>): Handlers<typeof n> {
    socket.join(params.room!)
    return {
      join: (room) => socket.join(room),
      leave: (room) => socket.leave(room),
      others: (value) => socket.room('x').except(socket).send('n', value),
    }
  }
}

@Controller('b')
class B extends A {}

@Injectable()
class Publisher {
  readonly a = inject(Sockets).of(A, 'open')
  readonly b = inject(Sockets).of(B, 'open')
}

const make = (sockets?: SocketsOptions, more: AppOptions = {}) =>
  socketApp([A, B], { sockets, providers: [Publisher], ...more })
const got = (socket: { messages: ReadonlyArray<{ data: unknown }> }) =>
  socket.messages.map(({ data }) => data)

describe('a room', () => {
  test('reaches its members from a service; except(), leave() and a close take one out', async () => {
    const app = await make()
    const { a } = app.get(Publisher)
    const one = await connect(app, '/a/x')
    const two = await connect(app, '/a/x')
    const other = await connect(app, '/a/y')
    await a.room('x').send('n', 1)
    await a.all().send('n', 2)
    one.send('others', 3)
    two.send('leave', 'x')
    await a.room('x').send('n', 4)
    two.send('join', 'x')
    two.send('join', 'x')
    await a.room('x').send('n', 5)
    two.close()
    await a.room('x').send('n', 6)
    await a.room('nobody').send('n', 7)
    expect(got(one)).toEqual([1, 2, 4, 5, 6])
    expect(got(two)).toEqual([1, 2, 3, 5])
    expect(got(other)).toEqual([2])
  })

  test('of one route and one of another with the same name do not meet', async () => {
    const app = await make()
    const { a, b } = app.get(Publisher)
    const one = await connect(app, '/a/x')
    const two = await connect(app, '/b/x')
    await a.room('x').send('n', 1)
    await b.room('x').send('n', 2)
    await b.all().send('n', 3)
    expect(got(one)).toEqual([1])
    expect(got(two)).toEqual([2, 3])
  })

  test('may have a name that every object has', async () => {
    const app = await make()
    const { a } = app.get(Publisher)
    const sockets = []
    for (const room of ['__proto__', 'constructor', 'toString']) {
      await a.room(room).send('n', 0)
      const socket = await connect(app, `/a/${room}`)
      await a.room(room).send('n', 1)
      sockets.push(socket)
    }
    expect(sockets.map(got)).toEqual([[1], [1], [1]])
  })

  test('is known to onClose, which runs once and can tell the others', async () => {
    const schemas = { send: { left: z.array(z.string()) } }
    const ends: unknown[] = []
    @Controller('p')
    class P {
      @Socket('', schemas)
      open(_input: Input, socket: Connection<typeof schemas>) {
        socket.join('x')
        socket.join('y')
        socket.onClose((closed) => {
          ends.push(closed)
          socket.onClose(() => void ends.push('late'))
          return socket.room('x').send('left', [...socket.rooms])
        })
      }
    }
    const app = await socketApp([P])
    const one = await connect(app, '/p')
    const two = await connect(app, '/p')
    one.close(4001, 'gone')
    expect((await two.next('left')).data).toEqual(['x', 'y'])
    await settle()
    expect(ends).toEqual([{ code: 4001, reason: 'gone' }, 'late'])
    expect(one.messages).toEqual([])
  })

  test('Sockets.of() names a socket route of the app', async () => {
    const app = await make()
    expect(() => app.get(Sockets).of(ChatController, 'join')).toThrow(
      "Sockets.of(ChatController, 'join'): this app has no such @Socket() route",
    )
  })
})

describe('two apps on one transport', () => {
  test('share a room, and the sender gets one copy', async () => {
    const transport = memoryTransport()
    const first = await make({ transport })
    const second = await make({ transport })
    const one = await connect(first, '/a/x')
    const two = await connect(second, '/a/x')
    const elsewhere = await connect(second, '/b/x')
    await first.get(Publisher).a.room('x').send('n', 1)
    // The one that is left out is on this side, and the id travels.
    two.send('others', 2)
    one.send('others', 3)
    await second.get(Publisher).a.all().send('n', 4)
    expect(got(one)).toEqual([1, 2, 4])
    expect(got(two)).toEqual([1, 3, 4])
    expect(got(elsewhere)).toEqual([])
    // A stopped app hears nothing more.
    await second.close()
    await first.get(Publisher).a.room('x').send('n', 5)
    expect(got(two)).toEqual([1, 3, 4])
  })

  test('a transport that fails rejects send() after the sockets here have the message', async () => {
    const { all, logger } = lines()
    for (const publish of [
      () => Promise.reject(new Error('down')),
      () => {
        throw new Error('down')
      },
    ]) {
      const transport: EventTransport = { publish, subscribe: () => () => {} }
      const app = await make({ transport }, { logger })
      const socket = await connect(app, '/a/x')
      await expect(app.get(Publisher).a.room('x').send('n', 1)).rejects.toMatchObject({ status: 500 })
      expect(got(socket)).toEqual([1])
    }
    expect(all.filter((line) => line.level === 'error').map((line) => line.message)).toEqual([
      'A socket message did not reach the other instances',
      'A socket message did not reach the other instances',
    ])
  })

  test('what cannot be read is ignored with a line, and an unknown route without one', async () => {
    const { all, logger } = lines()
    const transport = memoryTransport()
    const app = await make({ transport }, { logger })
    const socket = await connect(app, '/a/x')
    const frame = '{"event":"n","data":1}'
    for (const message of [
      'x',
      'null',
      '{}',
      JSON.stringify({ hino: 'sockets', v: 1, route: '/a/:room', except: [], frame }),
      JSON.stringify({ hino: 'sockets', v: 1, route: '/a/:room', room: 'x', frame }),
      // Everything but the marker.
      JSON.stringify({ route: '/a/:room', room: 'x', except: [], frame }),
      JSON.stringify({ caller: 'unknown' }),
    ]) {
      await transport.publish(message)
    }
    expect(all.filter((line) => line.level === 'warn')).toHaveLength(7)
    for (const name of ['/old', '__proto__']) {
      const unknown = { hino: 'sockets', v: 1, route: name, room: name, except: [], frame }
      await transport.publish(JSON.stringify(unknown))
    }
    expect(all.filter((line) => line.level === 'warn')).toHaveLength(7)
    expect(got(socket)).toEqual([])
  })

  test('what events() broadcasts on the same channel, and another version, reach no socket', async () => {
    const { all, logger } = lines()
    const transport = memoryTransport()
    const app = await make({ transport }, { logger })
    const socket = await connect(app, '/a/x')
    const other = await createTestApp({ plugins: [events({ transport })] })
    await other.get(EventBus).broadcast('price.changed', { route: '/a/:room' })
    expect(all).toEqual([])
    const frame = '{"event":"n","data":1}'
    const message = { hino: 'sockets', from: 'x', route: '/a/:room', room: 'x', except: [], frame }
    await transport.publish(JSON.stringify({ ...message, v: 2 }))
    await transport.publish(JSON.stringify({ ...message, v: 2, caller: 'unknown' }))
    expect(got(socket)).toEqual([])
    expect(all).toMatchObject([
      { level: 'warn', message: expect.stringContaining('another version of Hino') },
    ])
    await transport.publish(JSON.stringify({ ...message, v: 1 }))
    expect(got(socket)).toEqual([1])
    await other.close()
  })

  test('without a transport the boot says so; memoryTransport() says that it is meant', async () => {
    const { all, logger } = lines()
    await make({}, { logger })
    expect(all).toMatchObject([
      { level: 'warn', message: expect.stringContaining('Rooms reach the sockets of this process alone') },
    ])
    all.length = 0
    await make({ transport: memoryTransport() }, { logger })
    expect(all).toEqual([])
  })
})

describe('the caller', () => {
  const caller = (c: Context) => User.find(c)

  test('over maxPerCaller is a 429, and a closed socket gives the place back', async () => {
    const app = await socketApp([ChatController], { sockets: { caller, maxPerCaller: 2 } })
    const first = await connect(app, '/chat/lobby', as('ada'))
    await connect(app, '/chat/other', as('ada'))
    const refused = await refusal(connect(app, '/chat/lobby', as('ada')))
    expect(refused.status).toBe(429)
    expect(app.get(ChatController).joined).toBe(2)
    await connect(app, '/chat/lobby', as('grace'))
    first.close()
    await connect(app, '/chat/lobby', as('ada'))
  })

  test('has 10 sockets by default, and an address, which many people share, 100', async () => {
    const { all, logger } = lines()
    @Controller('open')
    class Open {
      @Socket()
      @UseGuards(({ c }: ExecutionContext) => {
        const user = c.req.header('x-user')
        if (user) User.set(c, user)
        return true
      })
      open() {}
    }
    const app = await socketApp([Open], { logger, sockets: { caller } })
    for (let i = 0; i < 10; i++) await connect(app, '/open', as('ada'))
    expect((await refusal(connect(app, '/open', as('ada')))).status).toBe(429)
    expect(all.filter((line) => line.level === 'warn' && line.message.includes('address'))).toEqual([])
    for (let i = 0; i < 100; i++) await connect(app, '/open')
    for (let i = 0; i < 2; i++) expect((await refusal(connect(app, '/open'))).status).toBe(429)
    // Said once, with what to set.
    const said = all.filter((line) => line.message.includes('trustProxy'))
    expect(said).toMatchObject([{ level: 'warn' }])

    // A value of the application's own is for both.
    const strict = await socketApp([Open], { sockets: { caller, maxPerCaller: 1 } })
    await connect(strict, '/open')
    expect((await refusal(connect(strict, '/open'))).status).toBe(429)
  })

  test('disconnect() closes its sockets with 4401, in every app on the transport', async () => {
    const transport = memoryTransport()
    @Controller('session')
    @UseGuards(signedIn)
    class SessionController {
      private sockets = inject(Sockets)
      @Post('end')
      end(_input: Input, c: Context) {
        return this.sockets.disconnect(User.get(c))
      }
    }
    const apps = await Promise.all(
      [1, 2].map(() => socketApp([ChatController, SessionController], { sockets: { caller, transport } })),
    )
    const mine = await Promise.all(apps.map((app) => connect(app, '/chat/lobby', as('ada'))))
    const theirs = await connect(apps[1]!, '/chat/lobby', as('grace'))
    expect((await apps[0]!.request('/session/end', { method: 'POST', ...as('ada') })).status).toBe(204)
    for (const socket of mine) {
      expect(await socket.closed).toEqual({ code: 4401, reason: 'Signed out' })
    }
    theirs.send('say', { text: 'still here' })
    await theirs.next('said')
  })

  test('disconnect() reaches an upgrade that is on its way: in a guard, or in the method', async () => {
    for (const place of ['guard', 'method'] as const) {
      let go!: () => void
      const waiting = new Promise<void>((resolve) => {
        go = resolve
      })
      const reached = vi.fn()
      const wait = async (where: string) => {
        if (where !== place) return
        reached()
        await waiting
      }
      @Controller('slow')
      class Slow {
        @Socket()
        @UseGuards(async (context: ExecutionContext) => {
          signedIn(context)
          await wait('guard')
          return true
        })
        open() {
          return wait('method')
        }
      }
      const app = await socketApp([Slow], { sockets: { caller } })
      const connecting = connect(app, '/slow', as('ada'))
      const other = connect(app, '/slow', as('grace'))
      await vi.waitFor(() => expect(reached).toHaveBeenCalledTimes(2))
      await app.get(Sockets).disconnect('ada')
      go()
      expect((await (await connecting).closed).code, place).toBe(4401)
      await other
      // Whoever signs in again is not kept out.
      const again = await connect(app, '/slow', as('ada'))
      let ended = false
      void again.closed.then(() => {
        ended = true
      })
      await settle()
      expect(ended).toBe(false)
    }
  })

  test('disconnect() while the method runs: the client gets the close, and nothing that waited', async () => {
    const schemas = { send: { secret: z.string() } }
    let go!: () => void
    const waiting = new Promise<void>((resolve) => {
      go = resolve
    })
    const sent = vi.fn()
    @Controller('slow')
    class Slow {
      @Socket('', schemas)
      @UseGuards(signedIn)
      async open(_input: Input<typeof schemas>, socket: Connection<typeof schemas>) {
        socket.join('all')
        await socket.send('secret', 'from the method')
        sent()
        await waiting
        // The method does not know that its caller is gone.
        await socket.send('secret', 'after the wait')
      }
    }
    const app = await socketApp([Slow], { sockets: { caller } })
    const connecting = connect(app, '/slow', as('ada'))
    const other = connect(app, '/slow', as('grace'))
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
    const room = app.get(Sockets).of(Slow, 'open').room('all')
    await room.send('secret', 'from the room')
    await app.get(Sockets).disconnect('ada')
    await room.send('secret', 'after the sign-out')
    go()
    const socket = await connecting
    expect(await socket.closed).toEqual({ code: 4401, reason: 'Signed out' })
    expect(socket.messages).toEqual([])
    // Whoever is still signed in gets all of it.
    expect((await other).messages.map(({ data }) => data)).toEqual([
      'from the method',
      'from the room',
      'after the sign-out',
      'after the wait',
    ])
  })

  test('disconnect() between the answer and the handshake does the same, also after another close', async () => {
    const schemas = { send: { secret: z.string() } }
    let connection!: Connection<typeof schemas>
    @Controller('a')
    class Answered {
      @Socket('', schemas)
      @UseGuards(signedIn)
      open(_input: Input<typeof schemas>, socket: Connection<typeof schemas>) {
        connection = socket
      }
    }
    for (const [first, code, reason] of [
      [undefined, 4401, 'Signed out'],
      [() => connection.close(4400, 'Full'), 4400, 'Full'],
    ] as const) {
      const app = await socketApp([Answered], { sockets: { caller } })
      const { answered, wire } = handmade(app, '/a', { 'x-user': 'ada' })
      const opening = await answered()
      await connection.send('secret', 'x')
      first?.()
      await app.get(Sockets).disconnect('ada')
      await connection.send('secret', 'y')
      opening.opened(wire)
      expect(wire.send).not.toHaveBeenCalled()
      expect(wire.close).toHaveBeenCalledExactlyOnceWith(code, reason)
    }
  })

  test('disconnect() needs the option and a caller', async () => {
    const without = await socketApp([ChatController])
    await expect(without.get(Sockets).disconnect('ada')).rejects.toThrow('Give sockets() a `caller`')
    const app = await socketApp([ChatController], { sockets: { caller } })
    await expect(app.get(Sockets).disconnect(undefined as never)).rejects.toThrow('the caller is missing')
    // An address is no caller.
    await expect(app.get(Sockets).disconnect('nobody')).resolves.toBeUndefined()
  })
})
