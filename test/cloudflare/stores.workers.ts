// The stores on Durable Objects, on workerd. What a store must do is tested as over Redis: the callers
// are here, and each call of a store runs in one of two Workers in turn, which share the objects.
import { createHmac, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CacheFill, CacheStore } from '../../src/cache/index.js'
import { type DurableStoreNamespace, durableStores } from '../../src/cloudflare/index.js'
import { type IdempotencyStore, Idempotent, idempotency } from '../../src/idempotency/index.js'
import { Controller, createApp, type Input, Post } from '../../src/index.js'
import { LockHeldError, LockLostError, type LockStore, Locks } from '../../src/lock/index.js'
import type { RateLimitStore } from '../../src/rate-limit/index.js'
import { sleep, storeContract } from '../cache/contract.js'
import { root, whole } from './harness.js'

const worker = (name: string) => ({
  config: {
    name,
    main: 'stores.fixture.ts',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    durable_objects: {
      bindings: [
        { name: 'HINO', class_name: 'HinoStore', ...(name === 'one' ? {} : { script_name: 'one' }) },
      ],
    },
    triggers: { crons: ['0 3 * * *'] },
    queues: {
      producers: [{ binding: 'WORK', queue: 'work' }],
      ...(name === 'one' && { consumers: [{ queue: 'work', max_batch_timeout: 1 }] }),
    },
    ...(name === 'one' && { migrations: [{ tag: 'v1', new_sqlite_classes: ['HinoStore'] }] }),
  },
})

type Server = ReturnType<typeof import('wrangler')['createTestHarness']>
let server: Server
const send = (name: string, path: string, init?: RequestInit): Promise<Response> =>
  whole(server.getWorker(name).fetch(`http://app.test${path}`, init as never))

let turn = 0
async function call(where: string, body: object): Promise<any> {
  const response = await send(where, '/_store', { method: 'POST', body: JSON.stringify(body) })
  const answer: any = await response.json()
  if (answer.error) throw new Error(`${answer.name} ${answer.error}`)
  return answer
}

/** A store whose calls run on workerd, in the one Worker and in the other. */
function remote<T>(store: string, prefix = `${randomUUID()}:`): T {
  return new Proxy({} as any, {
    get: (_, method: string) => {
      if (method === 'shared') return true
      return async (...args: unknown[]) => {
        const where = ++turn % 2 ? 'one' : 'two'
        const { answer, fill } = await call(where, { prefix, store, method, args })
        if (!fill) return answer
        return ((value) =>
          call(where, { method: 'fill', args: value === undefined ? [fill] : [fill, value] })) as CacheFill
      }
    },
  })
}

/**
 * A binding for a store that is made here: its objects are those on workerd, and the connection to them can
 * stand still, or lose the answers to what an object has done.
 */
function brittle() {
  let lose = 0
  let waiting: Array<() => void> | undefined
  const namespace: DurableStoreNamespace = {
    getByName: (name) =>
      new Proxy({} as any, {
        get:
          (_, method: string) =>
          async (...args: unknown[]) => {
            if (waiting) await new Promise<void>((resolve) => waiting!.push(resolve))
            const body = JSON.stringify({ name, method, args })
            const response = await send('one', '/_object', { method: 'POST', body })
            const { answer, error }: any = await response.json()
            if (error) throw new Error(error)
            if (lose > 0) {
              lose--
              throw Object.assign(new Error('Network connection lost.'), { retryable: true })
            }
            return answer
          },
      }),
  }
  return {
    namespace,
    prefix: `${randomUUID()}:`,
    loseAnswers(times: number) {
      lose = times
    },
    standStill(on: boolean) {
      const calls = waiting ?? []
      waiting = on ? [] : undefined
      for (const go of calls) go()
    },
  }
}

/** The object of a name, to look at it or to throw it out of memory. */
const evict = (name: string) => server.getWorker('one').evictDurableObject('HinoStore', { name })
const storage = (name: string) => server.getWorker('one').getDurableObjectStorage('HinoStore', { name })
const objects = () => server.getWorker('one').listDurableObjectIds('HinoStore')

