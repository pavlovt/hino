// Cron Triggers and Cloudflare Queues without workerd: what is refused, and what goes wrong.
import { Cron as Croner } from 'croner'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  type CronEvent,
  cloudflareQueues,
  createWorker,
  cronTriggers,
  type QueueMessage,
} from '../../src/cloudflare/index.js'
import { type AppOptions, createApp, Injectable } from '../../src/index.js'
import { type LockStore, memoryStore } from '../../src/lock/index.js'
import type { Logger } from '../../src/logger.js'
import { mail, memoryMail } from '../../src/mail/index.js'
import {
  Consume,
  createQueue,
  type QueueAdapter,
  Queues,
  queues,
  UnrecoverableJobError,
} from '../../src/queue/index.js'
import { Cron, type CronOptions, Interval, schedule } from '../../src/schedule/index.js'

const appWith = (expression: string, options: CronOptions = {}) => {
  @Injectable()
  class Jobs {
    @Cron(expression, options)
    run() {}
  }
  return createApp({ serve: false, logger: false, providers: [Jobs], plugins: [schedule()] })
}
const triggersOf = async (expression: string, options?: CronOptions) =>
  cronTriggers(await appWith(expression, options))

describe('cronTriggers()', () => {
  it.each([
    '*/5 * * * *',
    '0,30 9-17 * * mon-fri',
    '0 9-17/2 * JAN,jul *',
    '59 23 LW * *',
    '0 0 L * *',
    '0 18 * * friL',
    '0 0 * * sun,wed',
    '0 0 * * fri#2',
    '0 0 15W * *',
    '*/59 */23 */30 */11 *',
    '0 0 * * */6',
  ])('has %s', async (expression) => {
    expect(await triggersOf(expression)).toEqual([expression])
  })

  it.each([
    ['0 9 * * 1-5', /1 for Sunday.*mon-fri/],
    ['0 9 * * 0', /1 for Sunday/],
    ['0 9 * * mon-sun', /sun,mon-sat/],
    ['0 0 1 * mon', /Make two jobs/],
    ['*/10 * * * * *', /five fields/],
    ['@daily', /five fields/],
    ['0 0 31W * *', /month without that day/],
    ['0 0 1W,15 * *', /'1w' has to stand alone/],
    ['0 0 * * friL,mon', /'fril' has to stand alone/],
    ['0 0 1,* * *', /'\*' has to stand alone/],
    ['0 0 * * fri#6', /'fri#6' is not written the same way/],
    ['0 0 * * 6#2', /1 for Sunday/],
    ['*/99 * * * *', /the step of '\*\/99' is not from 1 to 59/],
    ['*/60 * * * *', /not from 1 to 59/],
    ['0 9-17/24 * * *', /not from 1 to 23/],
    ['0 0 * * */7', /not from 1 to 6/],
    ['0 0 ? * *', /not written the same way/],
    ['5/15 * * * *', /not written the same way/],
    ['60 * * * *', /not written the same way/],
    ['0 0 0 * *', /not written the same way/],
    ['0 22-2 * * *', /backwards/],
  ])('refuses %s', async (expression, message) => {
    await expect(triggersOf(expression)).rejects.toThrow(message)
  })

  // The other side is Cloudflare's own parser, `contains_date` in https://github.com/cloudflare/saffron.
  const last = (date: Date) =>
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  const isWeekday = (date: Date) => date.getUTCDay() > 0 && date.getUTCDay() < 6
  const lastWeekday = (date: Date) =>
    isWeekday(date)
      ? date.getUTCDate() === last(date) || (date.getUTCDay() === 5 && last(date) - date.getUTCDate() < 3)
      : false
  const nearest = (wanted: number) => (date: Date) => {
    const [day, weekday] = [date.getUTCDate(), date.getUTCDay()]
    return (
      (isWeekday(date) && day === wanted) ||
      (weekday === 1 && day - 1 === wanted) ||
      (weekday === 1 && day === 3 && wanted === 1) ||
      (weekday === 5 && day + 1 === wanted) ||
      (weekday === 5 && day + 2 === wanted && wanted === last(date))
    )
  }
  it.each<[string, (date: Date) => boolean]>([
    ['0 0 L * *', (date) => date.getUTCDate() === last(date)],
    ['0 0 LW * *', lastWeekday],
    ['0 0 * * friL', (date) => date.getUTCDay() === 5 && date.getUTCDate() + 7 > last(date)],
    ...[1, 2, 5].map((nth): [string, (date: Date) => boolean] => [
      `0 0 * * fri#${nth}`,
      (date) => date.getUTCDay() === 5 && Math.ceil(date.getUTCDate() / 7) === nth,
    ]),
    ...Array.from({ length: 28 }, (_, day): [string, (date: Date) => boolean] => [
      `0 0 ${day + 1}W * *`,
      nearest(day + 1),
    ]),
  ])('has the same days on Node and on Cloudflare for %s', async (expression, onCloudflare) => {
    expect(await triggersOf(expression)).toEqual([expression])
    // 28 years have every month with every first weekday, and leap years.
    const expected: string[] = []
    for (let time = Date.UTC(2026, 0, 1); time < Date.UTC(2054, 0, 1); time += 86_400_000) {
      if (onCloudflare(new Date(time))) expected.push(new Date(time).toISOString())
    }
    const node = new Croner(expression, { timezone: 'UTC', paused: true })
      .nextRuns(expected.length, new Date('2025-12-31T23:59:59Z'))
      .map((date) => date.toISOString())
    expect(node).toEqual(expected)
  })

  it('refuses a time zone, unless it is UTC', async () => {
    await expect(triggersOf('0 3 * * *', { timezone: 'Europe/Sofia' })).rejects.toThrow('in UTC')
    expect(await triggersOf('0 3 * * *', { timezone: 'UTC' })).toEqual(['0 3 * * *'])
  })

  it('has each once, and leaves out what is no @Cron()', async () => {
    @Injectable()
    class Jobs {
      @Cron('0 3  * * *')
      a() {}
      @Cron('0 3 * * *')
      b() {}
      @Cron('*/5 * * * *')
      c() {}
      @Interval(1000)
      d() {}
    }
    const app = await createApp({ serve: false, logger: false, providers: [Jobs], plugins: [schedule()] })
    expect(cronTriggers(app)).toEqual(['*/5 * * * *', '0 3 * * *'])
    expect(cronTriggers(await createApp({ logger: false }))).toEqual([])
  })
})

