import { Redis } from 'ioredis'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { keepBackground } from '../../src/background.js'
import { Cache, type CacheStore, cache, memoryStore, redisStore } from '../../src/cache/index.js'
import { events, memoryTransport } from '../../src/events/index.js'
import { createApp, Injectable, inject, type LogFields, Logger, type Plugin } from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { held, storeContract } from './contract.js'

afterEach(() => {
  vi.useRealTimers()
})

storeContract('memoryStore', memoryStore)

const long = { ttl: 60_000 }

async function cacheOf(plugins: Plugin[] = [cache()]) {
  const app = await createTestApp({ plugins })
  return app.get(Cache)
}

describe('getOrSet', () => {
  test('callers of one key at the same time share one load, and each gets a copy', async () => {
    const values = await cacheOf()
    const slow = held<{ list: number[] }>()
    const calls = Array.from({ length: 20 }, () => values.getOrSet('k', slow.load, long))
    const other = values.getOrSet('other', () => 'other', long)
    await slow.running
    slow.finish({ list: [1] })
    const results = await Promise.all(calls)
    expect(slow.load).toHaveBeenCalledTimes(1)
    expect(await other).toBe('other')
    results[0]!.list.push(2)
    expect(results[1]).toEqual({ list: [1] })
    expect(await values.get('k')).toEqual({ list: [1] })
  })

  test('when the load throws, all who wait get the error and the next call tries again', async () => {
    const values = await cacheOf()
    const slow = held<string>()
    const calls = [1, 2, 3].map(() => values.getOrSet('k', slow.load, long))
    const settled = Promise.allSettled(calls)
    await slow.running
    const error = new Error('no database')
    slow.fail(error)
    expect(await settled).toEqual(calls.map(() => ({ status: 'rejected', reason: error })))
    expect(slow.load).toHaveBeenCalledTimes(1)
    expect(await values.get('k')).toBeUndefined()
    expect(await values.getOrSet('k', () => 'second try', long)).toBe('second try')
  })

  test('a load that throws at once rejects like one that rejects', async () => {
    const values = await cacheOf()
    await expect(
      values.getOrSet(
        'k',
        () => {
          throw new Error('at once')
        },
        long,
      ),
    ).rejects.toThrow('at once')
    expect(await values.getOrSet('k', () => 1, long)).toBe(1)
  })
})

describe('values', () => {
  test('a stored object is a copy, and so is what a read returns', async () => {
    const values = await cacheOf()
    const user = { name: 'ada' }
    await values.set('u', user, long)
    user.name = 'changed'
    const read = await values.get<{ name: string }>('u')
    expect(read).toEqual({ name: 'ada' })
    read!.name = 'changed'
    expect(await values.get('u')).toEqual({ name: 'ada' })
  })

  test('the load and a later read return the same: a Date is a string from the first call on', async () => {
    const values = await cacheOf()
    const load = () => ({ at: new Date(0), skipped: undefined })
    const loaded = await values.getOrSet('k', load, long)
    expect(loaded).toStrictEqual({ at: '1970-01-01T00:00:00.000Z' })
    expect(await values.get('k')).toStrictEqual(loaded)
  })

  test('what JSON cannot hold is refused, and nothing is stored', async () => {
    const values = await cacheOf()
    await expect(values.set('f', () => 1, long)).rejects.toThrow('which JSON cannot hold')
    await expect(values.getOrSet('b', () => 1n, long)).rejects.toThrow(TypeError)
    expect([await values.get('f'), await values.get('b')]).toEqual([undefined, undefined])
  })

  test('a lifetime is a whole number of milliseconds', async () => {
    const values = await cacheOf()
    for (const ttl of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(values.set('k', 1, { ttl })).rejects.toThrow('the `ttl` of "k" is')
      await expect(values.getOrSet('k', () => 1, { ttl })).rejects.toThrow('the `ttl` of "k" is')
    }
  })
})