beforeAll(async () => {
  const { createTestHarness } = await import('wrangler')
  server = createTestHarness({ root, workers: [worker('one'), worker('two')] })
  await server.listen()
}, 90_000)
afterAll(() => server?.close())

storeContract('durableStores().cache', () => remote<CacheStore>('cache'))

describe('a lock', () => {
  const locksOf = (store: LockStore) => new Locks(store, { warn() {}, error() {} } as never)

  it('is extended and released by its owner alone, and ends by itself', async () => {
    const store = remote<LockStore>('locks')
    expect(await store.acquire('a', 'ada', 600)).toBeTypeOf('number')
    expect(await store.acquire('a', 'bob', 600)).toBeUndefined()
    expect(await store.extend('a', 'bob', 600)).toBe(false)
    expect(await store.release('a', 'bob')).toBe(false)
    // A command that is sent twice.
    expect(await store.acquire('a', 'ada', 600)).toBeTypeOf('number')
    expect(await store.extend('a', 'ada', 60_000)).toBe(true)
    expect(await store.release('a', 'ada')).toBe(true)
    expect(await store.release('a', 'ada')).toBe(false)

    await store.acquire('a', 'ada', 100)
    await sleep(150)
    expect(await store.extend('a', 'ada', 1000)).toBe(false)
    expect(await store.acquire('a', 'bob', 5000)).toBeTypeOf('number')
    expect(await store.release('a', 'ada')).toBe(false)
    expect(await store.release('a', 'bob')).toBe(true)
  })

  it('and its fencing token outlive the object in memory', async () => {
    const prefix = `${randomUUID()}:`
    const store = remote<LockStore>('locks', prefix)
    const first = (await store.acquire('a', 'ada', 60_000))!
    await evict(`lock:${prefix}a`)
    expect(await store.acquire('a', 'bob', 60_000)).toBeUndefined()
    expect(await store.release('a', 'ada')).toBe(true)
    const fences = [first]
    for (let i = 0; i < 20; i++) {
      if (i % 5 === 0) await evict(`lock:${prefix}a`)
      fences.push((await store.acquire('a', `t${i}`, 60_000))!)
      await store.release('a', `t${i}`)
    }
    expect([...new Set(fences)].sort((a, b) => a - b)).toEqual(fences)
    expect(fences.every(Number.isSafeInteger)).toBe(true)
  })

  it('lets one of many callers in two isolates work at a time', async () => {
    const both = locksOf(remote('locks'))
    let [working, most, total] = [0, 0, 0]
    const work = async () => {
      most = Math.max(most, ++working)
      const read = total
      await sleep(1)
      total = read + 1
      working--
    }
    await Promise.all(Array.from({ length: 40 }, () => both.run('counter', work, { wait: 60_000 })))
    expect([most, total]).toEqual([1, 40])
  }, 60_000)

  it('is extended while the work runs, and is lost when another has it', async () => {
    const store = remote<LockStore>('locks')
    const locks = locksOf(store)
    const long = locks.run('a', () => sleep(2500), { lifetime: 1500 })
    await sleep(2000)
    await expect(locks.run('a', () => 'beside it')).rejects.toThrow(LockHeldError)
    await long

    let token = ''
    const spied = { ...{ extend: store.extend, release: store.release } } as LockStore
    spied.acquire = (name, mine, lifetime) => {
      token = mine
      return store.acquire(name, mine, lifetime)
    }
    const lost = locksOf(spied).run(
      'a',
      async ({ signal }) => {
        await store.release('a', token)
        const other = locks.run('a', () => 'got it')
        await new Promise((resolve) => signal.addEventListener('abort', resolve))
        expect(await other).toBe('got it')
      },
      { lifetime: 1500 },
    )
    await expect(lost).rejects.toThrow(LockLostError)
  })
})

