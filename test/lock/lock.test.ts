import { afterEach, describe, expect, test, vi } from 'vitest'
import { Controller, createApp, Injectable, inject, type LogFields, Post } from '../../src/index.js'
import {
  type HeldLock,
  LockHeldError,
  LockLostError,
  type LockStore,
  Locks,
  LockUnavailableError,
  locks,
  memoryStore,
  redisStore,
} from '../../src/lock/index.js'

afterEach(() => {
  vi.useRealTimers()
})

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function recorder() {
  const lines: Array<{ level: string; message: string; fields: LogFields | undefined }> = []
  const at = (level: string) => (message: string, fields?: LogFields) =>
    void lines.push({ level, message, fields })
  return { lines, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } }
}

/** The locks of an app of its own, as one instance has them. */
async function instance(store: LockStore, logger: false | ReturnType<typeof recorder>['logger'] = false) {
  const app = await createApp({ plugins: [locks({ store })], logger })
  return app.get(Locks)
}

/** Work that ends when it is told to, or when its lock is lost. */
function work() {
  let finish!: () => void
  const finished = new Promise<void>((resolve) => (finish = resolve))
  let begin!: (lock: HeldLock) => void
  const started = new Promise<HeldLock>((resolve) => (begin = resolve))
  const run = async (lock: HeldLock) => {
    begin(lock)
    await finished
    return 'done'
  }
  return { run, started, finish }
}

describe('run', () => {
  test('gives back what the work returns, and frees the lock, also after an error', async () => {
    const one = await instance(memoryStore())
    expect(await one.run('a', () => 1)).toBe(1)
    await expect(
      one.run('a', () => {
        throw new Error('of the work')
      }),
    ).rejects.toThrow('of the work')
    expect(await one.run('a', async () => 2)).toBe(2)
  })

  test('lets one of many callers in two instances work at a time', async () => {
    const store = memoryStore()
    const both = [await instance(store), await instance(store)]
    let working = 0
    let most = 0
    let total = 0
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        both[i % 2]!.run(
          'counter',
          async () => {
            most = Math.max(most, ++working)
            const read = total
            await sleep(2)
            total = read + 1
            working--
          },
          { wait: 15_000 },
        ),
      ),
    )
    expect([most, total]).toEqual([1, 20])
  })

  test('gives up at once when another has the lock, or when the wait is over', async () => {
    const store = memoryStore()
    const [one, two] = [await instance(store), await instance(store)]
    const { run, started, finish } = work()
    const first = one.run('a', run)
    await started
    const never = vi.fn()
    const refused = await two.run('a', never).catch((error) => error)
    expect(refused).toBeInstanceOf(LockHeldError)
    expect(refused).toMatchObject({ name: 'LockHeldError', lock: 'a' })
    const asked = performance.now()
    await expect(two.run('a', never, { wait: 80 })).rejects.toThrow(LockHeldError)
    expect(performance.now() - asked).toBeGreaterThan(70)
    expect(never).not.toHaveBeenCalled()
    expect(await two.run('b', () => 'another name')).toBe('another name')

    const waiting = two.run('a', () => 'mine now', { wait: 5000 })
    finish()
    expect(await first).toBe('done')
    expect(await waiting).toBe('mine now')
  })

  test('extends the lock while the work runs longer than its lifetime', async () => {
    const store = memoryStore()
    const [one, two] = [await instance(store), await instance(store)]
    const { run, started, finish } = work()
    const first = one.run('a', run, { lifetime: 700 })
    const { signal } = await started
    await sleep(1200)
    await expect(two.run('a', () => 'beside it')).rejects.toThrow(LockHeldError)
    expect(signal.aborted).toBe(false)
    finish()
    expect(await first).toBe('done')
  })

  test('the lock of a process that died is free after its lifetime', async () => {
    const store = memoryStore()
    await store.acquire('a', 'a process that is gone', 150)
    const one = await instance(store)
    await expect(one.run('a', () => 1)).rejects.toThrow(LockHeldError)
    expect(await one.run('a', () => 1, { wait: 2000 })).toBe(1)
  })

  test('checks its arguments', async () => {
    const one = await instance(memoryStore())
    await expect(one.run('', () => 1)).rejects.toThrow('the name of the lock is empty')
    await expect(one.run('a', () => 1, { wait: -1 })).rejects.toThrow('`wait` is -1')
    await expect(one.run('a', () => 1, { lifetime: 99 })).rejects.toThrow('`lifetime` is 99')
    await expect(one.run('a', () => 1, { lifetime: 2 ** 31 })).rejects.toThrow('`lifetime`')
  })
})