const env = {} as Cloudflare.Env
const ctx = { waitUntil() {} }
const event = (cron: string): CronEvent => ({ cron, scheduledTime: Date.now(), noRetry: vi.fn() })

describe('scheduled()', () => {
  it('refuses at boot what Cloudflare would run at another time', async () => {
    @Injectable()
    class Jobs {
      @Cron('0 9 * * 1-5')
      run() {}
    }
    const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule()] })
    const cron = event('0 9 * * 1-5')
    await expect(worker.scheduled(cron, env, ctx)).rejects.toThrow('1 for Sunday')
    // Cloudflare may call again: no job has run.
    expect(cron.noRetry).not.toHaveBeenCalled()
  })

  it('runs each job of an expression once when one of them fails', async () => {
    const ran: string[] = []
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *')
      fails() {
        ran.push('fails')
        throw new Error('No')
      }
      @Cron('0 3 * * *')
      works() {
        ran.push('works')
      }
    }
    const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule()] })
    const cron = event('0 3 * * *')
    await expect(worker.scheduled(cron, env, ctx)).rejects.toThrow(/jobs failed: Jobs\.fails$/)
    expect(ran.sort()).toEqual(['fails', 'works'])
    expect(cron.noRetry).toHaveBeenCalledOnce()
  })

  it('does not run a job whose lock cannot be taken, and says that it failed', async () => {
    const run = vi.fn()
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      locked() {
        run()
      }
    }
    const lock = { acquire: () => Promise.reject(new Error('down')) }
    const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule({ lock })] })
    await expect(worker.scheduled(event('0 3 * * *'), env, ctx)).rejects.toThrow('jobs failed: Jobs.locked')
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['0 3 * * mon-fri', '0 3 * * 2-6'],
    ['0 3 * jan,JUL sun,wed', '0 3 * 1,7 1,4'],
    ['0 3 * * fri#2', '0 3 * * 6#2'],
    ['0 3 * * friL', '0 3 * * 6L'],
    ['0 3 * * mon-fri/2', '0 3 * * 2-6/2'],
  ])('knows %s when Cloudflare calls it %s', async (written, called) => {
    const run = vi.fn()
    @Injectable()
    class Jobs {
      @Cron(written)
      job() {
        run()
      }
    }
    const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule()] })
    await worker.scheduled(event(called), env, ctx)
    await worker.scheduled(event(written), env, ctx)
    expect(run).toHaveBeenCalledTimes(2)
    await expect(worker.scheduled(event('0 3 * * 1-5'), env, ctx)).rejects.toThrow('no @Cron() has')
  })

  it('skips a job that still runs, until Cloudflare must have ended it', async () => {
    let runs = 0
    @Injectable()
    class Jobs {
      @Cron('* * * * *')
      run() {
        runs++
        return new Promise(() => {})
      }
    }
    const worker = createWorker({ logger: false, providers: [Jobs], plugins: [schedule()] })
    const now = vi.spyOn(Date, 'now')
    try {
      void worker.scheduled(event('* * * * *'), env, ctx)
      await vi.waitFor(() => expect(runs).toBe(1))
      await worker.scheduled(event('* * * * *'), env, ctx)
      expect(runs).toBe(1)
      now.mockReturnValue(performance.timeOrigin + performance.now() + 16 * 60_000)
      void worker.scheduled(event('* * * * *'), env, ctx)
      await vi.waitFor(() => expect(runs).toBe(2))
    } finally {
      now.mockRestore()
    }
  })

  it('says so when the app has no jobs', async () => {
    const worker = createWorker({ logger: false })
    await expect(worker.scheduled(event('* * * * *'), env, ctx)).rejects.toThrow('schedule()')
  })
})

