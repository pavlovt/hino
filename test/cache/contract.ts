// What `Cache` promises over any store. Run for `memoryStore` here and for `redisStore` in
// test/redis/cache.test.ts. Two apps on one store stand for two instances that share it.
import { describe, expect, test, vi } from 'vitest'
import { Cache, type CacheStore, cache } from '../../src/cache/index.js'
import { createTestApp } from '../../src/testing/index.js'

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A load that runs until the test ends it. */
export function held<T>() {
  let started!: () => void
  let finish!: (value: T) => void
  let fail!: (error: unknown) => void
  const running = new Promise<void>((resolve) => {
    started = resolve
  })
  const result = new Promise<T>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  const load = vi.fn(() => {
    started()
    return result
  })
  return { load, running, finish, fail }
}

const long = { ttl: 60_000 }
const tagged = (...tags: string[]) => ({ ttl: 60_000, tags })

export function storeContract(name: string, makeStore: () => CacheStore): void {
  /** Two instances of an app that share one store. */
  async function instances() {
    const store = makeStore()
    const app = () => createTestApp({ plugins: [cache({ store })] })
    const [a, b] = await Promise.all([app(), app()])
    return { a: a.get(Cache), b: b.get(Cache) }
  }

  describe(`${name}: entries`, () => {
    test('a value is stored, read by the other instance and deleted', async () => {
      const { a, b } = await instances()
      expect(await a.get('user:1')).toBeUndefined()
      await a.set('user:1', { name: 'ada', roles: ['admin'] }, long)
      expect(await b.get('user:1')).toEqual({ name: 'ada', roles: ['admin'] })
      await b.delete('user:1')
      expect(await a.get('user:1')).toBeUndefined()
    })

    test('null is a value and undefined is none', async () => {
      const { a } = await instances()
      await a.set('nothing', null, long)
      expect(await a.get('nothing')).toBeNull()
      const load = vi.fn(() => 'again')
      expect(await a.getOrSet('nothing', load, long)).toBeNull()
      expect(load).not.toHaveBeenCalled()

      // `set(key, undefined)` leaves no old value behind.
      await a.set('nothing', undefined, long)
      expect(await a.get('nothing')).toBeUndefined()

      const none = vi.fn(() => undefined)
      expect(await a.getOrSet('none', none, long)).toBeUndefined()
      expect(await a.getOrSet('none', none, long)).toBeUndefined()
      expect(none).toHaveBeenCalledTimes(2)
    })

    test('an entry ends with its lifetime', async () => {
      const { a } = await instances()
      await a.set('short', 1, { ttl: 600 })
      await a.set('long', 2, long)
      expect(await a.get('short')).toBe(1)
      await sleep(800)
      expect(await a.get('short')).toBeUndefined()
      expect(await a.get('long')).toBe(2)
    })
  })

  describe(`${name}: tags`, () => {
    test('a dropped tag takes its entries in both instances, and no others', async () => {
      const { a, b } = await instances()
      await a.set('p1', 1, tagged('products', 'shop:1'))
      await a.set('p2', 2, tagged('products'))
      await a.set('u1', 3, tagged('users'))
      await b.deleteTags('products')
      expect([await a.get('p1'), await a.get('p2'), await a.get('u1')]).toEqual([undefined, undefined, 3])

      // The tag is good again for what is stored after.
      await a.set('p1', 4, tagged('products'))
      expect(await b.get('p1')).toBe(4)
      await a.deleteTags('nobody', 'products')
      expect(await b.get('p1')).toBeUndefined()
    })

    test('an entry without the tag any more is not dropped with it', async () => {
      const { a } = await instances()
      await a.set('k', 1, tagged('old'))
      await a.set('k', 2, tagged('new'))
      await a.deleteTags('old')
      expect(await a.get('k')).toBe(2)
    })

    test('a tag lasts as long as the longest entry that has it', async () => {
      const { a } = await instances()
      await a.set('long-first', 1, tagged('t'))
      await a.set('short', 2, { ttl: 600, tags: ['t', 'u'] })
      await a.set('long-after', 3, tagged('u'))
      await sleep(800)
      expect([await a.get('long-first'), await a.get('long-after')]).toEqual([1, 3])
      await a.deleteTags('t', 'u')
      expect([await a.get('long-first'), await a.get('long-after')]).toEqual([undefined, undefined])
    })
  })

  describe(`${name}: a change while a value loads`, () => {
    const changes: Array<[string, (cache: Cache) => Promise<void>]> = [
      ['delete', (cache) => cache.delete('k')],
      ['deleteTags', (cache) => cache.deleteTags('t')],
    ]

    for (const [change, make] of changes) {
      test(`${change} here: the old value is not stored, and who asks after loads anew`, async () => {
        const { a } = await instances()
        const old = held<string>()
        const first = a.getOrSet('k', old.load, tagged('t'))
        await old.running
        await make(a)

        // Who asks now does not wait for the load that began before the change.
        const second = held<string>()
        const after = a.getOrSet('k', second.load, tagged('t'))
        await second.running

        old.finish('old')
        expect(await first).toBe('old')
        expect(await a.get('k')).toBeUndefined()

        // The end of the old load does not take the new one out of the way of a third caller.
        const third = a.getOrSet('k', () => 'third', tagged('t'))
        second.finish('new')
        expect([await after, await third]).toEqual(['new', 'new'])
        expect(await a.get('k')).toBe('new')
      })

      test(`${change} by the other instance: the old value is not stored`, async () => {
        const { a, b } = await instances()
        const old = held<string>()
        const first = a.getOrSet('k', old.load, tagged('t'))
        await old.running
        await make(b)
        old.finish('old')
        expect(await first).toBe('old')
        expect(await a.get('k')).toBeUndefined()
      })
    }

    test('a set here or by the other instance stays, and the loaded value does not replace it', async () => {
      const { a, b } = await instances()
      for (const writer of [a, b]) {
        await a.delete('k')
        const old = held<string>()
        const first = a.getOrSet('k', old.load, long)
        await old.running
        await writer.set('k', 'written', long)
        // The writer does not wait for a load that began before its write.
        const read = writer.getOrSet('k', () => 'loaded', long)
        expect(await Promise.race([read, sleep(500).then(() => 'still waiting')])).toBe('written')
        old.finish('old')
        expect(await first).toBe('old')
        expect(await a.get('k')).toBe('written')
      }
    })

    test('a load from before a dropped tag does not replace what was loaded after it', async () => {
      const { a, b } = await instances()
      const old = held<string>()
      const first = a.getOrSet('k', old.load, tagged('t', 'u'))
      await old.running
      await b.deleteTags('t')
      expect(await b.getOrSet('k', () => 'new', tagged('t', 'u'))).toBe('new')
      old.finish('old')
      expect(await first).toBe('old')
      expect(await b.get('k')).toBe('new')
    })

    test('a delete before the load begins does not keep the value out', async () => {
      const { a } = await instances()
      await a.delete('k')
      await a.deleteTags('t')
      expect(await a.getOrSet('k', () => 1, tagged('t'))).toBe(1)
      expect(await a.get('k')).toBe(1)
    })

    test('two instances that load one key both answer, and one value is stored', async () => {
      const { a, b } = await instances()
      const one = held<string>()
      const two = held<string>()
      const first = a.getOrSet('k', one.load, tagged('t'))
      const second = b.getOrSet('k', two.load, tagged('t'))
      await Promise.all([one.running, two.running])
      one.finish('one')
      expect(await first).toBe('one')
      two.finish('two')
      expect(await second).toBe('two')
      expect(['one', 'two']).toContain(await a.get('k'))
    })
  })

  test(`${name}: after a change nobody reads what was before it, while two instances load`, async () => {
    const { a, b } = await instances()
    // What the database has, and what it had when the last change of the cache was over.
    let now = 0
    let atLeast = 0
    let writing = true
    const old: string[] = []
    let hits = 0
    const reader = async (cache: Cache, i: number) => {
      while (writing) {
        const load = async () => {
          const read = now
          await sleep((i * 7) % 5)
          return read
        }
        await cache.getOrSet('k', load, tagged('t', 'u'))
        // A store in memory answers without a pause, and would never let the writer run.
        await sleep(0)
        const expected = atLeast
        const value = await cache.get<number>('k')
        if (value !== undefined) hits++
        if (value !== undefined && value < expected) old.push(`${value} after ${expected}`)
      }
    }
    const readers = [a, b, a, b, a, b].map(reader)
    const start = Date.now()
    // Two seconds, and on a busy machine longer: without hits it would prove nothing.
    for (let i = 0; Date.now() < start + (hits > 20 ? 2_000 : 12_000); i++) {
      now++
      const writer = i % 2 ? a : b
      if (i % 4 === 0) await writer.delete('k')
      else if (i % 4 === 1) await writer.set('k', now, tagged('t', 'u'))
      else await writer.deleteTags(i % 4 === 2 ? 't' : 'u')
      atLeast = now
      await sleep(i % 6)
    }
    writing = false
    await Promise.all(readers)
    expect(old).toEqual([])
    expect(hits).toBeGreaterThan(20)
  })
}