describe('a lock that is lost', () => {
  test('to another aborts the signal, and the work is not reported as done', async () => {
    const { lines, logger } = recorder()
    const store = memoryStore()
    let stolen = false
    const one = await instance({ ...store, extend: (...args) => !stolen && store.extend(...args) }, logger)
    const { run, started, finish } = work()
    const first = one.run('a', run, { lifetime: 150 })
    const { signal } = await started
    stolen = true
    await vi.waitFor(() => expect(signal.aborted).toBe(true))
    expect(signal.reason).toBeInstanceOf(LockLostError)
    finish()
    await expect(first).rejects.toBe(signal.reason)
    expect(lines.filter(({ level }) => level === 'error')).toHaveLength(1)
  })

  test('because the store does not answer aborts the signal within the lifetime', async () => {
    const refuseLate = async () => {
      await sleep(100)
      throw new Error('down')
    }
    for (const extend of [() => new Promise<boolean>(() => {}), refuseLate]) {
      const one = await instance({ ...memoryStore(), extend })
      const { run, started, finish } = work()
      const first = one.run('a', run, { lifetime: 600 })
      const { signal } = await started
      const aborted = new Promise((resolve) => signal.addEventListener('abort', () => resolve('in time')))
      // The late one is asked at 200 and at 500 ms, and would be again at 800.
      expect(await Promise.race([aborted, sleep(700).then(() => 'too late')])).toBe('in time')
      expect((signal.reason as Error).cause).toBeInstanceOf(Error)
      finish()
      await expect(first).rejects.toThrow(LockLostError)
    }
  })

  test('is kept when one extension fails and the next goes through', async () => {
    const store = memoryStore()
    let asked = 0
    const one = await instance({
      ...store,
      extend: (...args) => {
        if (++asked === 1) throw new Error('for a moment')
        return store.extend(...args)
      },
    })
    const { run, started, finish } = work()
    const first = one.run('a', run, { lifetime: 900 })
    const { signal } = await started
    await sleep(1300)
    expect(signal.aborted).toBe(false)
    finish()
    expect(await first).toBe('done')
  })

  test.each([
    [1000, 1],
    [3000, 1],
    [30_000, 9],
  ])('with a lifetime of %i ms is asked for again %i times when the store hangs', async (lifetime, again) => {
    vi.useFakeTimers()
    const extend = vi.fn(() => new Promise<boolean>(() => {}))
    const one = await instance({ ...memoryStore(), extend })
    const { run, started, finish } = work()
    const first = one.run('a', run, { lifetime })
    const { signal } = await started
    await vi.advanceTimersByTimeAsync(lifetime - 1)
    expect(signal.aborted).toBe(false)
    expect(extend).toHaveBeenCalledTimes(1 + again)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    finish()
    await expect(first).rejects.toThrow(LockLostError)
    await vi.advanceTimersByTimeAsync(lifetime)
    expect(extend).toHaveBeenCalledTimes(1 + again)
  })

  test('is not lost for one extension that got no answer, also with a short lifetime', async () => {
    vi.useFakeTimers()
    const store = memoryStore()
    let asked = 0
    const extend: LockStore['extend'] = (...args) =>
      ++asked === 1 ? new Promise<boolean>(() => {}) : store.extend(...args)
    const one = await instance({ ...store, extend })
    const { run, started, finish } = work()
    const first = one.run('a', run, { lifetime: 1000 })
    const { signal } = await started
    await vi.advanceTimersByTimeAsync(2500)
    expect(signal.aborted).toBe(false)
    finish()
    expect(await first).toBe('done')
  })

  test('while the process stood still is noticed at the latest when the work ends', async () => {
    const store = memoryStore()
    const one = await instance(store)
    let other: number | undefined
    const paused = one.run(
      'a',
      () => {
        // Blocks the event loop, as a pause of the process does: no timer runs.
        const end = Date.now() + 250
        while (Date.now() < end) {}
        other = store.acquire('a', 'another', 5000) as number
        return 'done'
      },
      { lifetime: 200 },
    )
    await expect(paused).rejects.toThrow(LockLostError)
    expect(other).toBeTypeOf('number')
    // The one that has it now keeps it.
    expect(store.release('a', 'another')).toBe(true)
  })
})

