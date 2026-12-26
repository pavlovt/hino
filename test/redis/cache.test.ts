import { Redis } from 'ioredis'
import { afterAll, describe, expect, test } from 'vitest'
import { Cache, type CacheStore, cache, redisStore } from '../../src/cache/index.js'
import { events, redisTransport } from '../../src/events/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { held, sleep, storeContract } from '../cache/contract.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

describe.skipIf(!url)('cache over Redis', () => {
  // Made lazily: without REDIS_URL nothing connects.
  let client: Redis | undefined
  const redis = () => (client ??= new Redis(url!, { maxRetriesPerRequest: null }))
  const unique = `hino-test-${Date.now()}`
  let made = 0
  const fresh = () => `${unique}:cache-${++made}:`

  afterAll(async () => {
    const left = await client?.keys(`${unique}:*`)
    if (left?.length) await client!.del(...left)
    await client?.quit()
  })

  storeContract('redisStore', () => redisStore(redis(), { prefix: fresh() }))
  // The scripts for a cluster, whose steps are apart, on one server.
  storeContract('redisStore for a cluster', () => redisStore(redis(), { prefix: fresh(), cluster: true }))

  describe('with the steps for a cluster', () => {
    /** A store that calls `between` before the script that has `part` in it. */
    const storeWith = (prefix: string, part: string, between: () => Promise<void>) => {
      const client = {
        eval: async (script: string, count: number, ...args: (string | number)[]) => {
          if (script.includes(part)) await between()
          return redis().eval(script, count, ...args)
        },
      }
      return redisStore(client, { prefix, cluster: true })
    }
    const tags = ['t', 'u']

    test('a change before any step of a fill keeps the old value out', async () => {
      const changes: Array<[string, (store: CacheStore) => unknown, string | undefined]> = [
        ['a dropped tag', (store) => store.deleteTags(['t']), undefined],
        ['a delete', (store) => store.delete('k'), undefined],
        ['a set', (store) => store.set('k', 'written', 60_000, tags), 'written'],
      ]
      for (const [name, change, expected] of changes) {
        // Before the first script, then before the second, until a fill has no more of them.
        for (let at = 1, reached = true; reached; at++) {
          const prefix = fresh()
          const other = redisStore(redis(), { prefix, cluster: true })
          let step = Number.NEGATIVE_INFINITY
          reached = false
          const store = storeWith(prefix, '', async () => {
            if (++step !== at) return
            reached = true
            await change(other)
          })
          const fill = await store.claim('k', 60_000, tags)
          step = 0
          await fill('old')
          expect(await other.get('k'), `${name} before step ${at}`).toBe(reached ? expected : 'old')
          if (!reached) expect(at).toBeGreaterThan(3)
          // The key is good again.
          await other.delete('k')
          await (await other.claim('k', 60_000, tags))('new')
          expect(await other.get('k')).toBe('new')
        }
      }
    })

    test('a tag that is dropped between the two steps of a set takes the value with it', async () => {
      const prefix = fresh()
      const other = redisStore(redis(), { prefix, cluster: true })
      const store = storeWith(prefix, "'HSET'", async () => other.deleteTags(['t']))
      await store.set('k', 'old', 60_000, tags)
      expect(await other.get('k')).toBeUndefined()
    })

    test('a load that ends late does not replace what was loaded after the drop', async () => {
      const prefix = fresh()
      const other = redisStore(redis(), { prefix, cluster: true })
      const store = storeWith(prefix, "'HSET'", async () => {
        await other.deleteTags(['t'])
        await (await other.claim('k', 60_000, tags))('new')
      })
      await (await store.claim('k', 60_000, tags))('old')
      expect(await other.get('k')).toBe('new')
    })

    test('a tag that is dropped while an entry is read makes it a miss', async () => {
      const prefix = fresh()
      const other = redisStore(redis(), { prefix, cluster: true })
      await other.set('k', 'old', 60_000, tags)
      const store = storeWith(prefix, "return redis.call('GET', KEYS[1])", () =>
        Promise.resolve(other.deleteTags(['u'])),
      )
      expect(await store.get('k')).toBeUndefined()
    })
  })

  async function cacheWith(prefix: string) {
    const app = await createTestApp({ plugins: [cache({ store: redisStore(redis(), { prefix }) })] })
    return app.get(Cache)
  }

  /** The keys under a prefix, without it, and whether each has an end. */
  async function keys(prefix: string) {
    const found = (await redis().keys(`${prefix}*`)).sort()
    for (const key of found) expect(await redis().pttl(key), key).toBeGreaterThan(0)
    return found.map((key) => key.slice(prefix.length))
  }

  test('every key has an end, and a claim goes when its load is over', async () => {
    const prefix = fresh()
    const values = await cacheWith(prefix)
    const slow = held<number>()
    const loading = values.getOrSet('a', slow.load, { ttl: 60_000, tags: ['t'] })
    await slow.running
    expect(await keys(prefix)).toEqual(['c:a', 't:t'])
    slow.finish(1)
    await loading
    expect(await keys(prefix)).toEqual(['e:a', 't:t'])

    await expect(values.getOrSet('b', () => Promise.reject(new Error('no')), { ttl: 1000 })).rejects.toThrow()
    await values.getOrSet('c', () => undefined, { ttl: 1000 })
    expect(await keys(prefix)).toEqual(['e:a', 't:t'])

    await values.delete('a')
    await values.deleteTags('t')
    expect(await keys(prefix)).toEqual([])
  })

  test('a load that fails or finds nothing does not keep out what another instance loads', async () => {
    const prefix = fresh()
    const [a, b] = [await cacheWith(prefix), await cacheWith(prefix)]
    for (const [i, end] of [
      (slow: ReturnType<typeof held<number>>) => slow.fail(new Error('no')),
      (slow: ReturnType<typeof held<number>>) => slow.finish(undefined as never),
    ].entries()) {
      const [failing, good] = [held<number>(), held<number>()]
      const one = a.getOrSet(`k${i}`, failing.load, { ttl: 60_000 }).catch(() => undefined)
      await failing.running
      const two = b.getOrSet(`k${i}`, good.load, { ttl: 60_000 })
      await good.running
      end(failing)
      await one
      good.finish(1)
      expect(await two).toBe(1)
      expect(await a.get(`k${i}`)).toBe(1)
    }
    expect(await keys(prefix)).toEqual(['e:k0', 'e:k1'])
  })

  test('a load that fails after a delete leaves the claim of the load that followed', async () => {
    const prefix = fresh()
    const [a, b] = [await cacheWith(prefix), await cacheWith(prefix)]
    const [old, next] = [held<number>(), held<number>()]
    const one = a.getOrSet('k', old.load, { ttl: 60_000 }).catch(() => undefined)
    await old.running
    await b.delete('k')
    const two = b.getOrSet('k', next.load, { ttl: 60_000 })
    await next.running
    old.fail(new Error('no'))
    await one
    next.finish(2)
    await two
    expect(await a.get('k')).toBe(2)
  })

  test('a delete still keeps out what two instances were loading', async () => {
    const prefix = fresh()
    const [a, b, c] = [await cacheWith(prefix), await cacheWith(prefix), await cacheWith(prefix)]
    const [one, two] = [held<string>(), held<string>()]
    const loading = [a.getOrSet('k', one.load, { ttl: 60_000 }), b.getOrSet('k', two.load, { ttl: 60_000 })]
    await Promise.all([one.running, two.running])
    await c.delete('k')
    one.finish('old')
    two.finish('old')
    await Promise.all(loading)
    expect(await c.get('k')).toBeUndefined()
  })

  test('twenty thousand tags are dropped at once', async () => {
    const values = await cacheWith(fresh())
    await values.set('k', 1, { ttl: 60_000, tags: ['t19999'] })
    await values.deleteTags(...Array.from({ length: 20_000 }, (_, i) => `t${i}`))
    expect(await values.get('k')).toBeUndefined()
  })

  test('a tag keeps the longest lifetime, and nothing of a short entry stays', async () => {
    const prefix = fresh()
    const values = await cacheWith(prefix)
    await values.set('a', 1, { ttl: 60_000, tags: ['t'] })
    await values.set('b', 2, { ttl: 200, tags: ['t', 'u'] })
    expect(await redis().pttl(`${prefix}t:t`)).toBeGreaterThan(50_000)
    expect(await redis().pttl(`${prefix}t:u`)).toBeLessThanOrEqual(200)
    await sleep(300)
    expect(await keys(prefix)).toEqual(['e:a', 't:t'])
  })

  test('a tag that Redis has removed costs a miss, never an old value', async () => {
    const prefix = fresh()
    const values = await cacheWith(prefix)
    await values.set('a', 1, { ttl: 60_000, tags: ['t'] })
    await redis().del(`${prefix}t:t`)
    await values.set('b', 2, { ttl: 60_000, tags: ['t'] })
    expect([await values.get('a'), await values.get('b')]).toEqual([undefined, 2])
  })

  test('two prefixes are two caches', async () => {
    const a = await cacheWith(fresh())
    const b = await cacheWith(fresh())
    await a.set('k', 1, { ttl: 60_000, tags: ['t'] })
    await b.set('k', 2, { ttl: 60_000, tags: ['t'] })
    await a.deleteTags('t')
    expect([await a.get('k'), await b.get('k')]).toEqual([undefined, 2])
  })

  test('a client with a keyPrefix has entries, claims and tags under it, and finds them', async () => {
    const prefixed = new Redis(url!, { keyPrefix: `${unique}:kp:`, maxRetriesPerRequest: null })
    try {
      const app = await createTestApp({ plugins: [cache({ store: redisStore(prefixed) })] })
      const values = app.get(Cache)
      const under = `${unique}:kp:hino:cache:`
      await values.set('set', 1, { ttl: 60_000, tags: ['t'] })
      expect(await values.get('set')).toBe(1)
      // A claim with a tag, and the fill that compares its tokens.
      await values.getOrSet('loaded', () => 2, { ttl: 60_000, tags: ['t'] })
      expect(await values.get('loaded')).toBe(2)
      expect(await keys(under)).toEqual(['e:loaded', 'e:set', 't:t'])
      await values.delete('set')
      expect(await values.get('set')).toBeUndefined()
      await values.deleteTags('t')
      expect(await values.get('loaded')).toBeUndefined()
      expect(await keys(under)).toEqual(['e:loaded'])
    } finally {
      await prefixed.quit()
    }
  })

  test('a load of more than ten minutes is not stored', async () => {
    const prefix = fresh()
    const values = await cacheWith(prefix)
    const slow = held<number>()
    const loading = values.getOrSet('a', slow.load, { ttl: 3_600_000 })
    await slow.running
    // The claim holds ten minutes, whatever the lifetime of the entry is.
    const holds = await redis().pttl(`${prefix}c:a`)
    expect(holds).toBeGreaterThan(590_000)
    expect(holds).toBeLessThanOrEqual(600_000)
    // As if they had passed.
    await redis().pexpire(`${prefix}c:a`, 1)
    await sleep(20)
    slow.finish(1)
    expect(await loading).toBe(1)
    expect(await values.get('a')).toBeUndefined()
  })

  test('with a transport too, what one instance writes stays, and the others stop waiting', async () => {
    const prefix = fresh()
    const one = () =>
      createTestApp({
        plugins: [
          events({ transport: redisTransport(redis(), { channel: `${unique}:cache-events` }) }),
          cache({ store: redisStore(redis(), { prefix }) }),
        ],
      })
    const [first, second] = await Promise.all([one(), one()])
    const a = first.get(Cache)
    const b = second.get(Cache)

    const old = held<string>()
    const waiting = b.getOrSet('k', old.load, { ttl: 60_000 })
    await old.running
    await a.set('k', 'written', { ttl: 60_000 })
    await sleep(100)
    expect(await b.getOrSet('k', () => 'loaded', { ttl: 60_000 })).toBe('written')
    old.finish('old')
    expect(await waiting).toBe('old')
    expect(await a.get('k')).toBe('written')
    await Promise.all([first.close(), second.close()])
  })
})
