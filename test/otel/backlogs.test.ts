// The gauges of what waits: with the queue in memory, and with stores that fail, hang or know
// nothing. That of BullMQ is in test/queue/bullmq.test.ts, that of the outbox in test/outbox.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type App, createApp, Injectable } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import {
  Consume,
  createQueue,
  memoryQueue,
  type QueueAdapter,
  type QueueCounts,
  Queues,
  queues,
} from '../../src/queue/index.js'
import { gate, memoryLog } from '../outbox/fixture.js'
import { startSdk } from './sdk.js'

const Mails = createQueue<string>('mails')
const Other = createQueue<string>('other')
const GAUGE = 'hino.queue.job.count'

let sdk: ReturnType<typeof startSdk>
let apps: App[] = []
let working = gate()
beforeEach(() => {
  sdk = startSdk({ delta: true })
  working = gate()
})
afterEach(async () => {
  working.open()
  await Promise.all(apps.map((app) => app.close()))
  apps = []
  await sdk.stop()
})

@Injectable()
class Mailer {
  @Consume(Mails)
  async send(mail: string) {
    if (mail === 'bad') throw new Error('no')
    await working.opened
  }
}

/** The queue in memory with another `counts`, or with none. */
function adapterWith(counts?: () => Promise<QueueCounts>): QueueAdapter {
  const inner = memoryQueue()
  return {
    name: 'mine',
    add: (...args) => inner.add(...args),
    consume: (...args) => inner.consume(...args),
    ...(counts ? { counts } : {}),
  }
}

async function start(adapter: QueueAdapter, options: { otel?: boolean; serve?: boolean } = {}) {
  const log = memoryLog()
  const app = await createApp({
    plugins: [...(options.otel === false ? [] : [otel()]), queues({ adapter })],
    providers: [Mailer],
    logger: log.logger,
    ...(options.serve === undefined ? {} : { serve: options.serve }),
  })
  apps.push(app)
  return { app, jobs: app.get(Queues), warnings: () => log.of('what waits could not be read') }
}

const states = async () =>
  Object.fromEntries(
    (await sdk.gauge(GAUGE)).map(({ attributes, value }) => [attributes['hino.queue.job.state'], value]),
  )

describe('the queue in memory', () => {
  test('has a gauge by state for each queue that the app consumes', async () => {
    const { app, jobs } = await start(memoryQueue())
    expect(await states()).toEqual({ waiting: 0, delayed: 0, active: 0, failed: 0 })
    for (const mail of ['bad', 'a', 'b', 'c']) await jobs.add(Mails, mail)
    await jobs.add(Mails, 'later', { delay: 60_000 })
    await jobs.add(Other, 'x')
    await jobs.add(Other, 'y', { delay: 60_000 })
    await expect.poll(states).toEqual({ waiting: 2, delayed: 1, active: 1, failed: 1 })
    expect((await sdk.gauge(GAUGE))[0]?.attributes).toEqual({
      'messaging.system.name': 'memory',
      'messaging.destination.name': 'mails',
      'hino.queue.job.state': 'waiting',
    })
    working.open()
    await app.close()
    expect(await sdk.gauge(GAUGE)).toEqual([])
  })
})

describe('two apps in one process', () => {
  test('report the larger number, and the other goes on when one closes', async () => {
    const many = await start(adapterWith(async () => ({ waiting: 9, delayed: 1 })))
    const few = await start(adapterWith(async () => ({ waiting: 0, delayed: 2 })))
    expect(await states()).toEqual({ waiting: 9, delayed: 2 })
    await many.app.close()
    expect(await states()).toEqual({ waiting: 0, delayed: 2 })
    await few.app.close()
    expect(await states()).toEqual({})
    await start(adapterWith(async () => ({ waiting: 4, delayed: 0 })))
    expect(await states()).toEqual({ waiting: 4, delayed: 0 })
  })
})