describe('a rate limit', () => {
  it('takes a window that has no end', async () => {
    const store = remote<RateLimitStore>('rateLimit')
    for (const count of [1, 2]) {
      expect(await store.hit('k', Number.MAX_SAFE_INTEGER, 5)).toMatchObject({ count })
    }
  })

  it('counts each of many requests at once', async () => {
    const store = remote<RateLimitStore>('rateLimit')
    const hits = await Promise.all(Array.from({ length: 200 }, () => store.hit('k', 60_000, 1000)))
    expect(hits.map(({ count }) => count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 200 }, (_, i) => i + 1),
    )
    for (const { resetIn } of hits) expect(resetIn > 0 && resetIn <= 60_000).toBe(true)
    expect(await store.hit('other', 60_000, 1000)).toMatchObject({ count: 1 })
  })

  it('starts again when its window is over, and not when the object leaves the memory', async () => {
    const prefix = `${randomUUID()}:`
    const store = remote<RateLimitStore>('rateLimit', prefix)
    for (let i = 0; i < 6; i++) await store.hit('k', 1500, 3)
    await evict(`limit:${prefix}k`)
    // What came after the limit is not stored, and it is still over.
    expect(await store.hit('k', 1500, 3)).toMatchObject({ count: 5 })
    await sleep(1600)
    expect(await store.hit('k', 1500, 3)).toMatchObject({ count: 1 })
  })
})

describe('an idempotency key', () => {
  it('is given to one owner, who may ask again, and outlives the object in memory', async () => {
    const prefix = `${randomUUID()}:`
    const store = remote<IdempotencyStore>('idempotency', prefix)
    const record = { request: 'f', response: 'é 1' }
    expect(await store.claim('k', 'a', 'f', 5000)).toBeUndefined()
    expect(await store.claim('k', 'a', 'f', 5000)).toBeUndefined()
    await evict(`key:${prefix}k`)
    expect(await store.claim('k', 'b', 'g', 5000)).toEqual({ request: 'f' })
    await store.release('k', 'b')
    expect(await store.keep('k', 'b', record, 5000)).toBe(false)
    expect(await store.keep('k', 'a', record, 5000)).toBe(true)
    expect(await store.keep('k', 'a', record, 5000)).toBe(true)
    await store.release('k', 'a')
    await evict(`key:${prefix}k`)
    expect(await store.claim('k', 'a', 'f', 5000)).toEqual(record)
    // Lost while the first request ran: the response is put back.
    expect(await store.keep('lost', 'a', record, 5000)).toBe(true)
    expect(await store.claim('lost', 'b', 'f', 5000)).toEqual(record)
    await store.claim('free', 'a', 'f', 5000)
    await store.release('free', 'a')
    expect(await store.claim('free', 'b', 'f', 5000)).toBeUndefined()
  })

  it('is given to one of many at once, and ends', async () => {
    const store = remote<IdempotencyStore>('idempotency')
    const claims = await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.claim('k', `${i}`, 'f', 1500)),
    )
    expect(claims.filter((record) => record === undefined)).toHaveLength(1)
    await sleep(1600)
    expect(await store.claim('k', 'late', 'f', 1500)).toBeUndefined()
  })

  it('keeps a large response, and says when one is too large', async () => {
    const store = remote<IdempotencyStore>('idempotency')
    const large = { request: 'f', response: 'é'.repeat(7_900_000) }
    expect(await store.keep('k', 'a', large, 5000)).toBe(true)
    expect((await store.claim('k', 'b', 'f', 5000))?.response).toHaveLength(7_900_000)
    await store.claim('huge', 'a', 'f', 5000)
    for (const response of ['x'.repeat(8_000_000), `${'x'.repeat(4_000_000)}ш`]) {
      await expect(store.keep('huge', 'a', { request: 'f', response }, 5000)).rejects.toThrow('NoRoomError')
    }
    expect(await store.claim('huge', 'b', 'f', 5000)).toEqual({ request: 'f' })
  })
})