describe('memoryStore', () => {
  test('when it is full, the entry that was not used for the longest goes', async () => {
    const values = await cacheOf([cache({ store: memoryStore({ max: 2 }) })])
    await values.set('a', 1, long)
    await values.set('b', 2, long)
    await values.get('a')
    await values.set('c', 3, long)
    expect([await values.get('a'), await values.get('b'), await values.get('c')]).toEqual([1, undefined, 3])
    // A key that is written again takes no other's place.
    await values.set('a', 4, long)
    expect([await values.get('a'), await values.get('c')]).toEqual([4, 3])
  })

  test('entries whose lifetime has ended do not take the place of those that live', async () => {
    vi.useFakeTimers()
    const values = await cacheOf([cache({ store: memoryStore({ max: 3 }) })])
    await values.set('kept', 1, long)
    await values.set('b', 2, { ttl: 1000 })
    await values.set('c', 3, { ttl: 1000 })
    vi.advanceTimersByTime(20_000)
    await values.set('d', 4, long)
    await values.set('e', 5, long)
    expect(await values.get('kept')).toBe(1)
  })

  test('a claim that nothing is stored for is let go after ten minutes', () => {
    vi.useFakeTimers()
    const store = memoryStore()
    const claim = (key: string) => store.claim(key, 60_000, []) as (value: string) => void
    const lost = claim('lost')
    vi.advanceTimersByTime(300_000)
    const slow = claim('slow')
    vi.advanceTimersByTime(300_000)
    claim('new')
    lost('1')
    expect(store.get('lost')).toBeUndefined()
    slow('2')
    expect(store.get('slow')).toBe('2')
  })

  test('`max` is a number of entries', () => {
    for (const max of [0, 1.5, Number.NaN]) {
      expect(() => memoryStore({ max })).toThrow('`max` is')
    }
  })

  test('each app that gets the plugin has a store of its own', async () => {
    const plugin = cache()
    const a = await cacheOf([plugin])
    const b = await cacheOf([plugin])
    await a.set('k', 1, long)
    expect(await b.get('k')).toBeUndefined()
  })

  test('a service injects the cache', async () => {
    @Injectable()
    class Products {
      readonly cache = inject(Cache)
      find = (id: number) => this.cache.getOrSet(`product:${id}`, () => ({ id }), long)
    }
    const app = await createTestApp({ plugins: [cache()], providers: [Products] })
    expect(await app.get(Products).find(7)).toEqual({ id: 7 })
  })
})

class Lines extends Logger {
  readonly errors: Array<{ message: string; fields: LogFields | undefined }> = []
  debug() {}
  info() {}
  warn() {}
  error(message: string, fields?: LogFields) {
    this.errors.push({ message, fields })
  }
}

const down = () => Promise.reject(new Error('down'))
const hangs = () => new Promise<never>(() => {})

function storeThat(fails: () => Promise<never>): CacheStore {
  return {
    get: vi.fn(fails),
    set: vi.fn(fails),
    delete: vi.fn(fails),
    deleteTags: vi.fn(fails),
    claim: vi.fn(fails),
  }
}

async function failing(store: CacheStore) {
  const logger = new Lines()
  const app = await createApp({ logger, plugins: [cache({ store })] })
  return { values: app.get(Cache), errors: logger.errors }
}

