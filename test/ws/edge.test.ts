import { describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { Controller, type ExecutionContext, type Input, UseGuards } from '../../src/index.js'
import { connect } from '../../src/testing/index.js'
import { type Connection, Socket, Sockets } from '../../src/ws/index.js'
import { as, handmade, lines, signedIn, socketApp, User } from './fixture.js'

test('a message that arrives as the socket is read again pauses it again', async () => {
  let running = 0
  let most = 0
  const gates: Array<() => void> = []
  @Controller('a')
  class A {
    @Socket('', { receive: { n: z.number() } })
    open() {
      return {
        n: async () => {
          most = Math.max(most, ++running)
          await new Promise<void>((resolve) => gates.push(resolve))
          running--
        },
      }
    }
  }
  const app = await socketApp([A])
  const { answered, wire } = handmade(app, '/a')
  let reading = true
  const held: string[] = []
  const deliver = (frame: string) => (reading ? wire.onMessage(frame) : void held.push(frame))
  wire.pause.mockImplementation(() => {
    reading = false
  })
  // As the pair of `connect()`: what was held arrives inside the call.
  wire.resume.mockImplementation(() => {
    reading = true
    while (reading && held.length > 0) deliver(held.shift()!)
  })
  ;(await answered()).opened(wire)
  for (const n of [1, 2, 3]) deliver(`{"event":"n","data":${n}}`)
  for (let n = 1; n <= 3; n++) {
    await vi.waitFor(() => expect(gates).toHaveLength(n))
    expect(reading, `during ${n}`).toBe(false)
    expect(held).toHaveLength(3 - n)
    gates[n - 1]!()
  }
  await vi.waitFor(() => expect(reading).toBe(true))
  expect(most).toBe(1)
})

describe('a caller', () => {
  const joined = vi.fn()
  let go: () => void = () => {}
  let reached = false
  @Controller('slow')
  class Slow {
    @Socket()
    @UseGuards(async (context: ExecutionContext) => {
      signedIn(context)
      reached = true
      await new Promise<void>((resolve) => {
        go = resolve
      })
      return true
    })
    open() {
      joined()
    }
  }

  test('that was disconnected while the guards ran is told so, and the method does not run', async () => {
    const app = await socketApp([Slow], { sockets: { caller: (c) => User.get(c) } })
    const connecting = connect(app, '/slow', as('ada'))
    await vi.waitFor(() => expect(reached).toBe(true))
    await app.get(Sockets).disconnect('ada')
    go()
    expect((await (await connecting).closed).code).toBe(4401)
    expect(joined).not.toHaveBeenCalled()
  })
})

test('what waits for a socket that is not open yet is counted in bytes', async () => {
  const schemas = { send: { x: z.string() } }
  @Controller('a')
  class A {
    @Socket('', schemas)
    open(_input: Input<typeof schemas>, _socket: Connection<typeof schemas>) {}
  }
  const app = await socketApp([A], { sockets: { maxBuffered: 100 } })
  const { answered, wire } = handmade(app, '/a')
  const opening = await answered()
  const room = app.get(Sockets).of(A, 'open').all()
  // 50 characters and 150 bytes, with a second one that finds too much.
  await room.send('x', '\u20ac'.repeat(50))
  await room.send('x', 'y')
  opening.opened(wire)
  expect(wire.cut).toHaveBeenCalledTimes(1)
})

test('the name of an event that the route does not have is not written to the log in full', async () => {
  const { all, logger } = lines()
  @Controller('a')
  class A {
    @Socket()
    open() {}
  }
  const app = await socketApp([A], { logger })
  const socket = await connect(app, '/a')
  socket.send('n'.repeat(60_000))
  await socket.next('error')
  expect(JSON.stringify(all).length).toBeLessThan(5_000)
})

describe('who was disconnected while upgrades are on their way', () => {
  const gates = new Map<string, () => void>()
  @Controller('held')
  class Held {
    @Socket()
    @UseGuards(async (context: ExecutionContext) => {
      signedIn(context)
      await new Promise<void>((resolve) => gates.set(User.get(context.c), resolve))
      return true
    })
    open() {}
  }

  test('is forgotten once no upgrade that is left began before', async () => {
    const app = await socketApp([Held], { sockets: { caller: (c) => User.get(c) } })
    const sockets = app.get(Sockets)
    let kept: Map<unknown, unknown> | undefined
    const set = Map.prototype.set
    const watched = vi.spyOn(Map.prototype, 'set').mockImplementation(function (
      this: Map<unknown, unknown>,
      ...pair
    ) {
      if (pair[0] === 'key:gone' && typeof pair[1] === 'number') kept = this
      return set.apply(this, pair)
    })
    const open = async (user: string) => {
      const connecting = connect(app, '/held', as(user))
      await vi.waitFor(() => expect(gates.has(user)).toBe(true))
      return connecting
    }
    // There is always one on its way, as under steady traffic.
    const first = open('a')
    await vi.waitFor(() => expect(gates.has('a')).toBe(true))
    await sockets.disconnect('gone')
    watched.mockRestore()
    const second = open('b')
    await vi.waitFor(() => expect(gates.has('b')).toBe(true))
    await sockets.disconnect('b')
    gates.get('a')!()
    await first
    expect([...kept!.keys()]).toEqual(['key:b'])
    gates.get('b')!()
    expect((await (await second).closed).code).toBe(4401)
    expect(kept!.size).toBe(0)
  })
})
