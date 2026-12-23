import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createApp, Injectable, inject, type LogFields, Logger } from '../../src/index.js'
import { Cron, Interval, Scheduler, schedule, Timeout } from '../../src/schedule/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug() {}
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

describe('schedule', () => {
  test('cron, interval and timeout jobs run on time and stop on close', async () => {
    const runs: string[] = []
    @Injectable()
    class Counter {
      value = 0
    }
    @Injectable()
    class Jobs {
      private counter = inject(Counter)

      @Cron('* * * * * *')
      everySecond() {
        this.counter.value++
        runs.push('cron')
      }

      @Interval(2000)
      everyTwoSeconds() {
        runs.push('interval')
      }

      @Timeout(500)
      once() {
        runs.push('timeout')
      }
    }
    const app = await createApp({ plugins: [schedule()], providers: [Jobs], logger: false })
    expect(
      app
        .get(Scheduler)
        .jobs()
        .map((job) => [job.name, job.kind, job.schedule]),
    ).toEqual([
      ['Jobs.everySecond', 'cron', '* * * * * *'],
      ['Jobs.everyTwoSeconds', 'interval', 2000],
      ['Jobs.once', 'timeout', 500],
    ])

    await vi.advanceTimersByTimeAsync(3100)
    expect(runs.filter((run) => run === 'cron')).toHaveLength(3)
    expect(runs.filter((run) => run === 'interval')).toHaveLength(1)
    expect(runs.filter((run) => run === 'timeout')).toHaveLength(1)
    expect(app.get(Counter).value).toBe(3)

    await app.close()
    await vi.advanceTimersByTimeAsync(5000)
    expect(runs.filter((run) => run === 'cron')).toHaveLength(3)
  })

  test('a run is skipped while the previous one is still going, unless overlap is allowed', async () => {
    const logger = new MemoryLogger()
    let slow = 0
    let parallel = 0
    @Injectable()
    class Jobs {
      @Interval(1000)
      async slow() {
        slow++
        await new Promise((done) => setTimeout(done, 2500))
      }

      @Interval(1000, { overlap: true })
      async parallel() {
        parallel++
        await new Promise((done) => setTimeout(done, 2500))
      }
    }
    const app = await createApp({ plugins: [schedule()], providers: [Jobs], logger })
    await vi.advanceTimersByTimeAsync(3100)
    expect(slow).toBe(1)
    expect(parallel).toBe(3)
    const info = app
      .get(Scheduler)
      .jobs()
      .find((job) => job.name === 'Jobs.slow')!
    expect(info).toMatchObject({ running: true, skipped: 2 })
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(2)

    // close() waits for the runs that are still going
    let closed = false
    const closing = app.close().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(closed).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    await closing
    expect(closed).toBe(true)
  })

  test('a failing job is logged and keeps its schedule; jobs can be run by hand', async () => {
    const logger = new MemoryLogger()
    let attempts = 0
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { name: 'nightly-report', timezone: 'Europe/Sofia' })
      async report() {
        attempts++
        if (attempts === 1) throw new Error('smtp down')
      }
    }
    const app = await createApp({ plugins: [schedule()], providers: [Jobs], logger })
    const scheduler = app.get(Scheduler)

    await scheduler.run('nightly-report')
    expect(logger.entries).toMatchObject([
      { level: 'error', message: 'Scheduled job failed', fields: { job: 'nightly-report' } },
    ])
    expect(scheduler.jobs()[0]).toMatchObject({ runs: 1, lastError: expect.any(Error) })

    await scheduler.run('nightly-report')
    expect(scheduler.jobs()[0]).toMatchObject({ runs: 2, lastError: undefined })
    expect(() => scheduler.run('nope')).toThrow(/no scheduled job named nope/)
    await app.close()
  })
})