describe('an adapter', () => {
  test('without the function works as before', async () => {
    const { jobs, warnings } = await start(adapterWith())
    await jobs.add(Mails, 'a')
    expect(await sdk.gauge(GAUGE)).toEqual([])
    // The metrics that were there before still are.
    working.open()
    await expect.poll(async () => (await sdk.points('messaging.process.duration'))[0]?.count).toBe(1)
    expect(warnings()).toEqual([])
  })

  test('that does not know every state reports those it knows', async () => {
    await start(adapterWith(async () => ({ waiting: 3, delayed: 0 })))
    expect(await states()).toEqual({ waiting: 3, delayed: 0 })
  })

  test('is asked by nobody without otel(), without an SDK, and in an app that does not serve', async () => {
    const counts = vi.fn(async () => ({ waiting: 1, delayed: 0 }))
    await start(adapterWith(counts), { otel: false })
    await start(adapterWith(counts), { serve: false })
    await sdk.gauge(GAUGE)
    await sdk.stop()
    await start(adapterWith(counts))
    sdk = startSdk()
    await sdk.gauge(GAUGE)
    expect(counts).not.toHaveBeenCalled()
  })
})

describe('a store', () => {
  test('that fails is not reported, with one line in the log, and the other metrics go out', async () => {
    let down = true
    const counts = vi.fn(async () => {
      if (down) throw new Error('Redis is down')
      return { waiting: 7, delayed: 0 }
    })
    const { jobs, warnings } = await start(adapterWith(counts))
    await jobs.add(Mails, 'bad')
    await expect.poll(async () => (await sdk.points('messaging.process.duration'))[0]?.count).toBe(1)
    for (let n = 0; n < 5; n++) expect(await states()).toEqual({})
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toMatchObject({
      level: 'warn',
      fields: { queue: 'mails', error: { message: 'Redis is down' } },
    })
    down = false
    expect(await states()).toEqual({ waiting: 7, delayed: 0 })
  })

  test('that fails later has its last number again from the SDK, as the guide says', async () => {
    await sdk.stop()
    sdk = startSdk()
    let down = false
    const { warnings } = await start(
      adapterWith(async () => {
        if (down) throw new Error('Redis is down')
        return { waiting: 7, delayed: 0 }
      }),
    )
    expect(await states()).toEqual({ waiting: 7, delayed: 0 })
    down = true
    expect(await states()).toEqual({ waiting: 7, delayed: 0 })
    expect(warnings()).toHaveLength(1)
  })

  test('that fails again within a minute is told when that lasts', async () => {
    const now = performance.now.bind(performance)
    let ahead = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + ahead)
    try {
      let down = true
      const { warnings } = await start(
        adapterWith(async () => {
          if (down) throw new Error('Redis is down')
          return { waiting: 7, delayed: 0 }
        }),
      )
      await states()
      expect(warnings()).toHaveLength(1)
      down = false
      expect(await states()).toEqual({ waiting: 7, delayed: 0 })
      down = true
      await states()
      expect(warnings()).toHaveLength(1)
      ahead = 61_000
      await states()
      expect(warnings()).toHaveLength(2)
      ahead = 200_000
      await states()
      expect(warnings()).toHaveLength(2)
    } finally {
      clock.mockRestore()
    }
  })

  test('that throws at once does the same', async () => {
    const { warnings } = await start(
      adapterWith(() => {
        throw new Error('at once')
      }),
    )
    expect(await states()).toEqual({})
    expect(warnings()).toHaveLength(1)
  })

  test('that hangs holds an export up for two seconds, and is not asked twice', async () => {
    const hanging = gate()
    const counts = vi.fn(async () => {
      await hanging.opened
      return { waiting: 7, delayed: 0 }
    })
    const { warnings } = await start(adapterWith(counts))
    const before = performance.now()
    expect(await states()).toEqual({})
    expect(performance.now() - before).toBeLessThan(4_000)
    expect(await states()).toEqual({})
    expect(counts).toHaveBeenCalledTimes(1)
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]?.fields.error.message).toBe('No answer in 2000 ms')
    hanging.open()
    await expect.poll(states).toEqual({ waiting: 7, delayed: 0 })
  }, 20_000)

  test('that hangs does not log when the app closes in the meantime', async () => {
    const { app, warnings } = await start(adapterWith(() => new Promise(() => {})))
    const collecting = states()
    await app.close()
    expect(await collecting).toEqual({})
    expect(warnings()).toEqual([])
  }, 20_000)
})
