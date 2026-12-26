/** What needs a Redis, at `REDIS_URL`: BullMQ, and the Redis stores of locks, the cache and events. */
import { createApp } from 'hinojs'
import { Cache, cache, redisStore as cacheStore } from 'hinojs/cache'
import { createEvent, EventBus, events, OnEvent, redisTransport } from 'hinojs/events'
import { Locks, redisStore as lockStore, locks } from 'hinojs/lock'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'
import { Redis } from 'ioredis'
import { check, equal, pause } from './report.js'

const url = new URL(process.env.REDIS_URL!)
const off = { logger: false as const }

const Reports = createQueue<{ id: number }>('reports')
const PriceChanged = createEvent<string>('price.changed')
const done: number[] = []
const heard: string[] = []
class Consumer {
  @Consume(Reports)
  run(payload: { id: number }) {
    done.push(payload.id)
  }
}
class Listener {
  @OnEvent(PriceChanged)
  run(sku: string) {
    heard.push(sku)
  }
}

await check('use hinojs/queue/bullmq: a job through Redis, and close', async () => {
  const connection = { host: url.hostname, port: Number(url.port) }
  const app = await createApp({
    providers: [Consumer],
    plugins: [queues({ adapter: bullmq({ connection }) })],
    ...off,
  })
  await app.get(Queues).add(Reports, { id: 7 })
  for (let i = 0; i < 300 && done.length === 0; i++) await pause(20)
  equal(done, [7])
  await app.close()
})

await check('use the Redis stores of hinojs/cache, lock and events', async () => {
  const redis = new Redis(url.href)
  const app = await createApp({
    providers: [Listener],
    plugins: [
      cache({ store: cacheStore(redis) }),
      locks({ store: lockStore(redis) }),
      events({ transport: redisTransport(redis) }),
    ],
    ...off,
  })
  await app.get(Cache).set('k', 1, { ttl: 10_000 })
  equal(await app.get(Cache).get('k'), 1)
  equal(await app.get(Locks).run('l', () => 'held'), 'held')
  await app.get(EventBus).broadcast(PriceChanged, 'tea')
  for (let i = 0; i < 100 && heard.length === 0; i++) await pause(20)
  equal(heard, ['tea'])
  await app.close()
  await redis.quit()
})

process.exit(process.exitCode ?? 0)