describe('when the store fails', () => {
  test('to answer, the work does not run', async () => {
    const never = vi.fn()
    const release = vi.fn(() => true)
    for (const acquire of [
      () => {
        throw new Error('down')
      },
      () => new Promise<number>(() => {}),
    ]) {
      const one = await instance({ ...memoryStore(), acquire, release })
      const error = await one.run('a', never, { wait: 60_000 }).catch((reason) => reason)
      expect(error).toBeInstanceOf(LockUnavailableError)
      expect(error.cause).toBeInstanceOf(Error)
    }
    expect(never).not.toHaveBeenCalled()
    // It may have taken the lock without saying so.
    expect(release).toHaveBeenCalledTimes(2)
  })

  test('to say who has the lock, the work does not run', async () => {
    const never = vi.fn()
    for (const answer of [null, false, Number.NaN, 'OK', {}]) {
      const release = vi.fn(() => true)
      const one = await instance({ ...memoryStore(), acquire: () => answer as never, release })
      await expect(one.run('a', never), String(answer)).rejects.toThrow(LockUnavailableError)
      expect(release).toHaveBeenCalledTimes(1)
    }
    // Lua's false, as clients and wrappers may hand it on.
    for (const answer of [false, undefined, '', 0, 'OK', []]) {
      const one = await instance(redisStore({ eval: async () => answer }))
      await expect(one.run('a', never), String(answer)).rejects.toThrow(LockUnavailableError)
    }
    expect(never).not.toHaveBeenCalled()
  })

  test('to say it in a number that can be compared, the work does not run; a whole number may come as text', async () => {
    const never = vi.fn()
    for (const answer of ['12 ', '-1', '1.5', '', 2n ** 53n, String(2n ** 53n)]) {
      const one = await instance({ ...memoryStore(), acquire: () => answer as never })
      await expect(one.run('a', never), String(answer)).rejects.toThrow(LockUnavailableError)
    }
    expect(never).not.toHaveBeenCalled()
    // As a `bigint` of Postgres arrives.
    for (const answer of ['42', 42n, 42]) {
      const one = await instance({
        ...memoryStore(),
        acquire: async () => answer as never,
        release: () => true,
      })
      expect(await one.run('a', ({ fence }) => fence)).toBe(42)
    }
  })

  test('to answer three times in a row, it is left alone for a second, and no work runs meanwhile', async () => {
    vi.useFakeTimers()
    const store = memoryStore()
    let hangs = true
    const acquire = vi.fn<LockStore['acquire']>((...args) =>
      hangs ? new Promise<number>(() => {}) : store.acquire(...args),
    )
    const one = await instance({ ...store, acquire })
    const ran = vi.fn()
    const refused = async () =>
      expect(await one.run('a', ran).catch((error) => error)).toBeInstanceOf(LockUnavailableError)
    const slow = [refused(), refused(), refused()]
    await vi.advanceTimersByTimeAsync(1000)
    await Promise.all(slow)
    // No timer runs here: who waited for the store would hang.
    for (let i = 0; i < 5; i++) await refused()
    expect(acquire).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1000)
    const probe = refused()
    await refused()
    expect(acquire).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(1000)
    await probe
    await refused()
    expect(ran).not.toHaveBeenCalled()
    hangs = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(await one.run('a', () => 'back')).toBe('back')
    expect(await one.run('a', () => 'and stays')).toBe('and stays')
  })

  test('to answer in time, the work does not run', async () => {
    const store = memoryStore()
    const never = vi.fn()
    const one = await instance({
      ...store,
      acquire: async (...args) => {
        const fence = store.acquire(...args)
        await sleep(200)
        return fence
      },
    })
    await expect(one.run('a', never, { lifetime: 100 })).rejects.toThrow(LockUnavailableError)
    expect(never).not.toHaveBeenCalled()
  })

  test('to take the lock back, the work is done, unless its time was over', async () => {
    const { lines, logger } = recorder()
    const down = { ...memoryStore(), release: () => Promise.reject(new Error('down')) }
    const one = await instance(down, logger)
    expect(await one.run('a', () => 'done')).toBe('done')
    expect(lines).toMatchObject([{ level: 'warn', fields: { lock: 'a' } }])
    const late = one.run(
      'b',
      () => {
        const end = Date.now() + 150
        while (Date.now() < end) {}
      },
      { lifetime: 100 },
    )
    await expect(late).rejects.toThrow(LockLostError)
  })
})