const Work = createQueue<unknown>('work')

function memoryLogger() {
  const lines: string[] = []
  const none = () => {}
  const logger = { debug: none, info: none, warn: none, error: (text: string) => void lines.push(text) }
  return { ...logger, child: () => logger, errors: () => lines } as unknown as Logger & {
    errors(): string[]
  }
}

function setup({ ids = false, ...options }: Partial<Parameters<typeof cloudflareQueues>[1]> = {}) {
  const sent: Array<{ body: any; options: any }> = []
  const binding = {
    send: vi.fn(async (body: unknown, options?: unknown) => {
      sent.push({ body: JSON.parse(JSON.stringify(body)), options })
    }),
  }
  const adapter = cloudflareQueues({ work: binding, 'hinojs.mail': binding }, { ids, ...options })
  return { adapter, binding, sent }
}

const start = (adapter: QueueAdapter, options: AppOptions = {}) =>
  createApp({ logger: false, ...options, plugins: [queues({ adapter }), ...(options.plugins ?? [])] })

const message = (body: unknown, attempts = 1) =>
  ({ id: 'm', body, attempts, ack: vi.fn(), retry: vi.fn() }) satisfies QueueMessage

const batchOf = (...messages: QueueMessage[]) => ({ queue: 'jobs', messages, retryAll: vi.fn() })

