// Listeners that come and go, a Redis that is down, and broadcasts that would go round.
import { type AddressInfo, createServer } from 'node:net'
import { Redis } from 'ioredis'
import { describe, expect, test, vi } from 'vitest'
import {
  createEvent,
  EventBus,
  type EventTransport,
  events,
  memoryTransport,
  redisTransport,
} from '../../src/events/index.js'
import { type App, createApp, type LogFields } from '../../src/index.js'

const Changed = createEvent<{ n: number }>('changed')
const Told = createEvent<{ n: number }>('told')

const start = (transport?: EventTransport, errors: LogFields[] = []) =>
  createApp({
    plugins: [events(transport ? { transport } : {})],
    logger: { debug() {}, info() {}, warn() {}, error: (_message, fields) => void errors.push(fields ?? {}) },
  })
const bus = (app: App) => app.get(EventBus)
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('a name whose last listener is gone is forgotten, and one that came since is kept', async () => {
  const sizes: number[] = []
  const remove = Map.prototype.delete
  const spy = vi.spyOn(Map.prototype, 'delete').mockImplementation(function (
    this: Map<unknown, unknown>,
    key,
  ) {
    const gone = remove.call(this, key)
    if (key === 'order.1') sizes.push(this.size)
    return gone
  })
  const events = new EventBus()
  const heard: string[] = []
  const off = events.on('order.1', () => heard.push('a'))
  const second = events.on('order.1', () => heard.push('b'))
  off()
  expect(sizes).toEqual([])
  second()
  expect(sizes).toEqual([0])
  events.on('order.1', () => heard.push('c'))
  second()
  spy.mockRestore()
  await events.emit('order.1')
  expect(heard).toEqual(['c'])
})

test('an event that a listener emits without waiting is waited for when the app closes', async () => {
  const app = await start()
  const heard: string[] = []
  bus(app).on(Told, async () => {
    await pause(20)
    heard.push('told')
  })
  bus(app).on(Changed, async () => {
    await pause(5)
    void bus(app).emit(Told, { n: 1 })
  })
  void bus(app).emit(Changed, { n: 1 })
  await app.close()
  expect(heard).toEqual(['told'])
})