describe('a store that fails', () => {
  test('getOrSet loads and answers, get has nothing, and it is logged once a minute', async () => {
    vi.useFakeTimers()
    const { values, errors } = await failing(storeThat(down))
    expect(await values.getOrSet('k', () => 'loaded', long)).toBe('loaded')
    expect(await values.get('k')).toBeUndefined()
    expect(errors).toEqual([
      { message: 'The cache store failed: values are loaded without it', fields: expect.anything() },
    ])
    vi.advanceTimersByTime(60_000)
    await values.get('k')
    expect(errors).toHaveLength(2)
    // The three of the first minute that were not logged, and this one.
    expect(errors[1]!.fields).toMatchObject({ failures: 3 })
  })

  test('set, delete and deleteTags reject, since the old value may still be there', async () => {
    const { values } = await failing(storeThat(down))
    await expect(values.set('k', 1, long)).rejects.toThrow('down')
    await expect(values.delete('k')).rejects.toThrow('down')
    await expect(values.deleteTags('t')).rejects.toThrow('down')
  })

  test('the callers who wait for one load share it also without the store', async () => {
    const { values } = await failing(storeThat(down))
    const load = vi.fn(async () => 1)
    await Promise.all([1, 2, 3].map(() => values.getOrSet('k', load, long)))
    expect(load).toHaveBeenCalledTimes(1)
  })

  test('a store that does not answer holds a caller for a second, and is then left for two', async () => {
    vi.useFakeTimers()
    const store = storeThat(hangs)
    const { values } = await failing(store)
    const first = values.getOrSet('k', () => 'loaded', long)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBe('loaded')
    // The claim is not asked after a get that did not answer.
    expect(store.claim).not.toHaveBeenCalled()

    expect(await values.getOrSet('k', () => 'again', long)).toBe('again')
    expect(store.get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    const later = values.get('k')
    await vi.advanceTimersByTimeAsync(1000)
    expect(await later).toBeUndefined()
    expect(store.get).toHaveBeenCalledTimes(2)

    // A change is tried also while the store is left alone, and says that it did not happen.
    const change = expect(values.delete('k')).rejects.toThrow('did not answer in 1000 ms')
    await vi.advanceTimersByTimeAsync(1000)
    await change
    expect(store.delete).toHaveBeenCalledTimes(1)
  })

  test('a clock that is set back does not make the rest longer', async () => {
    vi.useFakeTimers()
    const store = storeThat(hangs)
    const { values } = await failing(store)
    const first = values.get('k')
    await vi.advanceTimersByTimeAsync(1000)
    await first
    vi.setSystemTime(Date.now() - 3_600_000)
    await vi.advanceTimersByTimeAsync(2000)
    vi.mocked(store.get).mockImplementation(async () => '1')
    expect(await values.get('k')).toBe(1)
  })

  test('a store that fails at once holds nobody, and is asked each time', async () => {
    const store = storeThat(down)
    const { values } = await failing(store)
    for (let i = 0; i < 5; i++) expect(await values.get('k')).toBeUndefined()
    expect(store.get).toHaveBeenCalledTimes(5)
    vi.mocked(store.get).mockImplementation(async () => '1')
    expect(await values.get('k')).toBe(1)
  })

  test('after its rest one caller at a time tries it, and the others do not wait', async () => {
    vi.useFakeTimers()
    const store = storeThat(hangs)
    const { values } = await failing(store)
    const first = values.get('k')
    await vi.advanceTimersByTimeAsync(1000)
    await first
    await vi.advanceTimersByTimeAsync(2000)
    const probe = values.get('k')
    // No timer runs here: a caller that waited for the store would hang.
    for (let i = 0; i < 5; i++) expect(await values.getOrSet(`k${i}`, () => i, long)).toBe(i)
    expect(store.get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    await probe
    vi.mocked(store.get).mockImplementation(async () => '1')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await Promise.all([values.get('a')])).toEqual([1])
    expect(await Promise.all([values.get('a'), values.get('b')])).toEqual([1, 1])
  })

  test('of the loads whose request was ended in the middle no more than 1000 are remembered', async () => {
    for (const isWorker of [true, false]) {
      let now: object | undefined
      keepBackground(
        () => {},
        () => now,
      )
      const fill = vi.fn(async () => {})
      const { values } = await failing({ ...memoryStore(), delete: down, claim: async () => fill })
      const first = held<string>()
      if (isWorker) now = {}
      const loaded = values.getOrSet('first', first.load, long)
      await first.running
      for (let i = 0; i < 1000; i++) {
        if (isWorker) now = {}
        void values.getOrSet(`${i}`, () => new Promise(() => {}), long)
      }
      await expect(values.delete('first')).rejects.toThrow('down')
      first.finish('old')
      expect(await loaded).toBe('old')
      // What was forgotten is not marked, and its claim is left to refuse it. On Node nothing is forgotten.
      expect(fill).toHaveBeenCalledTimes(isWorker ? 1 : 0)
      keepBackground(() => {})
    }
  })

  test('a try that never comes to its end does not keep the store away for good', async () => {
    vi.useFakeTimers()
    const store = storeThat(hangs)
    const { values } = await failing(store)
    const first = values.get('k')
    await vi.advanceTimersByTimeAsync(1000)
    await first
    await vi.advanceTimersByTimeAsync(2000)
    // As when Cloudflare ends the request: its time limit goes with it.
    vi.spyOn(globalThis, 'setTimeout').mockReturnValueOnce(0 as never)
    void values.get('k')
    vi.mocked(store.get).mockImplementation(async () => '1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(await values.get('a')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(await values.get('a')).toBe(1)
    expect(await Promise.all([values.get('a'), values.get('b')])).toEqual([1, 1])
  })

  test('when a delete itself fails, the value that was loading is still not stored', async () => {
    for (const change of [(values: Cache) => values.delete('k'), (values: Cache) => values.deleteTags('t')]) {
      const { values } = await failing({ ...memoryStore(), delete: down, deleteTags: down })
      const old = held<string>()
      const first = values.getOrSet('k', old.load, { ttl: 60_000, tags: ['t'] })
      await old.running
      await expect(change(values)).rejects.toThrow('down')
      old.finish('old')
      expect(await first).toBe('old')
      expect(await values.get('k')).toBeUndefined()
    }
  })

  test('a change while the store is still being read leaves no claim behind', async () => {
    const memory = memoryStore()
    let answer!: () => void
    const reading = new Promise<undefined>((resolve) => {
      answer = () => resolve(undefined)
    })
    const claim = vi.fn(memory.claim)
    const { values } = await failing({ ...memory, get: () => reading, claim })
    const loading = values.getOrSet('k', () => 'loaded', long)
    await values.delete('k')
    answer()
    expect(await loading).toBe('loaded')
    expect(claim).not.toHaveBeenCalled()
  })

  test('a value that cannot be stored is still returned', async () => {
    const { values, errors } = await failing({ ...memoryStore(), claim: () => down })
    expect(await values.getOrSet('k', () => 'loaded', long)).toBe('loaded')
    expect(errors).toHaveLength(1)
  })

  test('a Redis that is not there', async () => {
    // Nothing listens on port 1. The commands wait in the client, which tries again and again.
    const redis = new Redis({ port: 1, maxRetriesPerRequest: null, retryStrategy: () => 100 })
    redis.on('error', () => {})
    try {
      const { values, errors } = await failing(redisStore(redis))
      expect(await values.getOrSet('k', () => 'loaded', long)).toBe('loaded')
      await expect(values.delete('k')).rejects.toThrow('did not answer')
      expect(errors).toHaveLength(1)
    } finally {
      redis.disconnect()
    }
  })
})

describe('redisStore, without a Redis', () => {
  // What Redis does with the scripts is in test/redis/cache.test.ts.
  test('each command names its keys under the prefix, and reads what comes back', async () => {
    const calls: Array<(string | number)[]> = []
    const replies: unknown[] = []
    const store = redisStore(
      {
        eval: async (_script, keys, ...args) => {
          calls.push(args.slice(0, keys))
          return replies.shift() ?? null
        },
      },
      { prefix: 'p:' },
    )

    expect(await store.get('k')).toBeUndefined()
    replies.push('1')
    expect(await store.get('k')).toBe('1')
    await store.set('k', '1', 1000, ['t'])
    await store.delete('k')
    await store.deleteTags(['t', 'u'])
    await store.deleteTags([])
    for (const value of ['2', undefined]) {
      replies.push(['token', 'token'])
      const fill = await store.claim('k', 1000, ['t'])
      await fill(value)
    }
    expect(calls).toEqual([
      // The tag prefix is a key too, so that a client with a `keyPrefix` prefixes it.
      ['p:e:k', 'p:t:'],
      ['p:e:k', 'p:t:'],
      ['p:e:k', 'p:c:k', 'p:t:t'],
      ['p:e:k', 'p:c:k'],
      ['p:t:t', 'p:t:u'],
      ['p:c:k', 'p:t:t'],
      ['p:e:k', 'p:c:k', 'p:t:t'],
      ['p:c:k', 'p:t:t'],
      ['p:c:k'],
    ])
  })
})

describe('instances with memory stores', () => {
  async function two(first: (transport: Plugin) => Plugin[] = (bus) => [bus, cache()]) {
    const transport = memoryTransport()
    const one = () => cacheOf(first(events({ transport })))
    const [a, b] = await Promise.all([one(), one()])
    return { a, b }
  }

  test('a delete, a set and a dropped tag reach the other, in either order of the plugins', async () => {
    for (const plugins of [(bus: Plugin) => [bus, cache()], (bus: Plugin) => [cache(), bus]]) {
      const { a, b } = await two(plugins)
      for (const values of [a, b]) {
        await values.getOrSet('deleted', () => 'old', long)
        await values.getOrSet('tagged', () => 'old', { ttl: 60_000, tags: ['t'] })
        await values.getOrSet('written', () => 'old', long)
      }
      await a.delete('deleted')
      await a.deleteTags('t')
      await a.set('written', 'new', long)
      expect([await b.get('deleted'), await b.get('tagged'), await b.get('written')]).toEqual([
        undefined,
        undefined,
        undefined,
      ])
      // The one that wrote keeps what it wrote.
      expect(await a.get('written')).toBe('new')
    }
  })

  test('a load in the other instance does not store what the change made old', async () => {
    const changes = [(values: Cache) => values.delete('k'), (values: Cache) => values.deleteTags('t')]
    for (const change of changes) {
      const { a, b } = await two()
      const old = held<string>()
      const first = b.getOrSet('k', old.load, { ttl: 60_000, tags: ['t'] })
      await old.running
      await change(a)
      // Nor do the callers that come after the change wait for it.
      expect(await b.getOrSet('k', () => 'new', { ttl: 60_000, tags: ['t'] })).toBe('new')
      old.finish('old')
      expect(await first).toBe('old')
      expect(await b.get('k')).toBe('new')
    }
  })

  test('instances on a shared store leave it alone on what they hear', async () => {
    const store: CacheStore = { ...memoryStore(), shared: true }
    const transport = memoryTransport()
    const one = () => cacheOf([events({ transport }), cache({ store })])
    const [a, b] = await Promise.all([one(), one()])
    await a.set('k', 'written', long)
    expect(await b.get('k')).toBe('written')

    // What they hear still ends their wait for a load that the change has made old.
    await a.delete('k')
    const old = held<string>()
    const first = b.getOrSet('k', old.load, long)
    await old.running
    await a.delete('k')
    expect(await b.getOrSet('k', () => 'new', long)).toBe('new')
    old.finish('old')
    expect(await first).toBe('old')
    expect(await a.get('k')).toBe('new')
  })

  test('a transport that does not answer rejects the change, and the store is not left alone', async () => {
    vi.useFakeTimers()
    const transport = { publish: hangs, subscribe: () => () => {} }
    const values = await cacheOf([events({ transport }), cache()])
    const load = vi.fn(() => 'loaded')
    await values.getOrSet('hot', load, long)
    const change = expect(values.delete('other')).rejects.toThrow('The events transport did not')
    await vi.advanceTimersByTimeAsync(1000)
    await change
    expect(await values.getOrSet('hot', load, long)).toBe('loaded')
    expect(load).toHaveBeenCalledTimes(1)
  })

  test('an app whose `Cache` is replaced by a fake starts, with events too', async () => {
    const fake = { get: async () => 'faked' }
    const app = await createTestApp({
      plugins: [events(), cache()],
      overrides: [{ provide: Cache, useValue: fake }],
    })
    expect(app.get(Cache)).toBe(fake)
  })

  test('a change that cannot be broadcast rejects', async () => {
    const transport = { publish: down, subscribe: () => () => {} }
    const values = await cacheOf([events({ transport }), cache()])
    await values.getOrSet('k', () => 1, long)
    await expect(values.delete('k')).rejects.toThrow('down')
    expect(await values.get('k')).toBeUndefined()
  })
})
