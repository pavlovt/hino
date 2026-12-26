import { signedInAs } from 'hinojs/auth'
import { LockAbortedError, Locks, memoryStore } from 'hinojs/lock'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, PaymentService, ReportService } from './app.js'

// The tests are signed in as one user, unless they say otherwise.
const ada = signedInAs('ada')

/** Two apps with one store stand for two instances with one Redis. */
async function twoInstances() {
  const store = memoryStore()
  return [
    await createTestApp({ ...options(store), overrides: [ada] }),
    await createTestApp({ ...options(store), overrides: [ada] }),
  ] as const
}

test('a report is built by one instance at a time', async () => {
  const [a, b] = await twoInstances()
  const build = (app: typeof a) => app.request('/reports/2026-12', { method: 'POST' })
  const responses = await Promise.all([build(a), build(b), build(a), build(b)])
  expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409])
  expect(a.get(ReportService).builds + b.get(ReportService).builds).toBe(1)

  // The lock was given back.
  expect((await build(b)).status).toBe(201)
})

test('another month is another lock', async () => {
  const [a, b] = await twoInstances()
  const responses = await Promise.all([
    a.request('/reports/2026-11', { method: 'POST' }),
    b.request('/reports/2026-12', { method: 'POST' }),
  ])
  expect(responses.map((response) => response.status)).toEqual([201, 201])
})

test('payments of one order wait for each other, and the data lets one of them pay', async () => {
  const [a] = await twoInstances()
  const pay = () => a.request('/orders/7/payment', { method: 'POST' })
  const responses = await Promise.all([pay(), pay(), pay()])
  expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409])
})

test('a client that has gone does not stay in line', async () => {
  const [a] = await twoInstances()
  const client = new AbortController()
  const reason = await a.get(Locks).run('order:7', async () => {
    const waiting = a.get(PaymentService).pay('7', 'ada', client.signal)
    client.abort('gone')
    return waiting.catch((error) => error)
  })
  expect(reason).toBeInstanceOf(LockAbortedError)
  // It did not pay when its turn came.
  expect((await a.request('/orders/7/payment', { method: 'POST' })).status).toBe(201)
})

test('the nightly run skips what another is building', async () => {
  const app = await createTestApp({ ...options(), overrides: [ada] })
  const reports = app.get(ReportService)
  const both = await Promise.all([reports.nightly('2026-01'), reports.nightly('2026-01')])
  expect(both.sort()).toEqual(['built', 'skipped'])
})

test('an order of somebody else is not found', async () => {
  const app = await createTestApp(options())
  const response = await app.request('/orders/7/payment', {
    method: 'POST',
    headers: { authorization: 'Bearer token-of-bob' },
  })
  expect(response.status).toBe(404)
})

test('a store that does not answer means that the work did not run', async () => {
  const down = () => Promise.reject(new Error('ECONNREFUSED'))
  const app = await createTestApp({
    ...options({ acquire: down, extend: down, release: down }),
    logger: false,
  })
  const reports = app.get(ReportService)

  expect(await reports.nightly('2026-01')).toBe('skipped')
  expect(reports.builds).toBe(0)
})

test('a lock that is lost while the work runs asks for somebody to look', async () => {
  // It grants the lock, and at the end it is not ours any more.
  const lost = { acquire: () => 1, extend: () => false, release: () => false }
  const app = await createTestApp({ ...options(lost), logger: false })

  expect(await app.get(ReportService).nightly('2026-01')).toBe('check')
})