describe('cloudflareQueues()', () => {
  it('refuses in add() what the service would not do', async () => {
    const { adapter, sent } = setup()
    const app = await start(adapter)
    const add = (options?: object, payload: unknown = {}, queue = Work) =>
      app.get(Queues).add(queue, payload, options)
    await expect(add({ delay: 86_400_001 })).rejects.toThrow('24 hours at most')
    await expect(add({ attempts: 5 })).rejects.toThrow('`max_retries` of the consumer to 4')
    await expect(add({ attempts: 3, backoff: 50_000_000 })).rejects.toThrow('last attempt')
    await expect(add({}, 'x'.repeat(128_000))).rejects.toThrow('Cloudflare takes 128000')
    await expect(add({}, {}, createQueue('other'))).rejects.toThrow('queue other has no binding')
    expect(sent).toEqual([])
    await add({ delay: 1_200, attempts: 4 })
    expect(sent[0]).toMatchObject({
      body: { queue: 'work', attempts: 4 },
      options: { delaySeconds: 2, contentType: 'json' },
    })
    await app.close()
  })

  it('has to be told what an id is worth', () => {
    expect(() => cloudflareQueues({}, {} as never)).toThrow('cloudflareQueues({ ids }) is missing')
  })

  it('refuses at boot a queue whose jobs have more attempts than the consumer', async () => {
    const plugins = [mail({ from: 'a@example.com', transport: memoryMail() })]
    await expect(start(setup().adapter, { plugins, serve: false })).resolves.toBeDefined()
    const worker = createWorker({
      logger: false,
      plugins: [queues({ adapter: setup().adapter }), ...plugins],
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const waits: unknown[] = []
    for (const attempts of [1, 3, 50]) {
      const batch = batchOf(message({}, 1), message({}, attempts))
      await worker.queue(batch, env, ctx)
      expect(batch.retryAll).toHaveBeenCalledOnce()
      waits.push(batch.retryAll.mock.calls[0]![0])
    }
    expect(waits).toEqual([{ delaySeconds: 60 }, { delaySeconds: 240 }, { delaySeconds: 3_600 }])
    expect(String(logged.mock.calls[0]![1])).toContain('queue hinojs.mail has 8 attempts')
    logged.mockRestore()
  })

  it('takes an id once, and gives it back when the job could not be sent or is over', async () => {
    const { adapter, binding, sent } = setup({ ids: memoryStore() })
    const app = await start(adapter)
    const add = () => app.get(Queues).add(Work, {}, { id: 'one' })
    binding.send.mockRejectedValueOnce(new Error('Too Many Requests'))
    await expect(add()).rejects.toThrow('Too Many Requests')
    await add()
    await add()
    expect(sent).toHaveLength(1)
    await adapter.consume('work', { concurrency: 1 }, async () => {})
    const job = message(sent[0]!.body)
    await adapter.receive!(batchOf(job))
    expect(job.ack).toHaveBeenCalledOnce()
    await add()
    expect(sent).toHaveLength(2)
    await app.close()
  })

  it('ends a job when the store of the ids is down', async () => {
    const ids: LockStore = { ...memoryStore(), release: () => Promise.reject(new Error('down')) }
    const { adapter, sent } = setup({ ids })
    const app = await start(adapter)
    await app.get(Queues).add(Work, {}, { id: 'one' })
    await adapter.consume('work', { concurrency: 1 }, async () => {})
    const job = message(sent[0]!.body)
    await adapter.receive!(batchOf(job))
    expect(job.ack).toHaveBeenCalledOnce()
    await app.close()
  })

  it('answers for each message, and runs as many at once as `concurrency` says', async () => {
    const { adapter, sent } = setup()
    let running = 0
    let most = 0
    const Numbers = createQueue('work', z.number(), { attempts: 2, backoff: 5_000 })
    @Injectable()
    class Consumer {
      @Consume(Numbers, { concurrency: 2 })
      async run(value: number) {
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        if (value === 2) throw new Error('two')
      }
    }
    const app = await start(adapter, { providers: [Consumer], serve: false })
    for (const value of [1, 2, 3]) await app.get(Queues).add(Numbers, value)
    const messages = sent.map(({ body }) => message(body))
    messages.push(message({ ...sent[0]!.body, payload: 'no number' }), message(sent[1]!.body, 2))
    const worker = createWorker({ logger: false, providers: [Consumer], plugins: [queues({ adapter })] })
    await worker.queue(batchOf(...messages), env, ctx)
    expect(most).toBe(2)
    expect(messages.map(({ ack }) => ack.mock.calls.length)).toEqual([1, 0, 1, 1, 1])
    expect(messages[1]!.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 5 })
  })

  it.each([
    ['one attempt', { attempts: 1 }, new Error('No')],
    ['an error that ends it', { attempts: 3 }, new UnrecoverableJobError('No')],
  ])('never runs a job again that failed for good, with %s', async (_, options, error) => {
    const failed = { send: vi.fn(async (_body: unknown) => {}) }
    const { adapter, sent } = setup({ failed })
    const logger = memoryLogger()
    const app = await start(adapter, { logger })
    await app.get(Queues).add(Work, { a: 1 }, { id: 'one', ...options })
    const handler = vi.fn(() => Promise.reject(error))
    await adapter.consume('work', { concurrency: 1 }, handler)
    const [lost, kept] = [message(sent[0]!.body), message(sent[0]!.body)]
    failed.send.mockRejectedValueOnce(new Error('down'))
    await adapter.receive!(batchOf(lost))
    expect(handler).toHaveBeenCalledOnce()
    expect(lost.ack).toHaveBeenCalledOnce()
    expect(lost.retry).not.toHaveBeenCalled()
    expect(logger.errors()).toEqual([
      'A failed job could not be put into the queue for failed jobs, and is lost',
    ])
    await adapter.receive!(batchOf(kept))
    expect(kept.ack).toHaveBeenCalledOnce()
    expect(failed.send.mock.calls[1]![0]).toEqual({
      job: { queue: 'work', id: 'one', payload: { a: 1 }, attempt: 1, attempts: options.attempts },
      error: `${error.name}: No`,
    })
    await app.close()
  })

  it('shortens the error of a failed job until both fit', async () => {
    const failed = { send: vi.fn(async (_body: unknown) => {}) }
    const { adapter, sent } = setup({ failed })
    const app = await start(adapter)
    await adapter.consume('work', { concurrency: 1 }, () => Promise.reject(new Error('\u0416'.repeat(300))))
    const size = (body: unknown) => Buffer.byteLength(JSON.stringify(body))
    await app.get(Queues).add(Work, '')
    const room = 127_900 - size(sent[0]!.body)
    for (const length of [room - 150, room]) await app.get(Queues).add(Work, 'x'.repeat(length))
    expect(size(sent[2]!.body)).toBe(127_900)
    await adapter.receive!(batchOf(...sent.map(({ body }) => message(body))))
    const copies = failed.send.mock.calls.map(
      ([copy]) => copy as { job: { payload: string }; error?: string },
    )
    expect(copies.map(({ job }) => job.payload.length)).toEqual([0, room - 150, room])
    expect(copies.map(({ error }) => error?.length)).toEqual([200, expect.any(Number), undefined])
    expect(copies[1]!.error!.length).toBeLessThan(200)
    for (const copy of copies) expect(size(copy)).toBeLessThanOrEqual(127_900)
    await app.close()
  })

  it('runs a job that comes once more than it has attempts, and ends it', async () => {
    const { adapter, sent } = setup()
    const app = await start(adapter)
    await app.get(Queues).add(Work, {}, { attempts: 1 })
    const handler = vi.fn(() => Promise.reject(new Error('No')))
    await adapter.consume('work', { concurrency: 1 }, handler)
    const job = message(sent[0]!.body, 2)
    await adapter.receive!(batchOf(job))
    expect(handler).toHaveBeenCalledOnce()
    expect(job.ack).toHaveBeenCalledOnce()
    expect(job.retry).not.toHaveBeenCalled()
    await app.close()
  })

  it('gives the id back after the last delivery, and after `idTtl` when it saw none', async () => {
    const ids = memoryStore()
    const acquire = vi.spyOn(ids, 'acquire')
    const { adapter, sent } = setup({ ids })
    const logger = memoryLogger()
    const app = await start(adapter, { logger })
    const add = () => app.get(Queues).add(Work, {}, { id: 'one', delay: 5_000 })
    await add()
    expect(acquire.mock.calls[0]![2]).toBe(4 * 86_400_000 + 5_000)
    // Nothing consumes it here.
    await adapter.receive!(batchOf(message(sent[0]!.body, 3)))
    await add()
    expect(sent).toHaveLength(1)
    const last = message(sent[0]!.body, 4)
    await adapter.receive!(batchOf(last))
    expect(last.retry).toHaveBeenCalledOnce()
    expect(logger.errors()).toContain(
      'A message had its last delivery, and Cloudflare drops it or has a dead letter queue',
    )
    await add()
    expect(sent).toHaveLength(2)
    await app.close()

    const short = setup({ ids: memoryStore(), idTtl: 20 })
    const other = await start(short.adapter)
    const addShort = () => other.get(Queues).add(Work, {}, { id: 'one' })
    await addShort()
    await vi.waitFor(async () => {
      await addShort()
      expect(short.sent).toHaveLength(2)
    })
    await other.close()
    expect(() => setup({ idTtl: 0 })).toThrow('cloudflareQueues({ idTtl })')
  })

  it('cuts off a job that hangs, and has those behind it come again before it', async () => {
    const failed = { send: vi.fn(async (_body: unknown) => {}) }
    const { adapter, sent } = setup({ failed })
    const logger = memoryLogger()
    const app = await start(adapter, { logger })
    for (const name of ['hangs', 'waits']) await app.get(Queues).add(Work, name)
    const ran: unknown[] = []
    await adapter.consume('work', { concurrency: 1 }, ({ payload }) => {
      ran.push(payload)
      return new Promise(() => {})
    })
    vi.useFakeTimers()
    try {
      const [hangs, waits] = sent.map(({ body }) => message(body))
      const received = adapter.receive!(batchOf(hangs!, waits!))
      await vi.advanceTimersByTimeAsync(14 * 60_000)
      await received
      expect(ran).toEqual(['hangs'])
      expect(hangs!.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 60 })
      expect(waits!.retry).toHaveBeenCalledExactlyOnceWith(undefined)
      expect(logger.errors()).toEqual([
        'The job still ran after 14 minutes, when Cloudflare ends a batch',
        'Jobs had no time to begin, because others of their batch took it, and come again',
      ])
      // With no delivery left it has failed.
      const last = message(sent[0]!.body, 4)
      const again = adapter.receive!(batchOf(last))
      await vi.advanceTimersByTimeAsync(14 * 60_000)
      await again
      expect(last.ack).toHaveBeenCalledOnce()
      expect(failed.send).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    await app.close()
  })

  it('leaves a job that nothing consumes here', async () => {
    const { adapter, sent } = setup()
    const app = await start(adapter)
    await app.get(Queues).add(Work, {})
    const job = message(sent[0]!.body)
    await adapter.receive!(batchOf(job))
    expect(job.retry).toHaveBeenCalledOnce()
    expect(job.ack).not.toHaveBeenCalled()
    await app.close()
  })
})
