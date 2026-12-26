import { Cluster } from 'ioredis'
import { afterAll, describe, expect, test } from 'vitest'
import { redisStore as cacheStore } from '../../src/cache/index.js'
import { redisTransport } from '../../src/events/index.js'
import { redisStore as idempotencyStore } from '../../src/idempotency/index.js'
import { redisStore as lockStore } from '../../src/lock/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import type { QueueAdapter } from '../../src/queue/index.js'
import { redisStore as rateLimitStore } from '../../src/rate-limit/index.js'
import { redisLock } from '../../src/schedule/index.js'
import { sleep, storeContract } from '../cache/contract.js'

// Needs a Redis Cluster, which `sh test/redis/cluster.sh` starts:
// REDIS_CLUSTER_URL=redis://127.0.0.1:7100 pnpm exec vitest run test/redis/cluster
const url = process.env.REDIS_CLUSTER_URL

describe.skipIf(!url)('on a Redis Cluster', () => {
  // Made lazily: without REDIS_CLUSTER_URL nothing connects. Two, as two processes have.
  const clients: Cluster[] = []
  const redis = (index = 0) =>
    (clients[index] ??= new Cluster([url!], { redisOptions: { maxRetriesPerRequest: null } }))
  const unique = `hino-test-${Date.now()}`
  let made = 0
  const fresh = (name: string) => `${unique}:${name}-${++made}:`

  /** Every key of the cluster that begins with `prefix`, without it. */
  async function keys(prefix: string) {
    await redis().ping()
    const found = await Promise.all(
      redis()
        .nodes('master')
        .map((node) => node.keys(`${prefix}*`)),
    )
    return found
      .flat()
      .map((key) => key.slice(prefix.length))
      .sort()
  }

  afterAll(async () => {
    if (clients.length === 0) return
    const left = await keys('')
    await Promise.all(left.filter((key) => key.includes(unique)).map((key) => redis().del(key)))
    await Promise.all(clients.map((client) => client.quit()))
  })

  describe('a lock', () => {
    test('is taken, extended and released by its owner alone', async () => {
      const prefix = fresh('locks')
      const [one, two] = [lockStore(redis(0), { prefix }), lockStore(redis(1), { prefix })]
      // Names that are on different nodes, and ones with the signs of a hash tag in them.
      for (const name of ['a', 'b', 'c', 'order:1', '{a}b', 'a}b', '}', '{}', '{', '']) {
        const first = await one.acquire(name, 'ada', 5000)
        expect(first, name).toBeTypeOf('number')
        expect(await two.acquire(name, 'bob', 5000)).toBeUndefined()
        expect(await two.extend(name, 'bob', 5000)).toBe(false)
        expect(await two.release(name, 'bob')).toBe(false)
        expect(await one.extend(name, 'ada', 5000)).toBe(true)
        expect(await one.release(name, 'ada')).toBe(true)
        expect(await two.acquire(name, 'bob', 5000)).toBeGreaterThan(first!)
      }
    })
  })

  test('an idempotency key is claimed once and answers with what was kept', async () => {
    const prefix = fresh('idempotency')
    const [one, two] = [idempotencyStore(redis(0), { prefix }), idempotencyStore(redis(1), { prefix })]
    for (const key of ['a', 'b', 'c', '{a}b']) {
      expect(await one.claim(key, 'ada', 'r', 5000)).toBeUndefined()
      expect(await two.claim(key, 'bob', 'r', 5000)).toEqual({ request: 'r', response: undefined })
      expect(await one.keep(key, 'ada', { request: 'r', response: 'done' }, 5000)).toBe(true)
      expect(await two.claim(key, 'bob', 'r', 5000)).toEqual({ request: 'r', response: 'done' })
    }
  })

  test('two instances count one rate limit', async () => {
    const prefix = fresh('rate')
    const stores = [rateLimitStore(redis(0), { prefix }), rateLimitStore(redis(1), { prefix })]
    for (const key of ['a', 'b', 'c']) {
      const hits = await Promise.all(Array.from({ length: 20 }, (_, i) => stores[i % 2]!.hit(key, 5000, 100)))
      expect(hits.map((hit) => hit.count).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 20 }, (_, i) => i + 1),
      )
    }
  })

  test('one instance gets the lock of a tick', async () => {
    const prefix = fresh('tick')
    const both = [redisLock(redis(0), { prefix }), redisLock(redis(1), { prefix })]
    for (const tick of ['a', 'b', 'c']) {
      const got = await Promise.all(both.map((lock) => lock.acquire(tick, 5000)))
      expect(got.sort()).toEqual([false, true])
    }
  })

  test('a broadcast reaches the instances, whichever nodes they are connected to', async () => {
    const channel = fresh('channel')
    const got: string[] = []
    const errors: unknown[] = []
    const transports = Array.from({ length: 6 }, (_, i) => redisTransport(redis(i % 2), { channel }))
    const stops = await Promise.all(
      transports.map((transport, i) =>
        transport.subscribe(
          (message) => void got.push(`${i}:${message}`),
          (error) => errors.push(error),
        ),
      ),
    )
    await transports[0]!.publish('x')
    await transports[1]!.publish('y')
    await expect.poll(() => got.length, { timeout: 5000 }).toBe(12)
    await Promise.all(stops.map((stop) => (stop as () => Promise<void>)()))
    expect(errors).toEqual([])
  })

  describe('bullmq()', () => {
    const used: QueueAdapter[] = []
    afterAll(() => Promise.all(used.map((adapter) => adapter.close?.())))

    test('adds, delays and retries jobs of several queues', async () => {
      const adapter = bullmq({ connection: redis(), prefix: `${unique}-bull` })
      used.push(adapter)
      for (const queue of ['mail', 'reports', 'images']) {
        const seen: string[] = []
        await adapter.add(queue, 'now', { attempts: 2, backoff: 10 })
        await adapter.add(queue, 'later', { attempts: 1, backoff: 10, delay: 300, id: 'one' })
        await adapter.add(queue, 'later', { attempts: 1, backoff: 10, delay: 300, id: 'one' })
        const stop = await adapter.consume(queue, { concurrency: 2 }, async (job) => {
          seen.push(`${job.payload} ${job.attempt}`)
          if (job.payload === 'now' && job.attempt === 1) throw new Error('again')
        })
        // A worker that missed the sign of a delayed job looks again after ten seconds.
        await expect.poll(() => [...seen].sort(), { timeout: 25_000 }).toEqual(['later 1', 'now 1', 'now 2'])
        await stop()
      }
    }, 90_000)

    test('counts the jobs of a queue, also where nothing was added', async () => {
      const options = { connection: redis(), prefix: `${unique}-count` }
      const [producer, worker] = [bullmq(options), bullmq(options)]
      used.push(producer, worker)
      await producer.add('mail', 'now', { attempts: 1, backoff: 10 })
      await producer.add('mail', 'later', { attempts: 1, backoff: 10, delay: 60_000 })
      const counts = { waiting: 1, delayed: 1, active: 0, failed: 0 }
      expect(await producer.counts!('mail')).toEqual(counts)
      expect(await worker.counts!('mail')).toEqual(counts)
    })
  })

  storeContract('redisStore of the cache', () => cacheStore(redis(), { prefix: fresh('cache') }))
  // All on one node, with the steps of a single Redis.
  storeContract('redisStore of the cache with a hash tag', () =>
    cacheStore(redis(), { prefix: `{${unique}}:${fresh('cache')}` }),
  )

  test('the cache drops thousands of tags at once', async () => {
    const store = cacheStore(redis(), { prefix: fresh('tags') })
    await store.set('k', 'v', 60_000, ['t4999'])
    await store.deleteTags(Array.from({ length: 5000 }, (_, i) => `t${i}`))
    expect(await store.get('k')).toBeUndefined()
  })

  test('a lock and its counter are spread, and the counter does not stay for ever', async () => {
    const prefix = fresh('spread')
    const store = lockStore(redis(), { prefix })
    for (let i = 0; i < 30; i++) await store.acquire(`l${i}`, 'ada', 5000)
    const fences = (await keys(prefix)).filter((key) => key.startsWith('fence:'))
    expect(fences).toHaveLength(30)
    const slots = await Promise.all(fences.map((key) => redis().cluster('KEYSLOT', prefix + key)))
    expect(new Set(slots).size).toBeGreaterThan(20)
    const left = await redis().pttl(prefix + fences[0])
    expect(left).toBeGreaterThan(86_400_000)
    // A counter that is ahead of the clock, as after a failover, goes on from where it is.
    await redis().set(`${prefix}fence:{k:l0}`, '5000000000000000')
    await store.release('l0', 'ada')
    expect(await store.acquire('l0', 'bob', 5000)).toBe(5_000_000_000_000_001)
  })

  test('a prefix with half a hash tag is refused', () => {
    expect(() => lockStore(redis(), { prefix: '{shop:' })).toThrow('begins no hash tag')
    expect(() => cacheStore(redis(), { prefix: '{}:' })).toThrow('begins no hash tag')
  })

  describe('while the cluster changes', () => {
    /** The master that has `key` now, and another one. */
    async function mastersOf(key: string) {
      const slot = await redis().cluster('KEYSLOT', key)
      const nodes = redis().nodes('master')
      const has = await Promise.all(nodes.map((node) => node.exists(key).catch(() => 0)))
      const from = nodes[has.indexOf(1)]!
      return { slot, from, to: nodes.find((node) => node !== from)!, nodes }
    }

    /** Moves the slot of `key` to another node, as a reshard does. `half` runs when `key` has gone and the rest has not. */
    async function moveSlot(key: string, half: () => Promise<void>) {
      const { slot, from, to, nodes } = await mastersOf(key)
      const [fromId, toId] = [
        String(await from.call('CLUSTER', 'MYID')),
        String(await to.call('CLUSTER', 'MYID')),
      ]
      const migrate = (name: string) =>
        from.call('MIGRATE', '127.0.0.1', String(to.options.port), name, '0', '5000')
      await to.call('CLUSTER', 'SETSLOT', String(slot), 'IMPORTING', fromId)
      await from.call('CLUSTER', 'SETSLOT', String(slot), 'MIGRATING', toId)
      await migrate(key)
      try {
        await half()
      } finally {
        // Also after a failure: a slot that stays half moved would fail every run after this one.
        for (const name of (await from.call('CLUSTER', 'GETKEYSINSLOT', String(slot), '1000')) as string[]) {
          await migrate(name)
        }
        for (const node of [to, from, ...nodes.filter((node) => node !== to && node !== from)]) {
          await node.call('CLUSTER', 'SETSLOT', String(slot), 'NODE', toId)
        }
      }
    }

    test('a slot that moves to another node takes its lock, its count and its entries along', async () => {
      const prefix = fresh('move')
      const lock = lockStore(redis(), { prefix })
      const fence = (await lock.acquire('a', 'ada', 60_000))!
      await moveSlot(`${prefix}held:{k:a}`, async () => {
        expect(await lock.extend('a', 'ada', 60_000)).toBe(true)
        // The lock has gone to the other node and its counter has not: no step can use both now.
        await expect(lock.acquire('a', 'bob', 60_000)).rejects.toThrow()
      })
      expect(await lock.acquire('a', 'bob', 60_000)).toBeUndefined()
      expect(await lock.extend('a', 'ada', 60_000)).toBe(true)
      expect(await lock.release('a', 'ada')).toBe(true)
      expect(await lock.acquire('a', 'bob', 60_000)).toBeGreaterThan(fence)

      const rate = rateLimitStore(redis(), { prefix })
      await rate.hit('a', 60_000, 10)
      await moveSlot(`${prefix}a`, async () => {
        expect((await rate.hit('a', 60_000, 10)).count).toBe(2)
      })
      expect((await rate.hit('a', 60_000, 10)).count).toBe(3)

      const cache = cacheStore(redis(), { prefix })
      await cache.set('k', 'old', 60_000, ['t'])
      const fill = await cache.claim('k2', 60_000, ['t'])
      await moveSlot(`${prefix}t:t`, async () => {
        expect(await cache.get('k')).toBe('old')
        await cache.deleteTags(['t'])
        expect(await cache.get('k')).toBeUndefined()
        await cache.set('k', 'new', 60_000, ['t'])
        expect(await cache.get('k')).toBe('new')
      })
      await fill('old')
      expect(await cache.get('k2')).toBeUndefined()
      expect(await cache.get('k')).toBe('new')
      await moveSlot(`${prefix}e:{k:k}`, () => Promise.resolve(cache.deleteTags(['t'])))
      expect(await cache.get('k')).toBeUndefined()
    }, 60_000)

    test('a master that gives over to its replica keeps the lock, the count and a dropped tag', async () => {
      const prefix = fresh('failover')
      const [lock, rate, cache] = [
        lockStore(redis(), { prefix }),
        rateLimitStore(redis(), { prefix }),
        cacheStore(redis(), { prefix }),
      ]
      const channel = fresh('failover-channel')
      const got: string[] = []
      const transport = redisTransport(redis(), { channel })
      const stop = await transport.subscribe((message) => void got.push(message))
      await lock.acquire('a', 'ada', 60_000)
      await rate.hit('a', 60_000, 10)
      await cache.set('k', 'old', 60_000, ['t'])
      await cache.set('stays', 'v', 60_000, ['u'])
      await cache.deleteTags(['t'])

      // All masters, one after the other, as an update of the servers does.
      for (const replica of redis().nodes('slave')) {
        // Asked again: on a computer that is busy it gives up after five seconds.
        const change = async () => {
          const role = String(await replica.call('ROLE'))
          if (!role.startsWith('master')) await replica.call('CLUSTER', 'FAILOVER').catch(() => {})
          return role
        }
        await expect.poll(change, { timeout: 20_000, interval: 500 }).toMatch(/^master/)
      }
      expect(await lock.acquire('a', 'bob', 60_000)).toBeUndefined()
      expect(await lock.extend('a', 'ada', 60_000)).toBe(true)
      expect((await rate.hit('a', 60_000, 10)).count).toBe(2)
      expect([await cache.get('k'), await cache.get('stays')]).toEqual([undefined, 'v'])
      // A subscriber stays connected to its node, or finds another by itself.
      await expect
        .poll(
          async () => {
            await transport.publish('after')
            await sleep(100)
            return got.includes('after')
          },
          { timeout: 15_000 },
        )
        .toBe(true)
      await (stop as () => Promise<void>)()
    }, 90_000)
  })
})
