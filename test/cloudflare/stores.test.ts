// What `durableStores()` does on the side of the Worker. The objects are tested in stores.workers.ts.
import { describe, expect, it, vi } from 'vitest'
import { type DurableStoreNamespace, durableStores } from '../../src/cloudflare/index.js'

/** What Cloudflare throws. */
const failure = (flags: { retryable?: boolean; overloaded?: boolean }) =>
  Object.assign(new Error('Durable Object reset because its code was updated.'), flags)

/** A binding whose objects all answer with `methods`. */
function binding(methods: Record<string, (...args: any[]) => unknown>) {
  const names: string[] = []
  const namespace: DurableStoreNamespace = {
    getByName(name) {
      names.push(name)
      return methods
    },
  }
  return { names, namespace }
}

describe('durableStores()', () => {
  it('says what is missing without a binding', () => {
    expect(() => durableStores(undefined as never)).toThrow(/env\.HINO`, and got undefined.*HinoStore/)
    expect(() => durableStores({ get() {} } as never)).toThrow('something else')
  })

  it('has an object for each name', async () => {
    const { names, namespace } = binding({
      lockAcquire: () => 1,
      hit: () => ({ count: 1, resetIn: 1 }),
      entryDelete() {},
      tagDrop() {},
    })
    const stores = durableStores(namespace, { prefix: 'shop:' })
    await stores.locks.acquire('a', 't', 1)
    await stores.rateLimit.hit('a', 1, 1)
    await stores.cache.delete('a')
    await stores.cache.deleteTags(['a', 'b'])
    expect(names).toEqual(['lock:shop:a', 'limit:shop:a', 'entry:shop:a', 'tag:shop:a', 'tag:shop:b'])
  })

  it('asks again over a new stub when the connection broke', async () => {
    const lockRelease = vi.fn(async (_token: string, again: boolean) => {
      if (lockRelease.mock.calls.length < 3) throw failure({ retryable: true })
      return again
    })
    const { names, namespace } = binding({ lockRelease })
    expect(await durableStores(namespace).locks.release('a', 't')).toBe(true)
    expect(lockRelease.mock.calls).toEqual([
      ['t', false],
      ['t', true],
      ['t', true],
    ])
    expect(names).toHaveLength(3)
  })

  it.each([
    ['its own error', {}, 1],
    ['one of an object with too much to do', { retryable: true, overloaded: true }, 1],
    ['one that does not go away', { retryable: true }, 3],
  ])('gives up at %s', async (_name, flags, times) => {
    const hit = vi.fn(() => Promise.reject(failure(flags)))
    await expect(durableStores(binding({ hit }).namespace).rateLimit.hit('a', 1, 1)).rejects.toThrow('reset')
    expect(hit).toHaveBeenCalledTimes(times)
  })

  it('lets no release of a key overtake its claim, also when the claim fails', async () => {
    const calls: string[] = []
    let answer!: (error?: Error) => void
    const { namespace } = binding({
      keyClaim(owner: string) {
        calls.push(`claim ${owner}`)
        return new Promise<void>((resolve, reject) => {
          answer = (error) => (error ? reject(error) : resolve())
        })
      },
      async keyRelease(owner: string) {
        calls.push(`release ${owner}`)
      },
    })
    const { idempotency } = durableStores(namespace)
    for (const error of [undefined, new Error('down')]) {
      calls.length = 0
      const claim = Promise.resolve(idempotency.claim('k', 'a', 'f', 1)).catch(() => 'failed')
      const release = idempotency.release('k', 'a')
      // Another owner does not wait.
      await idempotency.release('k', 'b')
      expect(calls).toEqual(['claim a', 'release b'])
      answer(error)
      await Promise.all([claim, release])
      expect(calls).toEqual(['claim a', 'release b', 'release a'])
    }
  })
})