describe('a cache entry', () => {
  it('that is too large is not kept, and nor is the one before it', async () => {
    const store = remote<CacheStore>('cache')
    const large = `${'x'.repeat(3_900_000)}ш`
    await store.set('k', large, 60_000, ['t'])
    expect(await store.get('k')).toHaveLength(large.length)
    await store.set('k', 'x'.repeat(8_000_000), 60_000, ['t'])
    expect(await store.get('k')).toBeUndefined()
    const fill = await store.claim('k', 60_000, ['t'])
    await fill('x'.repeat(8_000_000))
    expect(await store.get('k')).toBeUndefined()
  })
})

describe('a row of a newer version', () => {
  it('is refused, and removed a day after its time', async () => {
    const { namespace, prefix } = brittle()
    const { locks } = durableStores(namespace, { prefix })
    const object = namespace.getByName(`lock:${prefix}a`) as any
    await object.plant({ v: 2, until: Date.now() + 1000 })
    await expect(locks.acquire('a', 'ada', 1000)).rejects.toThrow(/has version 2, .* knows only 1/)
    await object.ring()
    await expect(locks.release('a', 'ada')).rejects.toThrow(/has version 2/)
    // A day after its time it is removed, and the lock is free.
    await object.plant({ v: 2, until: Date.now() - 86_400_000 })
    await object.ring()
    expect(await locks.acquire('a', 'ada', 1000)).toBeTypeOf('number')
  })
})

describe('when the connection to an object fails', () => {
  it('a lock that was given back stays given back when asked again, unless another had it', async () => {
    const { namespace, prefix } = brittle()
    const object = namespace.getByName(`lock:${prefix}a`) as any
    await object.lockAcquire('ada', 60_000)
    expect(await object.lockRelease('ada', false)).toBe(true)
    expect(await object.lockRelease('ada', false)).toBe(false)
    expect(await object.lockRelease('ada', true)).toBe(true)
    await object.lockAcquire('bob', 60_000)
    expect(await object.lockRelease('ada', true)).toBe(false)
    await object.lockRelease('bob', false)
    expect(await object.lockRelease('ada', true)).toBe(false)
    // Its lifetime was over: that is no lock that was given back.
    await object.lockAcquire('ada', 50)
    await sleep(100)
    expect(await object.lockRelease('ada', true)).toBe(false)
  })

  it('a lock is had, extended and given back though each answer is lost once', async () => {
    const connection = brittle()
    const { locks } = durableStores(connection.namespace, { prefix: connection.prefix })
    connection.loseAnswers(1)
    expect(await locks.acquire('a', 'ada', 60_000)).toBeTypeOf('number')
    connection.loseAnswers(1)
    expect(await locks.extend('a', 'ada', 60_000)).toBe(true)
    connection.loseAnswers(1)
    expect(await locks.release('a', 'ada')).toBe(true)
    connection.loseAnswers(1)
    expect(await new Locks(locks, {} as never).run('a', () => 'done')).toBe('done')
  })

  it('a caller whose signal aborts leaves no lock, at whatever moment', async () => {
    const { namespace, prefix } = brittle()
    const { locks } = durableStores(namespace, { prefix })
    const one = new Locks(locks, { warn() {}, error() {} } as never)
    let ran = 0
    const abort = async (wait: number, after: number) => {
      const controller = new AbortController()
      const run = one.run('a', () => void ran++, { wait, signal: controller.signal })
      const settled = run.then(
        () => 'ran',
        (error) => error.cause,
      )
      if (after > 0) await sleep(after)
      controller.abort('gone')
      return settled
    }
    // Free, once what was on its way has been given back.
    const isFree = () =>
      vi.waitFor(async () => {
        expect(await locks.acquire('a', 'probe', 5000)).toBeTypeOf('number')
        expect(await locks.release('a', 'probe')).toBe(true)
      })
    for (let i = 0; i < 20; i++) expect(await abort(0, 0)).toBe('gone')
    expect(ran).toBe(0)
    await isFree()
    await one.run('a', async () => {
      expect(await Promise.all([1, 5, 20, 60, 120].map((ms) => abort(10_000, ms)))).toEqual(
        Array(5).fill('gone'),
      )
      expect(await locks.acquire('a', 'probe', 1000)).toBeUndefined()
    })
    expect(ran).toBe(0)
    await isFree()
  })

  it('a count is made, at most once too often', async () => {
    const connection = brittle()
    const { rateLimit } = durableStores(connection.namespace, { prefix: connection.prefix })
    connection.loseAnswers(1)
    expect(await rateLimit.hit('k', 60_000, 10)).toMatchObject({ count: 2 })
  })
})

