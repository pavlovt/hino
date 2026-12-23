import { describe, expect, test } from 'vitest'
import {
  createEvent,
  EventBus,
  type EventTransport,
  events,
  memoryTransport,
  OnEvent,
  redisTransport,
} from '../../src/events/index.js'
import {
  type App,
  createApp,
  Injectable,
  inject,
  type LogFields,
  Logger,
  type OnApplicationBootstrap,
} from '../../src/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug() {}
  info() {}
  warn(message: string, fields?: LogFields) {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields) {
    this.entries.push({ level: 'error', message, fields })
  }
}

const PriceChanged = createEvent<{ id: number; at: Date }>('price.changed')
const OrderPlaced = createEvent<{ id: number }>('order.placed')
const Flushed = createEvent('cache.flushed')

/** One instance of the same app: its listeners write to `heard` under the instance's name. */
function instance(name: string, heard: string[], transport: EventTransport | undefined, logger?: Logger) {
  @Injectable()
  class Listeners {
    @OnEvent(PriceChanged)
    onPrice(change: { id: number; at: Date }) {
      heard.push(`${name} price ${change.id} ${typeof change.at === 'string' ? 'string' : 'date'}`)
    }

    @OnEvent(OrderPlaced)
    onOrder(order: { id: number }) {
      heard.push(`${name} order ${order.id}`)
    }

    @OnEvent(Flushed)
    onFlush(payload: unknown) {
      heard.push(`${name} flushed ${String(payload)}`)
    }
  }
  return createApp({
    plugins: [events(transport ? { transport } : {})],
    providers: [Listeners],
    logger: logger ?? false,
  })
}

const bus = (app: App) => app.get(EventBus)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('events between instances', () => {
  test('broadcast reaches the listeners of every instance once; emit stays in its own', async () => {
    const heard: string[] = []
    const transport = memoryTransport()
    const a = await instance('a', heard, transport)
    const b = await instance('b', heard, transport)
    const c = await instance('c', heard, transport)

    await bus(a).broadcast(PriceChanged, { id: 1, at: new Date() })
    await settle()
    // The payload travels as JSON: the instance that made it has the date, the others a string.
    expect(heard.sort()).toEqual(['a price 1 date', 'b price 1 string', 'c price 1 string'])

    heard.length = 0
    await bus(b).emit(OrderPlaced, { id: 7 })
    await settle()
    expect(heard).toEqual(['b order 7'])

    heard.length = 0
    await bus(c).broadcast(Flushed)
    await bus(c).broadcast('order.placed', { id: 8 })
    await settle()
    expect(heard.sort()).toEqual([
      'a flushed undefined',
      'a order 8',
      'b flushed undefined',
      'b order 8',
      'c flushed undefined',
      'c order 8',
    ])

    // An instance that has closed hears nothing more.
    await b.close()
    heard.length = 0
    await bus(a).broadcast(OrderPlaced, { id: 9 })
    await settle()
    expect(heard.sort()).toEqual(['a order 9', 'c order 9'])
    await a.close()
    await c.close()
  })

  test('without a transport, broadcast is emit', async () => {
    const heard: string[] = []
    const app = await instance('solo', heard, undefined)
    await bus(app).broadcast(OrderPlaced, { id: 1 })
    expect(heard).toEqual(['solo order 1'])
    await app.close()
  })

  test('a broadcast made in a bootstrap hook is published', async () => {
    const heard: string[] = []
    const transport = memoryTransport()
    const first = await instance('first', heard, transport)
    @Injectable()
    class Boot implements OnApplicationBootstrap {
      private bus = inject(EventBus)

      async onApplicationBootstrap() {
        await this.bus.broadcast(OrderPlaced, { id: 3 })
      }
    }
    const second = await createApp({ plugins: [events({ transport })], providers: [Boot], logger: false })
    await settle()
    expect(heard).toEqual(['first order 3'])
    await first.close()
    await second.close()
  })

  test('a broadcast that cannot be published rejects, after the listeners here have run', async () => {
    const heard: string[] = []
    const transport: EventTransport = {
      publish: async () => {
        throw new Error('redis is down')
      },
      subscribe: () => () => {},
    }
    const app = await instance('a', heard, transport)
    await expect(bus(app).broadcast(OrderPlaced, { id: 1 })).rejects.toThrow('redis is down')
    expect(heard).toEqual(['a order 1'])
    await app.close()
  })

  test('a message that is not an event is ignored with a warning; close ends the subscription', async () => {
    const logger = new MemoryLogger()
    const heard: string[] = []
    let receive!: (message: string) => void
    let unsubscribed = 0
    const transport: EventTransport = {
      publish() {},
      subscribe(listener) {
        receive = listener
        return async () => void unsubscribed++
      },
    }
    const app = await instance('a', heard, transport, logger)
    receive('not json')
    receive('{"payload":1}')
    receive('null')
    expect(logger.entries.map((entry) => entry.message)).toEqual(
      Array(3).fill('Event transport: a message that is not an event was ignored'),
    )
    receive(JSON.stringify({ from: 'another instance', event: 'order.placed', payload: { id: 5 } }))
    await settle()
    expect(heard).toEqual(['a order 5'])
    await app.close()
    expect(unsubscribed).toBe(1)
  })

  test('close waits for a listener that an event from another instance started', async () => {
    const transport = memoryTransport()
    const steps: string[] = []
    let finish!: () => void
    @Injectable()
    class Slow {
      @OnEvent(OrderPlaced)
      async onOrder() {
        steps.push('listener started')
        await new Promise<void>((resolve) => (finish = resolve))
        steps.push('listener done')
      }
    }
    const a = await createApp({ plugins: [events({ transport })], logger: false })
    const b = await createApp({ plugins: [events({ transport })], providers: [Slow], logger: false })
    await bus(a).broadcast(OrderPlaced, { id: 1 })
    await settle()
    const closed = b.close().then(() => steps.push('closed'))
    await settle()
    expect(steps).toEqual(['listener started'])
    finish()
    await closed
    expect(steps).toEqual(['listener started', 'listener done', 'closed'])
    await a.close()
  })

  test('redisTransport publishes on one connection and subscribes on a second one', async () => {
    const log: string[] = []
    const channels = new Map<string, Array<(channel: string, message: string) => void>>()
    const client = (name: string) => ({
      async publish(channel: string, message: string) {
        log.push(`${name} publish ${channel}`)
        for (const listener of channels.get(channel) ?? []) listener(channel, message)
        return 1
      },
      duplicate() {
        const listeners: Array<(channel: string, message: string) => void> = []
        return {
          on(event: string, listener: (...args: any[]) => void) {
            if (event === 'message') listeners.push(listener)
          },
          async subscribe(channel: string) {
            log.push(`${name} copy subscribe ${channel}`)
            channels.set(channel, [...(channels.get(channel) ?? []), ...listeners])
          },
          async quit() {
            log.push(`${name} copy quit`)
          },
        }
      },
    })
    const heard: string[] = []
    const a = await instance('a', heard, redisTransport(client('a')))
    const b = await instance('b', heard, redisTransport(client('b'), { channel: 'hino:events' }))
    await bus(a).broadcast(OrderPlaced, { id: 2 })
    await settle()
    expect(heard.sort()).toEqual(['a order 2', 'b order 2'])
    await a.close()
    await b.close()
    expect(log).toEqual([
      'a copy subscribe hino:events',
      'b copy subscribe hino:events',
      'a publish hino:events',
      'a copy quit',
      'b copy quit',
    ])
  })
})
