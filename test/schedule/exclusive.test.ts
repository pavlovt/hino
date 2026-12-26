import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type App, createApp, Injectable, type LogFields } from '../../src/index.js'
import {
  type HeldLock,
  LockAbortedError,
  LockHeldError,
  LockLostError,
  type LockStore,
  locks,
  memoryStore,
} from '../../src/lock/index.js'
import {
  Cron,
  Interval,
  type LockAdapter,
  memoryLock,
  type ScheduleAdapter,
  Scheduler,
  schedule,
} from '../../src/schedule/index.js'

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

type Entry = { level: string; message: string; fields?: LogFields | undefined }

/** What the instances share, and one instance whose ticks are driven by hand. */
function cluster() {
  const store = memoryStore()
  const tickLock = memoryLock()
  const runs: string[] = []
  const held: HeldLock[] = []
  const finish: Array<(error?: Error) => void> = []

  async function instance(name: string, over: { store?: LockStore; lock?: LockAdapter } = {}) {
    @Injectable()
    class Jobs {
      #run(lock: HeldLock) {
        runs.push(name)
        held.push(lock)
        return new Promise<void>((resolve, reject) =>
          finish.push((error) => (error ? reject(error) : resolve())),
        )
      }

      @Cron('* * * * *', { name: 'sync', lock: 'exclusive' })
      sync(lock: HeldLock) {
        return this.#run(lock)
      }

      @Interval(1000, { name: 'poll', lock: 'exclusive' })
      poll(lock: HeldLock) {
        return this.#run(lock)
      }
    }
    const entries: Entry[] = []
    const at = (level: string) => (message: string, fields?: LogFields) =>
      void entries.push({ level, message, fields })
    let cron!: (scheduledFor?: Date) => void
    let poll!: () => void
    const adapter: ScheduleAdapter = {
      cron(_expression, _options, tick) {
        cron = tick
        return () => {}
      },
      interval(_ms, tick) {
        poll = tick
        return () => {}
      },
      timeout: () => () => {},
    }
    const app = await createApp({
      plugins: [schedule({ adapter, lock: over.lock ?? tickLock }), locks({ store: over.store ?? store })],
      providers: [Jobs],
      logger: { debug: at('debug'), info: () => {}, warn: at('warn'), error: at('error') },
    })
    return { app, entries, cron: (minute: number) => cron(at_(minute)), poll: () => poll() }
  }
  return { store, runs, held, finish, instance }
}

const at_ = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))
const settle = () => vi.advanceTimersByTimeAsync(0)
const info = (app: App, name: string) =>
  app
    .get(Scheduler)
    .jobs()
    .find((job) => job.name === name)!

