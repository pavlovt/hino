import { memoryStore } from 'hinojs/lock'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, ReportService } from './app.js'

/** Two apps with one store stand for two instances with one Redis. */
async function twoInstances() {
  const store = memoryStore()
  return [await createTestApp(options(store)), await createTestApp(options(store))] as const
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
