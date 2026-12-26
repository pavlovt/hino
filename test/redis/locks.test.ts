import { createHash } from 'node:crypto'
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import { Redis } from 'ioredis'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { Idempotent, idempotency, redisStore as keyStore } from '../../src/idempotency/index.js'
import { Controller, createApp, Injectable, type Input, Post } from '../../src/index.js'
import { LockHeldError, LockLostError, Locks, redisStore as lockStore, locks } from '../../src/lock/index.js'
import { listen } from '../../src/node/index.js'
import { Cron, redisLock, type ScheduleAdapter, Scheduler, schedule } from '../../src/schedule/index.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A connection to Redis that can stand still, or lose the answers to what Redis has done. */
async function brittle(target: URL) {
  let answers: 'pass' | 'lose' = 'pass'
  let still = false
  const pairs = new Set<[Socket, Socket]>()
  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 6379), target.hostname)
    const pair: [Socket, Socket] = [client, upstream]
    pairs.add(pair)
    if (still) client.pause()
    client.on('data', (data) => upstream.write(data))
    upstream.on('data', (data) => {
      if (answers === 'pass') return void client.write(data)
      // Redis has done it, and the client will never hear of it on this connection.
      answers = 'pass'
      client.destroy()
    })
    for (const socket of pair) {
      socket.on('error', () => {})
      socket.on('close', () => {
        pairs.delete(pair)
        for (const other of pair) other.destroy()
      })
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const redis = new Redis((server.address() as AddressInfo).port, '127.0.0.1', { maxRetriesPerRequest: null })
  redis.on('error', () => {})
  await redis.ping()
  return {
    redis,
    loseNextAnswer() {
      answers = 'lose'
    },
    standStill(on: boolean) {
      still = on
      for (const [client] of pairs) on ? client.pause() : client.resume()
    },
    async end() {
      redis.disconnect()
      for (const pair of pairs) for (const socket of pair) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

describe.skipIf(!url)('locks and idempotency keys, over Redis', () => {
  // Made lazily: without REDIS_URL nothing connects. Two, as two processes have.
  const clients: Redis[] = []
  const redis = (index = 0) => (clients[index] ??= new Redis(url!, { maxRetriesPerRequest: null }))
  const unique = `hino-test-${Date.now()}`
  afterAll(async () => {
    if (clients.length === 0) return
    const left = await redis().keys(`${unique}:*`)
    if (left.length > 0) await redis().del(...left)
    await Promise.all(clients.map((client) => client.quit()))
  })

  describe('a lock', () => {
    const instance = async (prefix: string, index = 0) =>
      (
        await createApp({
          plugins: [locks({ store: lockStore(redis(index), { prefix: `${unique}:${prefix}:` }) })],
          logger: false,
        })
      ).get(Locks)

    test('is extended and released by its owner alone, and ends by itself', async () => {
      const store = lockStore(redis(), { prefix: `${unique}:store:` })
      const first = await store.acquire('a', 'ada', 300)
      expect(first).toBeTypeOf('number')
      expect(await store.acquire('a', 'bob', 300)).toBeUndefined()
      expect(await store.extend('a', 'bob', 300)).toBe(false)
      expect(await store.release('a', 'bob')).toBe(false)
      // A command that is sent twice.
      expect(await store.acquire('a', 'ada', 300)).toBeTypeOf('number')
      expect(await store.extend('a', 'ada', 60_000)).toBe(true)
      expect(await redis().pttl(`${unique}:store:held:a`)).toBeGreaterThan(50_000)
      expect(await store.release('a', 'ada')).toBe(true)
      expect(await store.release('a', 'ada')).toBe(false)

      await store.acquire('a', 'ada', 100)
      await sleep(150)
      expect(await store.extend('a', 'ada', 1000)).toBe(false)
      expect(await store.acquire('a', 'bob', 1000)).toBeTypeOf('number')
      expect(await store.release('a', 'ada')).toBe(false)
      expect(await store.release('a', 'bob')).toBe(true)
    })

    test('has a fencing token that goes up, also when Redis has lost the last one', async () => {
      const store = lockStore(redis(), { prefix: `${unique}:fence:` })
      const fences: number[] = []
      for (let i = 0; i < 20; i++) fences.push((await store.acquire(`lock ${i}`, 'ada', 1000)) as number)
      await redis().del(`${unique}:fence:fence`)
      fences.push((await store.acquire('after', 'ada', 1000)) as number)
      // A counter that is ahead of the clock goes on from where it is.
      await redis().set(`${unique}:fence:fence`, '5000000000000000')
      fences.push((await store.acquire('ahead', 'ada', 1000)) as number)
      expect(fences.at(-1)).toBe(5_000_000_000_000_001)
      expect([...new Set(fences)].sort((a, b) => a - b)).toEqual(fences)
      expect(fences.every(Number.isSafeInteger)).toBe(true)
    })

    test('lets one of many callers in two instances work at a time', async () => {
      const both = [await instance('many', 0), await instance('many', 1)]
      let working = 0
      let most = 0
      let total = 0
      await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          both[i % 2]!.run(
            'counter',
            async () => {
              most = Math.max(most, ++working)
              const read = total
              await sleep(1)
              total = read + 1
              working--
            },
            { wait: 15_000 },
          ),
        ),
      )
      expect([most, total]).toEqual([1, 40])
    })

    test('is extended while the work runs, and is lost when another has it', async () => {
      const [one, two] = [await instance('long', 0), await instance('long', 1)]
      let signal: AbortSignal | undefined
      const long = one.run(
        'a',
        async (lock) => {
          signal = lock.signal
          await sleep(2500)
        },
        { lifetime: 1500 },
      )
      await sleep(2000)
      await expect(two.run('a', () => 'beside it')).rejects.toThrow(LockHeldError)
      expect(signal!.aborted).toBe(false)
      await long

      // As after a failover to a replica that had not heard of the lock.
      const lost = one.run(
        'a',
        async (lock) => {
          await redis(1).del(`${unique}:long:held:a`)
          const other = two.run('a', () => 'got it')
          await new Promise((resolve) => lock.signal.addEventListener('abort', resolve))
          expect(await other).toBe('got it')
        },
        { lifetime: 1500 },
      )
      await expect(lost).rejects.toThrow(LockLostError)
    })

    test('leaves nothing in Redis for a caller whose signal aborts, at whatever moment', async () => {
      const one = await instance('abort', 0)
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
      // While Redis is asked: the lock is taken there, and given back.
      for (let i = 0; i < 20; i++) expect(await abort(0, 0)).toBe('gone')
      expect(ran).toBe(0)
      // While another has it: out of the line, and the other keeps it.
      await one.run('a', async () => {
        expect(await Promise.all([1, 5, 20, 60, 120].map((ms) => abort(10_000, ms)))).toEqual(
          Array(5).fill('gone'),
        )
        expect(await redis().keys(`${unique}:abort:held:*`)).toHaveLength(1)
      })
      expect(ran).toBe(0)
      await redis().ping()
      expect(await redis().keys(`${unique}:abort:held:*`)).toEqual([])
    })

    test('of a job is held by the one instance that runs it', async () => {
      const ticks: Array<(scheduledFor: Date) => void> = []
      const adapter: ScheduleAdapter = {
        cron: (_expression, _options, tick) => {
          ticks.push(tick)
          return () => {}
        },
        interval: () => () => {},
        timeout: () => () => {},
      }
      let running = 0
      let most = 0
      let runs = 0
      @Injectable()
      class Jobs {
        @Cron('* * * * * *', { name: 'sync', lock: 'exclusive' })
        async sync() {
          runs++
          most = Math.max(most, ++running)
          await sleep(300)
          running--
        }
      }
      const apps = await Promise.all(
        [0, 1].map((i) =>
          createApp({
            plugins: [
              schedule({ adapter, lock: redisLock(redis(i), { prefix: `${unique}:tick:` }) }),
              locks({ store: lockStore(redis(i), { prefix: `${unique}:job:` }) }),
            ],
            providers: [Jobs],
            logger: false,
          }),
        ),
      )
      const start = Math.floor(Date.now() / 1000) * 1000
      for (let second = 0; second < 8; second++) {
        for (const tick of ticks) tick(new Date(start + second * 1000))
        await sleep(100)
      }
      await Promise.all(apps.map((app) => app.close()))
      expect(most).toBe(1)
      expect(runs).toBeGreaterThan(1)
      expect(runs).toBeLessThan(5)
      const jobs = apps.map((app) => app.get(Scheduler).jobs()[0]!)
      expect(jobs[0]!.runs + jobs[1]!.runs).toBe(runs)
      expect(await redis().keys(`${unique}:job:held:*`)).toEqual([])
    })

    test('is had when the answer that said so was lost', async () => {
      const connection = await brittle(new URL(url!))
      try {
        const own = new Locks(lockStore(connection.redis, { prefix: `${unique}:resent:` }), {} as never)
        connection.loseNextAnswer()
        expect(await own.run('a', () => 'done', { lifetime: 5000 })).toBe('done')
      } finally {
        await connection.end()
      }
    })
  })

  describe('an idempotency key', () => {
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
    const instance = (prefix: string, client = redis(), keep = 60_000) =>
      createApp({
        controllers: [PaymentController],
        plugins: [
          idempotency({
            caller: (c) => c.req.header('x-user'),
            store: keyStore(client, { prefix: `${unique}:${prefix}:` }),
            keep,
          }),
        ],
        logger: false,
      })
    const send = (key: string, extra: Record<string, string> = {}, body = '{"amount":5}') => ({
      method: 'POST',
      headers: { 'x-user': 'ada', 'idempotency-key': key, 'content-type': 'application/json', ...extra },
      body,
    })

    test('runs the handler once for many equal requests at one moment to two instances', async () => {
      const servers = await Promise.all(
        [0, 1].map(async (i) => listen(await instance('http', redis(i)), { port: 0, signals: false })),
      )
      const at = (i: number) => `http://127.0.0.1:${servers[i % 2]!.port}/payments`
      try {
        for (let round = 0; round < 5; round++) {
          runs = 0
          const all = await Promise.all(
            Array.from({ length: 100 }, async (_, i) => {
              const response = await fetch(at(i), send(`round ${round}`.replace(' ', '-'), { 'x-slow': '1' }))
              return { status: response.status, body: await response.json() }
            }),
          )
          expect(runs).toBe(1)
          expect(all.filter(({ status }) => status === 201).length).toBeGreaterThanOrEqual(1)
          expect(all.every(({ status }) => status === 201 || status === 409)).toBe(true)
          for (const i of [0, 1]) {
            const repeat = await fetch(at(i), send(`round-${round}`, { 'x-slow': '1' }))
            expect([repeat.status, await repeat.json()]).toEqual([201, { run: 1 }])
          }
          expect((await fetch(at(1), send(`round-${round}`, {}, '{"amount":6}'))).status).toBe(422)
        }
      } finally {
        await Promise.all(servers.map((server) => server.close()))
      }
    })

    test('two callers with one key do not meet, and a response has an end', async () => {
      runs = 0
      const app = await instance('callers')
      expect(await (await app.request('/payments', send('k'))).json()).toEqual({ run: 1 })
      expect(await (await app.request('/payments', send('k', { 'x-user': 'bob' }))).json()).toEqual({
        run: 2,
      })
      expect(await (await app.request('/payments', send('k'))).json()).toEqual({ run: 1 })
      // The name that the guide gives, for one who frees a key by hand.
      const name = `${unique}:callers:${createHash('sha256').update('ada').digest('hex')}:k`
      const left = await redis().pttl(name)
      expect(left).toBeGreaterThan(50_000)
      expect(left).toBeLessThanOrEqual(60_000)
      expect(await redis().del(name)).toBe(1)
      expect(await (await app.request('/payments', send('k'))).json()).toEqual({ run: 3 })
    })

    test('is given to one owner, who may ask again', async () => {
      const store = keyStore(redis(), { prefix: `${unique}:store:` })
      const record = { request: 'f', response: 'é 1' }
      expect(await store.claim('k', 'a', 'f', 5000)).toBeUndefined()
      expect(await store.claim('k', 'a', 'f', 5000)).toBeUndefined()
      expect(await store.claim('k', 'b', 'g', 5000)).toEqual({ request: 'f' })
      await store.release('k', 'b')
      expect(await store.keep('k', 'b', record, 5000)).toBe(false)
      expect(await store.keep('k', 'a', record, 5000)).toBe(true)
      expect(await store.keep('k', 'a', record, 5000)).toBe(true)
      await store.release('k', 'a')
      expect(await store.claim('k', 'a', 'f', 5000)).toEqual(record)
      // Lost while the first request ran: the response is put back.
      await redis().del(`${unique}:store:k`)
      expect(await store.keep('k', 'a', record, 5000)).toBe(true)
      expect(await store.claim('k', 'b', 'f', 5000)).toEqual(record)
      await store.claim('free', 'a', 'f', 5000)
      expect(await redis().pttl(`${unique}:store:free`)).toBeGreaterThan(4000)
      await store.release('free', 'a')
      expect(await store.claim('free', 'b', 'f', 5000)).toBeUndefined()
    })

    test('is taken by the request whose answer from Redis was lost', async () => {
      runs = 0
      const connection = await brittle(new URL(url!))
      try {
        const app = await instance('resent', connection.redis)
        connection.loseNextAnswer()
        expect((await app.request('/payments', send('k'))).status).toBe(201)
        expect((await app.request('/payments', send('k'))).status).toBe(201)
        expect(runs).toBe(1)
      } finally {
        await connection.end()
      }
    })

    test('does not run without an answer from Redis, and is free once Redis is back', async () => {
      runs = 0
      const connection = await brittle(new URL(url!))
      try {
        const app = await instance('still', connection.redis)
        connection.standStill(true)
        expect((await app.request('/payments', send('k'))).status).toBe(503)
        expect(runs).toBe(0)
        connection.standStill(false)
        await vi.waitFor(async () => expect((await app.request('/payments', send('k'))).status).toBe(201))
        expect(runs).toBe(1)
      } finally {
        await connection.end()
      }
    })
  })
})