describe("lock: 'exclusive'", () => {
  test('a tick is skipped while a run goes on in another instance, however long it takes', async () => {
    const { runs, finish, instance } = cluster()
    const a = await instance('a')
    const b = await instance('b')
    a.cron(0)
    await settle()
    b.cron(0)
    await settle()
    expect(info(b.app, 'sync')).toMatchObject({ elsewhere: 1, skipped: 0 })

    // Three times the lifetime of the lock: it is extended while the job runs.
    await vi.advanceTimersByTimeAsync(90_000)
    b.cron(1)
    await settle()
    expect(runs).toEqual(['a'])
    expect(info(b.app, 'sync')).toMatchObject({ elsewhere: 1, skipped: 1, runs: 0, lastError: undefined })
    expect(b.entries.at(-1)).toEqual({
      level: 'warn',
      message: 'Scheduled job skipped: a run on another instance still holds its lock',
      fields: { job: 'sync' },
    })

    finish[0]!()
    await settle()
    b.cron(2)
    await settle()
    expect(runs).toEqual(['a', 'b'])
    finish[1]!()
    await a.app.close()
    await b.app.close()
  })

  test('one tick runs once, also when the second clock is behind and the run was short', async () => {
    const { runs, finish, instance } = cluster()
    const a = await instance('a')
    const b = await instance('b')
    a.cron(0)
    await settle()
    finish[0]!()
    // The job's lock is free again. That the tick was run, the lock of the tick knows.
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    b.cron(0)
    await settle()
    expect(runs).toEqual(['a'])
    expect(info(b.app, 'sync')).toMatchObject({ elsewhere: 1, skipped: 0 })
    await a.app.close()
    await b.app.close()
  })

  test('an interval has no tick to share: two instances run it in turn, and never at once', async () => {
    const { runs, finish, instance } = cluster()
    const a = await instance('a')
    const b = await instance('b')
    a.poll()
    await settle()
    b.poll()
    await settle()
    expect(runs).toEqual(['a'])
    // In step with nobody, so it is no warning.
    expect(b.entries.map(({ level }) => level)).toEqual(['debug'])
    finish[0]!()
    await settle()
    b.poll()
    await settle()
    expect(runs).toEqual(['a', 'b'])
    finish[1]!()
    await a.app.close()
    await b.app.close()
  })

  test('two jobs do not stand in the way of each other, and the lock is free after an error', async () => {
    const { runs, finish, instance } = cluster()
    const a = await instance('a')
    a.cron(0)
    await settle()
    a.poll()
    await settle()
    expect(runs).toHaveLength(2)
    finish[0]!(new Error('of the job'))
    await settle()
    expect(info(a.app, 'sync')).toMatchObject({ runs: 1, lastError: new Error('of the job') })
    a.cron(1)
    await settle()
    expect(runs).toHaveLength(3)
    for (const end of finish) end()
    await a.app.close()
  })

  test('an instance that died holds the job for the lifetime of the lock, and no longer', async () => {
    const { store, runs, finish, instance } = cluster()
    store.acquire('schedule:sync', 'a process that is gone', 30_000)
    const a = await instance('a')
    a.cron(0)
    await settle()
    expect(runs).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    a.cron(1)
    await settle()
    expect(runs).toEqual(['a'])
    finish[0]!()
    await a.app.close()
  })

  test("a lost lock aborts the job's signal, and is an error although the job went well", async () => {
    const { store, held, finish, instance } = cluster()
    let stolen = false
    const a = await instance('a', {
      store: { ...store, extend: (...args) => !stolen && store.extend(...args) },
    })
    a.cron(0)
    await settle()
    expect(held[0]!.fence).toBeTypeOf('number')
    expect(held[0]!.signal.aborted).toBe(false)
    stolen = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(held[0]!.signal.reason).toBeInstanceOf(LockLostError)
    expect(info(a.app, 'sync').running).toBe(true)
    finish[0]!()
    await settle()
    expect(info(a.app, 'sync').lastError).toBeInstanceOf(LockLostError)
    expect(a.entries.at(-1)).toMatchObject({
      level: 'error',
      message: 'Scheduled job lost its lock: another run may have gone on beside it',
    })

    // A job that stops with the signal's reason is one failure in the log, and not two.
    stolen = false
    a.cron(1)
    await settle()
    stolen = true
    await vi.advanceTimersByTimeAsync(10_000)
    finish[1]!(held[1]!.signal.reason)
    await settle()
    expect(a.entries.slice(-2).map(({ message }) => message)).toEqual([
      'A lock was lost while the work under it ran',
      'Scheduled job failed',
    ])

    // Neither is one that waits for another lock with the signal.
    stolen = false
    a.cron(2)
    await settle()
    stolen = true
    await vi.advanceTimersByTimeAsync(10_000)
    const { reason } = held[2]!.signal
    finish[2]!(new LockAbortedError('another', { cause: reason }))
    await settle()
    expect(a.entries.slice(-2).map(({ message }) => message)).toEqual([
      'A lock was lost while the work under it ran',
      'Scheduled job failed',
    ])
    expect(info(a.app, 'sync').lastError).toBe(reason)
    await a.app.close()
  })

  test('a store that is down: the job does not run, and the next tick asks again', async () => {
    const { store, runs, finish, instance } = cluster()
    let down = true
    const a = await instance('a', {
      store: {
        ...store,
        acquire: (...args) => (down ? Promise.reject(new Error('redis is down')) : store.acquire(...args)),
      },
    })
    a.cron(0)
    await settle()
    expect(runs).toEqual([])
    expect(info(a.app, 'sync')).toMatchObject({ runs: 0, skipped: 0 })
    expect(info(a.app, 'sync').lastError).toMatchObject({ name: 'LockUnavailableError' })
    expect(a.entries.at(-1)).toMatchObject({
      level: 'error',
      message: 'Scheduled job not run: the lock could not be taken',
    })
    down = false
    a.cron(1)
    await settle()
    expect(runs).toEqual(['a'])
    finish[0]!()
    await a.app.close()
  })

  test('close waits for the run, and gives the lock back before it is done', async () => {
    const { store, held, finish, instance } = cluster()
    const a = await instance('a')
    a.cron(0)
    await settle()
    let closed = false
    const closing = a.app.close().then(() => (closed = true))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(closed).toBe(false)
    // Closing is no loss of the lock, which is still extended.
    expect(held[0]!.signal.aborted).toBe(false)
    expect(store.acquire('schedule:sync', 'the next one', 1)).toBeUndefined()
    finish[0]!()
    await closing
    expect(store.acquire('schedule:sync', 'the next one', 1)).toBeTypeOf('number')
  })

  test('a run by hand takes the lock too, and says when it cannot', async () => {
    const { runs, finish, instance } = cluster()
    const a = await instance('a')
    const b = await instance('b')
    a.cron(0)
    await settle()
    await expect(b.app.get(Scheduler).run('sync')).rejects.toThrow(LockHeldError)
    await expect(a.app.get(Scheduler).run('sync')).rejects.toThrow(LockHeldError)
    finish[0]!()
    await settle()
    const byHand = b.app.get(Scheduler).run('sync')
    await settle()
    finish[1]!()
    await byHand
    expect(runs).toEqual(['a', 'b'])
    await a.app.close()
    await b.app.close()
  })

  test('a run by hand that is refused while the app closes does not end the wait for the others', async () => {
    const { store, runs, finish, instance } = cluster()
    store.acquire('schedule:sync', 'another instance', 60_000)
    const a = await instance('a', {
      store: {
        ...store,
        acquire: (...args) =>
          new Promise((resolve) => setTimeout(() => resolve(store.acquire(...args)), 500)),
      },
    })
    a.poll()
    const refused = expect(a.app.get(Scheduler).run('sync')).rejects.toThrow(LockHeldError)
    let closed = false
    const closing = a.app.close().finally(() => (closed = true))
    await vi.advanceTimersByTimeAsync(1000)
    await refused
    expect(runs).toEqual(['a'])
    expect(closed).toBe(false)
    finish[0]!()
    await closing
  })

  test('says what is missing or wrong before the app runs', async () => {
    @Injectable()
    class Jobs {
      @Interval(1000, { lock: 'exclusive' })
      poll() {}
    }
    await expect(createApp({ plugins: [schedule()], providers: [Jobs], logger: false })).rejects.toThrow(
      "Jobs.poll has `lock: 'exclusive'`, which needs the plugin of hinojs/lock. Add locks(",
    )
    expect(() => Cron('* * * * *', { lock: 'exclusive', overlap: true })).toThrow('Leave one of them out')
    expect(() => Interval(1000, { lock: 'exclusive', overlap: true })).toThrow('Leave one of them out')
    // @ts-expect-error `true` is for @Cron()
    expect(() => Interval(1000, { lock: true })).toThrow("Write `lock: 'exclusive'`")
  })
})
