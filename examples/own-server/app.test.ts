import { createTestApp } from 'hinojs/testing'
import { afterEach, expect, test, vi } from 'vitest'
import { options } from './app.js'

afterEach(() => vi.unstubAllEnvs())

const key = { headers: { 'x-api-key': 'a-key-for-tests' } }

test('mounted routers are behind the guards, unless public', async () => {
  vi.stubEnv('API_KEY', 'a-key-for-tests')
  const app = await createTestApp(options)

  await app.request('/api/pages')
  expect((await app.request('/api/reports/visits')).status).toBe(401)
  expect(await (await app.request('/api/reports/visits', key)).json()).toEqual({ visits: 1 })
  expect(await (await app.request('/api/ping')).text()).toBe('pong')
})

test('OPTIONS and any method', async () => {
  const app = await createTestApp(options)
  expect((await app.request('/api/pages', { method: 'OPTIONS' })).status).toBe(200)
  expect((await app.request('/api/pages/echo', { method: 'PUT' })).status).toBe(200)
})

test('a path that has no route is not told apart for a stranger', async () => {
  vi.stubEnv('API_KEY', 'a-key-for-tests')
  const app = await createTestApp(options)
  expect((await app.request('/api/nothing')).status).toBe(401)
  expect((await app.request('/api/nothing', key)).status).toBe(404)
})
