import { Scheduler } from 'hinojs/schedule'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, Rates, Sessions } from './app.js'

test('a test runs a job by name instead of waiting for the clock', async () => {
  const app = await createTestApp(options)
  const scheduler = app.get(Scheduler)

  expect(app.get(Sessions).count()).toBe(2)
  await scheduler.run('Maintenance.purgeExpiredSessions') // ClassName.method
  expect(app.get(Sessions).count()).toBe(1)

  await scheduler.run('warm-cache') // the name given in the decorator
  expect(app.get(Rates).warmed).toBe(true)

  expect(await (await app.request('/jobs')).json()).toEqual([
    { name: 'Maintenance.purgeExpiredSessions', kind: 'cron', schedule: '0 3 * * *', runs: 1 },
    { name: 'Maintenance.refreshRates', kind: 'interval', schedule: 30_000, runs: 0 },
    { name: 'warm-cache', kind: 'timeout', schedule: 5_000, runs: 1 },
  ])

  // close() stops the timers and waits for runs that are still going.
  await app.close()
})
