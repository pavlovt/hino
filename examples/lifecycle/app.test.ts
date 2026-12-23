import { createTestApp } from 'hino/testing'
import { expect, test } from 'vitest'
import { Cache, Database, options } from './app.js'

test('hooks run at boot and on close, and /health reports each provider', async () => {
  const app = await createTestApp(options)

  // Bootstrap hooks have run, in dependency order: the cache saw a connected database.
  expect(await (await app.request('/cache')).json()).toEqual({ entries: 3 })

  const health = await app.request('/health')
  expect(health.status).toBe(200)
  expect(await health.json()).toEqual({
    status: 'ok',
    checks: { Database: { status: 'up', detail: { connections: 1 } } },
  })

  await app.close('SIGTERM')
  expect(app.get(Database).connected).toBe(false)
  expect(app.get(Cache).entries).toBe(0)

  // A check that throws means down, and the endpoint answers 503.
  const down = await app.request('/health')
  expect(down.status).toBe(503)
  expect(await down.json()).toMatchObject({ status: 'error', checks: { Database: { status: 'down' } } })
})