test('a chain of broadcasts is as long as `maxHops` says, and the log names each event once', async () => {
  const errors: LogFields[] = []
  const app = await createApp({
    plugins: [events({ maxHops: 12 })],
    logger: { debug() {}, info() {}, warn() {}, error: (_message, fields) => void errors.push(fields ?? {}) },
  })
  const heard: number[] = []
  for (const event of [Changed, Told]) {
    bus(app).on(event, async ({ n }) => {
      heard.push(n)
      await bus(app).broadcast(event, { n: n + 1 })
    })
    await bus(app).broadcast(event, { n: 1 })
    expect(heard.splice(0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    await bus(app).broadcast(event, { n: 1 })
    heard.length = 0
  }
  expect(errors).toEqual([{ event: 'changed' }, { event: 'told' }])
  await app.close()
  await expect(createApp({ plugins: [events({ maxHops: 0 })], logger: false })).rejects.toThrow('maxHops')
})

describe('redisTransport when Redis is down', () => {
  // As BullMQ wants a client that it is given.
  const down = () => {
    const redis = new Redis({ host: '127.0.0.1', port: 1, maxRetriesPerRequest: null, lazyConnect: true })
    redis.on('error', () => {})
    return redis
  }

  test('the boot fails with the reason', async () => {
    const redis = down()
    const boot = start(redisTransport(redis, { readyTimeout: 200 }))
    const outcome = await Promise.race([
      boot.then(
        () => 'booted',
        (error: Error) => error.message,
      ),
      pause(4_000).then(() => 'hangs'),
    ])
    redis.disconnect()
    expect(outcome).toMatch(/did not reach Redis in 200 ms: .*ECONNREFUSED/)
  }, 10_000)

  test('the app closes also when Redis stands still, and cuts the connection', async () => {
    let connected = 0
    const server = createServer((socket) => {
      connected++
      socket.on('close', () => connected--)
      socket.on('error', () => {})
      // Answers what comes with connecting and SUBSCRIBE, and never QUIT.
      socket.on('data', (data) => {
        for (const command of String(data).split(/(?=\*\d+\r\n)/)) {
          if (/subscribe/i.test(command)) {
            socket.write('*3\r\n$9\r\nsubscribe\r\n$11\r\nhino:events\r\n:1\r\n')
          } else if (!/quit/i.test(command)) socket.write('+OK\r\n')
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const redis = new Redis({
      host: '127.0.0.1',
      port,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
    })
    const app = await start(redisTransport(redis))
    expect(connected).toBe(1)
    const closed = await Promise.race([app.close().then(() => 'closed'), pause(5_000).then(() => 'hangs')])
    expect(closed).toBe('closed')
    await vi.waitFor(() => expect(connected).toBe(0))
    server.close()
  }, 10_000)
})

describe('broadcasts that lead to one another', () => {
  const said = (errors: LogFields[]) => errors.filter(({ event }) => event !== undefined)

  test('bounded ones are sent: a relay, there and back, and one that counts down', async () => {
    const errors: LogFields[] = []
    const app = await start(memoryTransport(), errors)
    const other = await start(memoryTransport(), errors)
    const heard: string[] = []
    // What one instance emits for itself, told to all, once.
    let relayed = false
    bus(app).on('cache.clear', async () => {
      heard.push('clear')
      if (relayed) return
      relayed = true
      await bus(app).broadcast('cache.clear')
    })
    await bus(app).emit('cache.clear')
    // One record leads to another by way of a second event.
    bus(app).on(Changed, async ({ n }) => {
      heard.push(`changed ${n}`)
      if (n === 1) await bus(app).broadcast(Told, { n: 2 })
    })
    bus(app).on(Told, ({ n }) => bus(app).broadcast(Changed, { n }))
    await bus(app).broadcast(Changed, { n: 1 })
    // Not awaited.
    bus(app).on('touched', ({ left }: { left: number }) => {
      heard.push(`left ${left}`)
      if (left > 0) void bus(app).broadcast('touched', { left: left - 1 })
    })
    await bus(app).broadcast('touched', { left: 9 })
    await pause(20)
    expect(heard.slice(0, 4)).toEqual(['clear', 'clear', 'changed 1', 'changed 2'])
    expect(heard.slice(4)).toEqual(Array.from({ length: 10 }, (_, n) => `left ${9 - n}`))
    expect(errors).toEqual([])
    await app.close()
    await other.close()
  })

  const between = async (rebroadcast: (bus: EventBus, change: { n: number }) => unknown) => {
    const transport = memoryTransport()
    let published = 0
    const counted: EventTransport = {
      publish(message) {
        // Without a limit this never ends.
        if (++published > 5_000) throw new Error('goes round')
        return transport.publish(message)
      },
      subscribe: transport.subscribe,
    }
    const errors: LogFields[] = []
    const apps = [await start(counted, errors), await start(counted, errors)]
    for (const app of apps) bus(app).on(Changed, (change) => rebroadcast(bus(app), change))
    await bus(apps[0]!).broadcast(Changed, { n: 1 })
    // Both instances hear each and send another: 1 + 2 + 4 + ... + 2 ** 9.
    await vi.waitFor(() => expect(published).toBeGreaterThanOrEqual(1023), 20_000)
    await pause(100) // whether it has come to an end
    for (const app of apps) await app.close()
    return { published, errors }
  }

  test.each([
    ['awaited', (bus: EventBus, change: { n: number }) => bus.broadcast(Changed, change)],
    ['not awaited', (bus: EventBus, change: { n: number }) => void bus.broadcast(Changed, change)],
    [
      'after a timer',
      (bus: EventBus, change: { n: number }) => void setTimeout(() => bus.broadcast(Changed, change), 1),
    ],
  ])('one that never ends is stopped after ten, with one line in the log: %s', async (_how, again) => {
    const { published, errors } = await between(again)
    expect(published).toBe(1023)
    expect(errors).toHaveLength(2)
    expect(said(errors).map(({ event }) => event)).toEqual(['changed', 'changed'])
  })

  test.each([
    [undefined, 9],
    ['7', 9],
    [-5, 9],
    [2.5, 8],
    [10, 0],
    [1e300, 0],
  ])('a message says %o broadcasts came before it: %i more', async (hops, more) => {
    let receive!: (message: string) => void
    const sent: unknown[] = []
    const app = await start({
      publish: (message) => void sent.push(JSON.parse(message).hops),
      subscribe(listener) {
        receive = listener
        return () => {}
      },
    })
    bus(app).on(Changed, (change) => bus(app).broadcast(Changed, change))
    receive(JSON.stringify({ from: 'older', event: 'changed', payload: { n: 1 }, ...(hops ? { hops } : {}) }))
    await pause(20)
    expect(sent).toHaveLength(more)
    if (more > 0) expect(Math.max(...(sent as number[]))).toBe(10)
    await app.close()
  })
})

test('a listener that emits itself again does not keep the app from closing', async () => {
  const lines: string[] = []
  const app = await createApp({
    plugins: [events()],
    logger: { debug() {}, info() {}, warn: (line) => void lines.push(line), error() {} },
  })
  let runs = 0
  let on = true
  bus(app).on(Changed, async (change) => {
    runs++
    await pause(1)
    if (on) void bus(app).emit(Changed, change)
  })
  void bus(app).emit(Changed, { n: 1 })
  const closed = await Promise.race([app.close().then(() => 'closed'), pause(8_000).then(() => 'hangs')])
  on = false
  expect(closed).toBe('closed')
  expect(runs).toBeGreaterThan(1)
  expect(lines).toEqual(['Events: listeners that others started while the app closes still run'])
}, 15_000)
