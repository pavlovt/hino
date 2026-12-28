// What `HinoStore` does when Cloudflare fails. The rest is tested on workerd, in stores.workers.ts.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HinoStore } from '../../src/cloudflare/objects.js'

// Only workerd has it.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}))

/** An object whose `setAlarm` does what `act` does. */
function objectWith(act: () => Promise<void>) {
  const rows = new Map<string, unknown>()
  const setAlarm = vi.fn((_time: number) => act())
  const work: Promise<unknown>[] = []
  const ctx = {
    storage: {
      kv: {
        get: (key: string) => rows.get(key),
        put: (key: string, value: unknown) => void rows.set(key, value),
        delete: (key: string) => rows.delete(key),
      },
      getAlarm: async () => null,
      setAlarm,
      deleteAll: async () => rows.clear(),
    },
    waitUntil: (promise: Promise<unknown>) => void work.push(promise),
    blockConcurrencyWhile: <T>(start: () => Promise<T>) => start(),
  }
  return { object: new HinoStore(ctx, {}), setAlarm, work }
}

const failing = async (): Promise<void> => {
  throw new Error('The storage is ill')
}

describe('the alarm of HinoStore', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is asked for again by the next write when it could not be set', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    let act = failing
    const { object, setAlarm, work } = objectWith(() => act())
    await Promise.resolve()
    expect(object.lockAcquire('a', 1000)).toBeGreaterThan(0)
    // Resolves: nobody else would hear of it.
    expect(work).toHaveLength(1)
    await work[0]
    expect(said).toHaveBeenCalledTimes(1)
    act = async () => {}
    expect(object.lockExtend('a', 1000)).toBe(true)
    await Promise.all(work)
    expect(setAlarm).toHaveBeenCalledTimes(2)
    // It is set now.
    object.lockExtend('a', 1000)
    expect(setAlarm).toHaveBeenCalledTimes(2)
    expect(said).toHaveBeenCalledTimes(1)
  })

  it('fails its own call when it cannot be set again, so that Cloudflare calls it once more', async () => {
    const { object, setAlarm } = objectWith(failing)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await Promise.resolve()
    object.lockAcquire('a', 1000)
    await expect(object.alarm()).rejects.toThrow('The storage is ill')
    expect(setAlarm).toHaveBeenCalledTimes(2)
  })
})