describe('idempotent requests', () => {
  let runs = 0
  @Controller('payments')
  class PaymentController {
    @Post()
    @Idempotent()
    async pay({ headers }: Input) {
      const run = ++runs
      await sleep(headers['x-slow'] ? 300 : 0)
      return { run }
    }
  }
  const instance = ({ namespace, prefix } = brittle()) =>
    createApp({
      controllers: [PaymentController],
      plugins: [
        idempotency({
          caller: (c) => c.req.header('x-user'),
          store: durableStores(namespace, { prefix }).idempotency,
        }),
      ],
      logger: false,
    })
  const pay = (key: string, extra: Record<string, string> = {}, body = '{"amount":5}') => ({
    method: 'POST',
    headers: { 'x-user': 'ada', 'idempotency-key': key, 'content-type': 'application/json', ...extra },
    body,
  })

  it('run once for many at one moment to two instances', async () => {
    const connection = brittle()
    const apps = [await instance(connection), await instance(connection)]
    for (let round = 0; round < 3; round++) {
      runs = 0
      const all = await Promise.all(
        Array.from({ length: 60 }, (_, i) =>
          apps[i % 2]!.request('/payments', pay(`round-${round}`, { 'x-slow': '1' })),
        ),
      )
      expect(runs).toBe(1)
      expect(all.some(({ status }) => status === 201)).toBe(true)
      expect(all.every(({ status }) => status === 201 || status === 409)).toBe(true)
      for (const app of apps) {
        const repeat = await app.request('/payments', pay(`round-${round}`))
        expect([repeat.status, await repeat.json()]).toEqual([201, { run: 1 }])
      }
      const other = await apps[1]!.request('/payments', pay(`round-${round}`, {}, '{"amount":6}'))
      expect(other.status).toBe(422)
    }
  })

  it('of two callers with one key do not meet', async () => {
    runs = 0
    const app = await instance()
    const run = async (extra = {}) => (await app.request('/payments', pay('k', extra))).json()
    expect(await run()).toEqual({ run: 1 })
    expect(await run({ 'x-user': 'bob' })).toEqual({ run: 2 })
    expect(await run()).toEqual({ run: 1 })
  })

  it('have the key when the answer that said so was lost', async () => {
    runs = 0
    const connection = brittle()
    const app = await instance(connection)
    connection.loseAnswers(1)
    for (let i = 0; i < 2; i++) expect((await app.request('/payments', pay('k'))).status).toBe(201)
    expect(runs).toBe(1)
  })

  it('do not run without an answer, and the key is free once the object is back', async () => {
    runs = 0
    const connection = brittle()
    const app = await instance(connection)
    connection.standStill(true)
    expect((await app.request('/payments', pay('k'))).status).toBe(503)
    expect(runs).toBe(0)
    connection.standStill(false)
    await vi.waitFor(async () => expect((await app.request('/payments', pay('k'))).status).toBe(201))
    expect(runs).toBe(1)
  })
})

