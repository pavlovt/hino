import { Redis } from 'ioredis'
import { afterAll, describe, expect, test } from 'vitest'
import { createEvent, EventBus, events, OnEvent, redisTransport } from '../../src/events/index.js'
import { Controller, createApp, Get, Injectable } from '../../src/index.js'
import { rateLimit, redisStore } from '../../src/rate-limit/index.js'
import { Cron, redisLock, type ScheduleAdapter, schedule } from '../../src/schedule/index.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

describe.skipIf(!url)('more than one instance, over Redis', () => {
  // Made lazily: without REDIS_URL nothing connects.
  let client: Redis | undefined
  const redis = () => (client ??= new Redis(url!, { maxRetriesPerRequest: null }))
  const unique = `hino-test-${Date.now()}`
  afterAll(async () => {
    await client?.quit()
  })

  test('redisLock gives a name to one caller until its time is over', async () => {
    const lock = redisLock(redis(), { prefix: `${unique}:lock:` })
    const other = redisLock(redis(), { prefix: `${unique}:lock:` })
    expect(await lock.acquire('job@1', 300)).toBe(true)
    expect(await other.acquire('job@1', 300)).toBe(false)
    expect(await other.acquire('job@2', 300)).toBe(true)
    expect(await redis().pttl(`${unique}:lock:job@1`)).toBeGreaterThan(0)
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(await other.acquire('job@1', 300)).toBe(true)
  })

  test('two apps with a lock in Redis run a tick of a cron job once', async () => {
    const runs: string[] = []
    const instance = async (name: string) => {
      const ticks: Array<(scheduledFor?: Date) => void> = []
      const adapter: ScheduleAdapter = {
        cron(_expression, _options, tick) {
          ticks.push(tick)
          return () => {}
        },
        interval: () => () => {},
        timeout: () => () => {},
      }
      @Injectable()
      class Jobs {
        @Cron('0 3 * * *', { lock: true })
        report() {
          runs.push(name)
        }
      }
      const app = await createApp({
        plugins: [schedule({ adapter, lock: redisLock(redis(), { prefix: `${unique}:cron:` }) })],
        providers: [Jobs],
        logger: false,
      })
      return { app, tick: ticks[0]! }
    }
    const a = await instance('a')
    const b = await instance('b')
    const due = new Date('2026-01-01T03:00:00.000Z')
    a.tick(due)
    b.tick(due)
    await a.app.close() // waits for the lock's answer and the run
    await b.app.close()
    expect(runs).toHaveLength(1)
  })

  test('redisStore counts in one step, and forgets the count when its window ends', async () => {
    const store = redisStore(redis(), { prefix: `${unique}:rate:` })
    const other = redisStore(redis(), { prefix: `${unique}:rate:` })
    const hits = await Promise.all(
      Array.from({ length: 50 }, (_, i) => (i % 2 ? store : other).hit('ada', 400, 5)),
    )
    expect(hits.map((hit) => hit.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    )
    for (const { resetIn } of hits) {
      expect(resetIn).toBeGreaterThan(0)
      expect(resetIn).toBeLessThanOrEqual(400)
    }
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect((await store.hit('ada', 400, 5)).count).toBe(1)
    // A key that has lost its end would count for ever.
    await redis().persist(`${unique}:rate:ada`)
    expect(await store.hit('ada', 400, 5)).toEqual({ count: 2, resetIn: 400 })
  })

  test('two apps with a store in Redis share a rate limit', async () => {
    @Controller('things')
    class Things {
      @Get()
      list() {
        return []
      }
    }
    const instance = () =>
      createApp({
        controllers: [Things],
        plugins: [
          rateLimit({ limit: 5, window: 60_000, store: redisStore(redis(), { prefix: `${unique}:app:` }) }),
        ],
        logger: false,
      })
    const apps = [await instance(), await instance()]
    const env = { incoming: { socket: { remoteAddress: '203.0.113.1' } } }
    const all = await Promise.all(
      Array.from({ length: 20 }, (_, i) => apps[i % 2]!.request('/things', {}, env)),
    )
    expect(all.filter((response) => response.status === 200)).toHaveLength(5)
    expect(all.filter((response) => response.status === 429)).toHaveLength(15)
    await redis().del(`${unique}:app:default|60000|address:203.0.113.1`)
  })

  test('a broadcast reaches the other instance through Redis, and close ends the subscription', async () => {
    const Changed = createEvent<{ id: number }>('thing.changed')
    const heard: string[] = []
    let resolveBoth!: () => void
    const both = new Promise<void>((resolve) => (resolveBoth = resolve))
    const instance = (name: string) => {
      @Injectable()
      class Listeners {
        @OnEvent(Changed)
        onChanged(thing: { id: number }) {
          heard.push(`${name} ${thing.id}`)
          if (heard.length === 2) resolveBoth()
        }
      }
      return createApp({
        plugins: [events({ transport: redisTransport(redis(), { channel: `${unique}:events` }) })],
        providers: [Listeners],
        logger: false,
      })
    }
    const a = await instance('a')
    const b = await instance('b')
    const subscribers = async () =>
      Number(((await redis().pubsub('NUMSUB', `${unique}:events`)) as unknown[])[1])
    expect(await subscribers()).toBe(2)

    await a.get(EventBus).broadcast(Changed, { id: 4 })
    await both
    expect(heard.sort()).toEqual(['a 4', 'b 4'])

    await a.close()
    await b.close()
    expect(await subscribers()).toBe(0)
    // The app's own connection is still open: the app made it, and the app closes it.
    expect(await redis().ping()).toBe('PONG')
  })
})
