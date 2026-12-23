import { type LogFields, Logger } from 'hinojs'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Cache, Database, options } from './app.js'

test('hooks run at boot and on close, and the health endpoints report', async () => {
  const app = await createTestApp(options)

  // Bootstrap hooks have run, in dependency order: the cache saw a connected database.
  expect(await (await app.request('/cache')).json()).toEqual({ entries: 3 })

  expect((await app.request('/health/live')).status).toBe(200)
  const ready = await app.request('/health/ready')
  expect(ready.status).toBe(200)
  expect(await ready.json()).toEqual({
    status: 'ok',
    checks: { Database: { status: 'up', detail: { connections: 1 } } },
  })

  // A check that throws means down: not ready, but still alive.
  app.get(Database).connected = false
  const down = await app.request('/health/ready')
  expect(down.status).toBe(503)
  expect(await down.json()).toMatchObject({ status: 'error', checks: { Database: { status: 'down' } } })
  expect((await app.request('/health/live')).status).toBe(200)
  app.get(Database).connected = true

  await app.close('SIGTERM')
  expect(app.get(Database).connected).toBe(false)
  expect(app.get(Cache).entries).toBe(0)

  // A closing app is not ready, whatever the checks would say.
  const closing = await app.request('/health/ready')
  expect(closing.status).toBe(503)
  expect(await closing.json()).toEqual({ status: 'closing', checks: {} })
})

class Lines extends Logger {
  lines: Array<{ message: string; fields: LogFields | undefined }> = []
  debug() {}
  info(message: string, fields?: LogFields) {
    this.lines.push({ message, fields })
  }
  warn() {}
  error() {}
}

test('the lines of one request carry its id, and probes are not in the access log', async () => {
  const logger = new Lines()
  const app = await createTestApp({ ...options, logger })
  logger.lines = [] // drop the lines of the boot

  await app.request('/health/live')
  await app.request('/cache', { headers: { 'x-request-id': 'req-1' } })

  expect(logger.lines).toEqual([
    { message: 'Cache read', fields: { requestId: 'req-1', entries: 3 } },
    {
      message: 'Request',
      fields: {
        requestId: 'req-1',
        method: 'GET',
        path: '/cache',
        status: 200,
        duration: expect.any(Number),
      },
    },
  ])
  expect(app.get(Database)).toBeDefined()
})