describe('what is over', () => {
  it('is removed by an alarm, and nothing is left of the object', async () => {
    const prefix = `${randomUUID()}:`
    const store = remote<IdempotencyStore>('idempotency', prefix)
    const before = (await objects()).length
    await store.claim('k', 'a', 'f', 1000)
    expect(await objects()).toHaveLength(before + 1)
    // Its time is moved on after the alarm was set, which then rings too early.
    await store.keep('k', 'a', { request: 'f', response: 'r' }, 3000)
    await sleep(1800)
    expect(await store.claim('k', 'b', 'f', 1000)).toEqual({ request: 'f', response: 'r' })
    await sleep(2200)
    const sql = await storage(`key:${prefix}k`)
    expect(await sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([])
  })
})

describe('an application', () => {
  const both = (path: string, times: number, init?: RequestInit) =>
    Promise.all(Array.from({ length: times }, (_, i) => send(i % 2 ? 'one' : 'two', path, init)))
  const statuses = (responses: Response[]) => responses.map(({ status }) => status).sort()

  it('shares locks, limits, keys and the cache between isolates', async () => {
    // Boots both, so that the requests below meet.
    await both('/', 2)
    expect(statuses(await both('/lock', 6))).toEqual([200, 409, 409, 409, 409, 409])
    const headers = { 'cf-connecting-ip': '203.0.113.9', 'idempotency-key': randomUUID() }
    expect(statuses(await both('/limited', 8, { headers }))).toEqual([200, 200, 200, ...Array(5).fill(429)])

    // 409 while the first one runs, and its answer from then on: on a slow machine that is all of them.
    const paid = await both('/pay', 6, { method: 'POST', headers })
    expect(statuses(paid).every((status) => status === 201 || status === 409)).toBe(true)
    const kept = paid.filter(({ status }) => status === 201)
    expect(kept.length).toBeGreaterThan(0)
    for (const response of kept) expect(await response.json()).toEqual({ run: 1 })
    const again = await both('/pay', 2, { method: 'POST', headers })
    expect(await Promise.all(again.map((response) => response.json()))).toEqual([{ run: 1 }, { run: 1 }])

    await both('/cached', 2)
    const cached = async () =>
      Promise.all((await both('/cached', 4)).map(async (response) => ((await response.json()) as any).made))
    const first = new Set(await cached())
    expect(first.size).toBe(1)
    expect((await send('two', '/changed', { method: 'POST' })).status).toBe(201)
    expect(first.has((await cached())[0])).toBe(false)
  })

  const ran = (message: string) => server.getLogs().filter((line) => line.message.includes(message)).length

  it('runs one tick of a job in one of two Workers', async () => {
    // Counted from today: a tick that is a week old is refused, since nobody knows then whether it ran.
    const today = Math.floor(Date.now() / 86_400_000) * 86_400_000
    const tick = (daysAgo: number) =>
      Promise.all(
        ['one', 'two'].map((name) =>
          server
            .getWorker(name)
            .scheduled({
              cron: '0 3 * * *',
              scheduledTime: new Date(today - daysAgo * 86_400_000 + 10_800_000),
            }),
        ),
      )
    await tick(2)
    await tick(2)
    await tick(1)
    await sleep(200)
    expect(ran('Nightly ran')).toBe(2)
  })

  it('queues one job for an id at a time', async () => {
    expect(statuses(await both('/work', 6, { method: 'POST' }))).toEqual(Array(6).fill(201))
    await vi.waitFor(() => expect(ran('Work ran')).toBe(1), 10_000)
    await sleep(1500)
    expect(ran('Work ran')).toBe(1)
    // The job is over, and the id is free.
    await both('/work', 2, { method: 'POST' })
    await vi.waitFor(() => expect(ran('Work ran')).toBe(2), 10_000)
  })

  it('takes a webhook once', async () => {
    const key = Buffer.from('0123456789abcdef0123456789abcdef')
    const time = String(Math.floor(Date.now() / 1000))
    const signature = createHmac('sha256', key).update(`msg_1.${time}.{}`).digest('base64')
    const headers = {
      'webhook-id': 'msg_1',
      'webhook-timestamp': time,
      'webhook-signature': `v1,${signature}`,
    }
    const bodies: string[] = []
    for (let i = 0; i < 4; i++) {
      const response = await send(i % 2 ? 'one' : 'two', '/hook', { method: 'POST', body: '{}', headers })
      expect(response.status).toBeLessThan(300)
      bodies.push(await response.text())
    }
    expect(bodies.filter((body) => body.includes('run'))).toHaveLength(1)
  })
})
