import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type App, createApp, Injectable, type LogFields, Logger } from '../../src/index.js'
import {
  Cron,
  type LockAdapter,
  memoryLock,
  redisLock,
  type ScheduleAdapter,
  Scheduler,
  schedule,
} from '../../src/schedule/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug(message: string, fields?: LogFields) {
    this.entries.push({ level: 'debug', message, fields })
  }
  info() {}
  warn(message: string, fields?: LogFields) {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields) {
    this.entries.push({ level: 'error', message, fields })
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00.500Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

/** A schedule driven by hand: `ticks[n](scheduledFor)` is one tick of the nth cron job. */
function manualAdapter() {
  const ticks: Array<(scheduledFor?: Date) => void> = []
  const adapter: ScheduleAdapter = {
    cron(_expression, _options, tick) {
      ticks.push(tick)
      return () => {}
    },
    interval: () => () => {},
    timeout: () => () => {},
  }
  return { adapter, ticks }
}

const info = (app: App, name = 'Jobs.report') =>
  app
    .get(Scheduler)
    .jobs()
    .find((job) => job.name === name)!

describe('a cron job with a lock', () => {
  test('two apps that share a lock run each tick once', async () => {
    const runs: string[] = []
    const instance = (name: string, lock: LockAdapter | undefined) => {
      @Injectable()
      class Jobs {
        @Cron('* * * * * *', { lock: true })
        report() {
          runs.push(name)
        }

        @Cron('* * * * * *')
        heartbeat() {
          runs.push(`${name} heartbeat`)
        }
      }
      return createApp({ plugins: [schedule(lock ? { lock } : {})], providers: [Jobs], logger: false })
    }
    const lock = memoryLock()
    const a = await instance('a', lock)
    const b = await instance('b', lock)

    await vi.advanceTimersByTimeAsync(3100)
    // Three ticks, each run by one of the two. The job without a lock ran on both.
    expect(runs.filter((run) => run === 'a' || run === 'b')).toHaveLength(3)
    expect(runs.filter((run) => run.endsWith('heartbeat'))).toHaveLength(6)
    expect(info(a).runs + info(b).runs).toBe(3)
    expect(info(a).elsewhere + info(b).elsewhere).toBe(3)
    expect(info(a).skipped + info(b).skipped).toBe(0)
    await a.close()
    await b.close()

    // Each with a lock of its own, as two processes without a shared one: both run every tick.
    runs.length = 0
    const c = await instance('c', memoryLock())
    const d = await instance('d', memoryLock())
    await vi.advanceTimersByTimeAsync(2000)
    expect(runs.filter((run) => run === 'c')).toHaveLength(2)
    expect(runs.filter((run) => run === 'd')).toHaveLength(2)
    await c.close()
    await d.close()
  })

  test('the lock is named by the job and the moment of the schedule, not by when the timer ran', async () => {
    const taken: Array<[string, number]> = []
    const lock: LockAdapter = {
      acquire(name, ttl) {
        taken.push([name, ttl])
        return !taken.slice(0, -1).some(([earlier]) => earlier === name)
      },
    }
    let runs = 0
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true, name: 'nightly' })
      report() {
        runs++
      }
    }
    const one = manualAdapter()
    const two = manualAdapter()
    const a = await createApp({
      plugins: [schedule({ adapter: one.adapter, lock })],
      providers: [Jobs],
      logger: false,
    })
    const b = await createApp({
      plugins: [schedule({ adapter: two.adapter, lock })],
      providers: [Jobs],
      logger: false,
    })

    // The second instance is 700 ms late, and still asks for the same tick.
    const due = new Date('2026-01-01T03:00:00.000Z')
    vi.setSystemTime(new Date('2026-01-01T03:00:00.004Z'))
    one.ticks[0]!(due)
    await vi.advanceTimersByTimeAsync(700)
    two.ticks[0]!(due)
    await vi.advanceTimersByTimeAsync(0)
    expect(taken).toEqual([
      ['nightly@2026-01-01T03:00:00.000Z', 60_000],
      ['nightly@2026-01-01T03:00:00.000Z', 60_000],
    ])
    expect(runs).toBe(1)

    // An adapter that does not say the moment: the time of the call, rounded to a second.
    vi.setSystemTime(new Date('2026-01-02T03:00:00.020Z'))
    one.ticks[0]!()
    vi.setSystemTime(new Date('2026-01-02T02:59:59.960Z')) // a clock that is a little behind
    two.ticks[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(taken.slice(2).map(([name]) => name)).toEqual([
      'nightly@2026-01-02T03:00:00.000Z',
      'nightly@2026-01-02T03:00:00.000Z',
    ])
    expect(runs).toBe(2)
    await a.close()
    await b.close()
  })

  test('the default adapter passes the moment of the schedule, also when the timer is late', async () => {
    const taken: string[] = []
    const lock: LockAdapter = {
      acquire(name) {
        taken.push(name)
        return true
      },
    }
    @Injectable()
    class Jobs {
      @Cron('*/2 * * * * *', { lock: true })
      report() {}
    }
    const app = await createApp({ plugins: [schedule({ lock })], providers: [Jobs], logger: false })
    await vi.advanceTimersByTimeAsync(4600)
    expect(taken).toEqual(['Jobs.report@2026-01-01T00:00:02.000Z', 'Jobs.report@2026-01-01T00:00:04.000Z'])
    await app.close()
  })

  test('a lock that cannot be asked: the job is not run, and the error is logged', async () => {
    const logger = new MemoryLogger()
    let fail = true
    const lock: LockAdapter = {
      async acquire() {
        if (fail) throw new Error('redis is down')
        return true
      },
    }
    let runs = 0
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      report() {
        runs++
      }
    }
    const { adapter, ticks } = manualAdapter()
    const app = await createApp({ plugins: [schedule({ adapter, lock })], providers: [Jobs], logger })

    ticks[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(runs).toBe(0)
    expect(info(app)).toMatchObject({ runs: 0, elsewhere: 0, lastError: new Error('redis is down') })
    expect(logger.entries).toEqual([
      {
        level: 'error',
        message: 'Scheduled job not run: the lock could not be taken',
        fields: { job: 'Jobs.report', error: new Error('redis is down') },
      },
    ])

    // The next tick asks again.
    fail = false
    vi.setSystemTime(new Date('2026-01-02T03:00:00.000Z'))
    ticks[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(info(app)).toMatchObject({ runs: 1, lastError: undefined })

    // By hand, the job runs without the lock.
    fail = true
    await app.get(Scheduler).run('Jobs.report')
    expect(runs).toBe(2)
    await app.close()
  })

  test('close waits for a lock that is being asked, and for the run after it', async () => {
    let answer!: (taken: boolean) => void
    const lock: LockAdapter = { acquire: () => new Promise<boolean>((resolve) => (answer = resolve)) }
    const steps: string[] = []
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      async report() {
        steps.push('run')
      }
    }
    const { adapter, ticks } = manualAdapter()
    const app = await createApp({ plugins: [schedule({ adapter, lock })], providers: [Jobs], logger: false })
    ticks[0]!()
    // A second tick while the first still waits for the lock counts as an overlap.
    ticks[0]!()
    expect(info(app)).toMatchObject({ running: true, skipped: 1 })
    const closed = app.close().then(() => steps.push('closed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(steps).toEqual([])
    answer(true)
    await closed
    expect(steps).toEqual(['run', 'closed'])
  })

  test('a lock that does not answer is given ten seconds, then the tick is not run', async () => {
    const logger = new MemoryLogger()
    const lock: LockAdapter = { acquire: () => new Promise<boolean>(() => {}) }
    let runs = 0
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      report() {
        runs++
      }
    }
    const { adapter, ticks } = manualAdapter()
    const app = await createApp({ plugins: [schedule({ adapter, lock })], providers: [Jobs], logger })
    ticks[0]!()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(info(app).running).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(info(app)).toMatchObject({ running: false, runs: 0 })
    expect(logger.entries.at(-1)).toMatchObject({
      level: 'error',
      fields: { error: new Error('The lock did not answer in 10 seconds') },
    })
    expect(runs).toBe(0)
    await app.close()
  })

  test('without a shared lock the app says so once at boot, and only when a job asks for one', async () => {
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      report() {}
    }
    @Injectable()
    class Plain {
      @Cron('0 3 * * *')
      report() {}
    }
    const boot = async (providers: [new () => object], lock?: LockAdapter) => {
      const logger = new MemoryLogger()
      const { adapter } = manualAdapter()
      const app = await createApp({
        plugins: [schedule({ adapter, ...(lock ? { lock } : {}) })],
        providers,
        logger,
      })
      await app.close()
      return logger.entries
    }
    expect(await boot([Jobs])).toEqual([
      {
        level: 'warn',
        message: expect.stringContaining('use the lock in memory, which this process alone sees'),
        fields: { jobs: ['Jobs.report'] },
      },
    ])
    expect(await boot([Jobs], memoryLock())).toEqual([])
    expect(await boot([Plain])).toEqual([])
  })

  test('memoryLock gives a name to one caller until its time is over', () => {
    const lock = memoryLock()
    expect(lock.acquire('a', 1000)).toBe(true)
    expect(lock.acquire('a', 1000)).toBe(false)
    expect(lock.acquire('b', 1000)).toBe(true)
    vi.advanceTimersByTime(999)
    expect(lock.acquire('a', 1000)).toBe(false)
    vi.advanceTimersByTime(1)
    expect(lock.acquire('a', 1000)).toBe(true)
  })

  test('redisLock asks Redis to set the key only when it is not there', async () => {
    const calls: unknown[][] = []
    const keys = new Set<string>()
    const redis = {
      async set(...args: [string, string, 'PX', number, 'NX']) {
        calls.push(args)
        if (keys.has(args[0])) return null
        keys.add(args[0])
        return 'OK'
      },
    }
    const lock = redisLock(redis)
    expect(await lock.acquire('nightly@x', 60_000)).toBe(true)
    expect(await lock.acquire('nightly@x', 60_000)).toBe(false)
    expect(calls[0]).toEqual(['hino:lock:nightly@x', '1', 'PX', 60_000, 'NX'])
    expect(await redisLock(redis, { prefix: 'shop:' }).acquire('nightly@x', 5)).toBe(true)
    expect(calls[2]).toEqual(['shop:nightly@x', '1', 'PX', 5, 'NX'])
  })
})