describe('the store in memory', () => {
  test('only the owner extends or releases, and the owner may ask again', () => {
    const store = memoryStore()
    expect(store.acquire('a', 'ada', 1000)).toBeTypeOf('number')
    expect(store.acquire('a', 'bob', 1000)).toBeUndefined()
    expect(store.extend('a', 'bob', 1000)).toBe(false)
    expect(store.release('a', 'bob')).toBe(false)
    expect(store.acquire('a', 'ada', 1000)).toBeTypeOf('number')
    expect(store.extend('a', 'ada', 1000)).toBe(true)
    expect(store.release('a', 'ada')).toBe(true)
    expect(store.release('a', 'ada')).toBe(false)
  })

  test('its fencing token goes up, whoever takes the lock', () => {
    vi.useFakeTimers()
    const store = memoryStore()
    const first = store.acquire('a', 'ada', 1000) as number
    vi.advanceTimersByTime(1000)
    const second = store.acquire('a', 'bob', 1000) as number
    expect(second).toBeGreaterThan(first)
    expect(store.extend('a', 'ada', 1000)).toBe(false)
    vi.setSystemTime(0)
    expect(store.acquire('b', 'ada', 1000)).toBeGreaterThan(second)
  })
})

// What the scripts do is tested in test/redis. This is what is sent, and how an answer is read.
test('the store in Redis reads the answers of its scripts, and has a prefix', async () => {
  const sent: Array<Array<string | number>> = []
  let answer: unknown
  const redis = {
    async eval(_script: string, ...rest: Array<string | number>) {
      sent.push(rest)
      return answer
    },
  }
  const store = redisStore(redis)
  answer = 7
  expect(await store.acquire('a', 'ada', 1000)).toBe(7)
  answer = null
  expect(await store.acquire('a', 'bob', 1000)).toBeUndefined()
  answer = 0
  expect([await store.extend('a', 'bob', 1000), await store.release('a', 'bob')]).toEqual([false, false])
  answer = 1
  expect([await store.extend('a', 'ada', 1000), await store.release('a', 'ada')]).toEqual([true, true])
  await redisStore(redis, { prefix: '{shop}:' }).release('a', 'ada')
  expect(sent[0]).toEqual([2, 'hino:locks:held:a', 'hino:locks:fence', 'ada', 1000])
  expect(sent.at(-1)).toEqual([1, '{shop}:held:a', 'ada'])
})

describe('the plugin', () => {
  test('a lock that is held is a 409 in a request, a store that fails a 503, and neither names the lock', async () => {
    @Injectable()
    class Invoices {
      private locks = inject(Locks)
      send() {
        return this.locks.run('invoice:42', ({ fence }) => ({ sent: fence > 0 }))
      }
    }
    @Controller('invoices')
    class InvoiceController {
      private invoices = inject(Invoices)
      @Post()
      send() {
        return this.invoices.send()
      }
    }
    const store = memoryStore()
    let down = false
    const app = await createApp({
      controllers: [InvoiceController],
      plugins: [
        locks({
          store: {
            ...store,
            acquire: (...args) => (down ? Promise.reject(new Error('down')) : store.acquire(...args)),
          },
        }),
      ],
      logger: false,
    })
    const post = async () => app.request('/invoices', { method: 'POST' })
    expect(await (await post()).json()).toEqual({ sent: true })
    await store.acquire('invoice:42', 'another', 5000)
    const held = await post()
    expect(held.status).toBe(409)
    expect(await held.text()).not.toContain('invoice:42')
    down = true
    const failed = await post()
    expect(failed.status).toBe(503)
    expect(await failed.text()).not.toContain('invoice:42')
  })

  test('says that the locks are in memory, unless that was asked for', async () => {
    const { lines, logger } = recorder()
    await createApp({ plugins: [locks()], logger })
    expect(lines.map(({ message }) => message)).toEqual([expect.stringContaining('Locks are in memory')])
    await createApp({ plugins: [locks({ store: memoryStore() })], logger })
    expect(lines).toHaveLength(1)
  })
})
