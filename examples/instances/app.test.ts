import { memoryTransport } from 'hinojs/events'
import { memoryStore } from 'hinojs/lock'
import { memoryLock, Scheduler } from 'hinojs/schedule'
import { createTestApp } from 'hinojs/testing'
import { afterEach, expect, test, vi } from 'vitest'
import { options, PriceCache, Reports, StockImport } from './app.js'

afterEach(() => {
  vi.useRealTimers()
})

test('an event that is broadcast reaches every instance', async () => {
  // Two apps in one test stand for two instances: they share the transport.
  const transport = memoryTransport()
  const a = await createTestApp(options({ transport }))
  const b = await createTestApp(options({ transport }))

  await a.request('/prices/tea')
  await b.request('/prices/tea')
  await b.request('/prices/tea')
  expect([a.get(PriceCache).reads, b.get(PriceCache).reads]).toEqual([1, 1])

  // One instance is told about the change, and both forget the price.
  expect((await a.request('/prices/tea/cache', { method: 'DELETE' })).status).toBe(204)
  await a.request('/prices/tea')
  await b.request('/prices/tea')
  expect([a.get(PriceCache).reads, b.get(PriceCache).reads]).toEqual([2, 2])

  await a.close()
  await b.close()
})

test('a cron job with a lock runs on one instance', async () => {
  // Half a second before seven in the morning, by the clock of this machine.
  vi.useFakeTimers({ now: new Date(2026, 0, 1, 6, 59, 59, 500) })
  const lock = memoryLock()
  const a = await createTestApp(options({ lock }))
  const b = await createTestApp(options({ lock }))

  await vi.advanceTimersByTimeAsync(1000)
  expect([...a.get(Reports).sent, ...b.get(Reports).sent]).toEqual(['daily report'])
  // The other instance asked for the lock too, and left the tick alone.
  const [first, second] = [a, b].map((app) => app.get(Scheduler).jobs()[0]!)
  expect([first!.runs + second!.runs, first!.elsewhere + second!.elsewhere]).toEqual([1, 1])

  await a.close()
  await b.close()
})

test('a slow job is skipped while another instance still runs it', async () => {
  vi.useFakeTimers({ now: new Date(2026, 0, 1, 12, 4, 59, 500) })
  let finish!: () => void
  class SlowImport extends StockImport {
    protected override importPage(page: number) {
      if (page > 0) return super.importPage(page)
      return new Promise<void>((resolve) => (finish = resolve))
    }
  }
  const shared = { lock: memoryLock(), store: memoryStore() }
  const overrides = [{ provide: StockImport, useClass: SlowImport }]
  const a = await createTestApp({ ...options(shared), overrides })
  const b = await createTestApp({ ...options(shared), overrides })
  const jobs = () =>
    [a, b].map(
      (app) =>
        app
          .get(Scheduler)
          .jobs()
          .find((job) => job.name === 'stock-import')!,
    )

  // At 12:05 one instance begins, and at 12:10 it still runs.
  await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000)
  expect(jobs().filter((job) => job.running)).toHaveLength(1)
  expect(jobs()[0]!.runs + jobs()[1]!.runs).toBe(0)

  finish()
  await a.close()
  await b.close()
  expect(jobs()[0]!.runs + jobs()[1]!.runs).toBe(1)
})
