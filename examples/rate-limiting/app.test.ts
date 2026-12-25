import { memoryStore } from 'hinojs/rate-limit'
import { createTestApp } from 'hinojs/testing'
import { afterEach, expect, test, vi } from 'vitest'
import { options } from './app.js'

afterEach(() => {
  vi.useRealTimers()
})

const attempt = (password: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ user: 'ada', password }),
})

test('the sixth attempt to sign in within a minute is refused, right or wrong', async () => {
  vi.useFakeTimers()
  const app = await createTestApp(options())
  for (let i = 0; i < 5; i++) {
    expect((await app.request('/session', attempt('guess'))).status).toBe(401)
  }
  const refused = await app.request('/session', attempt('correct'))
  expect(refused.status).toBe(429)
  expect(refused.headers.get('retry-after')).toBe('60')

  vi.advanceTimersByTime(60_000)
  expect((await app.request('/session', attempt('correct'))).status).toBe(201)
})

test('each user has a count, and two instances with one store share it', async () => {
  const store = memoryStore()
  const a = await createTestApp(options({ store }))
  const b = await createTestApp(options({ store }))
  const as = (user: string) => ({ headers: { authorization: `Bearer ${user}-token` } })

  await a.request('/notes', as('ada'))
  const second = await b.request('/notes', as('ada'))
  expect(second.headers.get('ratelimit')).toBe('"default";a=98;w=60')
  const other = await b.request('/notes', as('bob'))
  expect(other.headers.get('ratelimit')).toBe('"default";a=99;w=60')
})

test('behind a proxy, the address it reports is counted', async () => {
  const app = await createTestApp(options({ trustProxy: 1 }))
  // The proxy adds the address it was called from at the end. What is in front, the client wrote.
  const from = (address: string, i = 0) => ({
    ...attempt('guess'),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.1.${i}, ${address}` },
  })
  for (let i = 0; i < 5; i++) await app.request('/session', from('203.0.113.1', i))
  expect((await app.request('/session', from('203.0.113.1', 6))).status).toBe(429)
  expect((await app.request('/session', from('203.0.113.2'))).status).toBe(401)
})

test('the status route has no limit', async () => {
  const app = await createTestApp(options())
  const response = await app.request('/status')
  expect([response.status, response.headers.has('ratelimit')]).toEqual([200, false])
})
