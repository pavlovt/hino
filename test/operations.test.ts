// Operations: liveness and readiness, child loggers, the request's logger, the access log.

import type { Context } from 'hono'
import { requestId } from 'hono/request-id'
import { describe, expect, test } from 'vitest'
import {
  ConsoleLogger,
  Controller,
  createApp,
  Get,
  type HealthIndicator,
  Injectable,
  type Input,
  inject,
  type LogFields,
  Logger,
  type LoggerLike,
  SilentLogger,
} from '../src/index.js'
import { listen } from '../src/node/index.js'

type Line = { level: string; message: string; fields: LogFields | undefined }

class Recorder extends Logger {
  lines: Line[] = []
  debug(message: string, fields?: LogFields) {
    this.lines.push({ level: 'debug', message, fields })
  }
  info(message: string, fields?: LogFields) {
    this.lines.push({ level: 'info', message, fields })
  }
  warn(message: string, fields?: LogFields) {
    this.lines.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields) {
    this.lines.push({ level: 'error', message, fields })
  }
}

@Injectable()
class Database implements HealthIndicator {
  up = true
  checks = 0
  checkHealth() {
    this.checks++
    return this.up
  }
}

@Controller('things')
class ThingController {
  private log = inject(Logger)

  @Get()
  list(_input: Input, c: Context) {
    this.log.forRequest(c).info('Listing things', { count: 2 })
    return [1, 2]
  }

  @Get('broken')
  broken() {
    throw new Error('boom')
  }
}

describe('liveness and readiness', () => {
  test('`live` runs no check, `ready` runs them all and is a 503 once the app starts to close', async () => {
    const app = await createApp({
      providers: [Database],
      health: { live: true, ready: true },
      logger: false,
    })
    const database = app.get(Database)

    const live = await app.request('/health/live')
    expect([live.status, await live.json()]).toEqual([200, { status: 'ok' }])
    expect(database.checks).toBe(0)

    const ready = await app.request('/health/ready')
    expect([ready.status, await ready.json()]).toEqual([
      200,
      { status: 'ok', checks: { Database: { status: 'up' } } },
    ])

    database.up = false
    expect((await app.request('/health/ready')).status).toBe(503)
    expect((await app.request('/health/live')).status).toBe(200)
    database.up = true

    // The two endpoints take the place of the single one.
    expect((await app.request('/health')).status).toBe(404)

    expect(app.closing).toBe(false)
    app.beginShutdown()
    expect(app.closing).toBe(true)
    const checksBefore = database.checks
    const closing = await app.request('/health/ready')
    expect([closing.status, await closing.json()]).toEqual([503, { status: 'closing', checks: {} }])
    expect(database.checks).toBe(checksBefore)
    expect((await app.request('/health/live')).status).toBe(200)
    await app.close()
  })

  test('paths can be chosen, and `path` keeps the single endpoint next to the two', async () => {
    const app = await createApp({
      providers: [Database],
      health: { live: 'livez', ready: '/readyz', path: 'healthz' },
      logger: false,
    })
    expect((await app.request('/livez')).status).toBe(200)
    expect((await app.request('/readyz')).status).toBe(200)
    expect((await app.request('/healthz')).status).toBe(200)

    await app.close()
    expect(app.closing).toBe(true)
    expect((await app.request('/readyz')).status).toBe(503)
  })

  test('`health: true` and `{ path }` are the single endpoint, as before', async () => {
    const one = await createApp({ providers: [Database], health: true, logger: false })
    expect((await app200(one, '/health')).status).toBe('ok')
    expect((await one.request('/health/live')).status).toBe(404)

    const other = await createApp({ providers: [Database], health: { path: 'status' }, logger: false })
    expect((await app200(other, '/status')).status).toBe('ok')
    expect((await other.request('/health')).status).toBe(404)
  })

  const app200 = async (app: Awaited<ReturnType<typeof createApp>>, path: string) => {
    const response = await app.request(path)
    expect(response.status).toBe(200)
    return (await response.json()) as { status: string }
  }

  test('listen() makes the app not ready, waits `shutdownDelay`, then stops the server', async () => {
    const app = await createApp({ controllers: [ThingController], health: { ready: true }, logger: false })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false, shutdownDelay: 300 })
    const url = `http://127.0.0.1:${server.port}`
    expect((await fetch(`${url}/health/ready`)).status).toBe(200)

    const started = performance.now()
    const closed = server.close('SIGTERM')
    await new Promise((done) => setTimeout(done, 50))
    // During the delay the server still answers, and says that it is not ready.
    expect((await fetch(`${url}/health/ready`)).status).toBe(503)
    expect(await (await fetch(`${url}/things`)).json()).toEqual([1, 2])

    await closed
    expect(performance.now() - started).toBeGreaterThanOrEqual(290)
    await expect(fetch(`${url}/things`)).rejects.toThrow()
  })
})

describe('child loggers', () => {
  test('child() adds its fields to every line; fields of the line win', () => {
    const logger = new Recorder()
    const job = logger.child({ job: 'import', attempt: 1 })
    job.info('Started')
    job.warn('Retrying', { attempt: 2 })
    job.child({ step: 'parse' }).error('Failed', { error: 'bad row' })

    expect(logger.lines).toEqual([
      { level: 'info', message: 'Started', fields: { job: 'import', attempt: 1 } },
      { level: 'warn', message: 'Retrying', fields: { job: 'import', attempt: 2 } },
      {
        level: 'error',
        message: 'Failed',
        fields: { job: 'import', attempt: 1, step: 'parse', error: 'bad row' },
      },
    ])
  })

  test('a plain object with the four methods works as the app logger, and gets child()', async () => {
    const messages: Array<[string, LogFields | undefined]> = []
    const plain: LoggerLike = {
      debug() {},
      info: (message, fields) => void messages.push([message, fields]),
      warn() {},
      error() {},
    }
    const app = await createApp({ logger: plain })
    const logger = app.get(Logger)
    expect(logger).toBeInstanceOf(Logger)
    expect(app.logger).toBe(logger)
    logger.child({ part: 'billing' }).info('Charged', { amount: 5 })
    expect(messages).toEqual([['Charged', { part: 'billing', amount: 5 }]])
  })

  test('the console and silent loggers have children too', () => {
    const silent = new SilentLogger()
    expect(silent.child()).toBe(silent)
    expect(new ConsoleLogger({ level: 'error' }).child({ a: 1 })).toBeInstanceOf(Logger)
  })
})

describe("the request's logger", () => {
  test('forRequest(c) carries the request id when requestId() is in use', async () => {
    const logger = new Recorder()
    const app = await createApp({ controllers: [ThingController], middleware: [requestId()], logger })

    await app.request('/things', { headers: { 'x-request-id': 'req-1' } })
    expect(logger.lines).toEqual([
      { level: 'info', message: 'Listing things', fields: { requestId: 'req-1', count: 2 } },
    ])

    // An unhandled error's line has the id too.
    logger.lines = []
    expect((await app.request('/things/broken', { headers: { 'x-request-id': 'req-2' } })).status).toBe(500)
    expect(logger.lines[0]).toMatchObject({
      level: 'error',
      message: 'Unhandled error',
      fields: { requestId: 'req-2', method: 'GET', path: '/things/broken' },
    })
  })

  test('without requestId() it is the app logger itself', async () => {
    const logger = new Recorder()
    const app = await createApp({ controllers: [ThingController], logger })
    await app.request('/things')
    expect(logger.lines).toEqual([{ level: 'info', message: 'Listing things', fields: { count: 2 } }])
  })
})

describe('access log', () => {
  const requests = (logger: Recorder) => logger.lines.filter((line) => line.message === 'Request')

  test('one line per request: method, path, status, duration and the request id', async () => {
    const logger = new Recorder()
    const app = await createApp({
      controllers: [ThingController],
      middleware: [requestId()],
      accessLog: true,
      health: true,
      logger,
    })

    await app.request('/things?secret=1', { headers: { 'x-request-id': 'req-1' } })
    await app.request('/things/broken', { headers: { 'x-request-id': 'req-2' } })
    await app.request('/nowhere', { headers: { 'x-request-id': 'req-3' } })
    await app.request('/health', { headers: { 'x-request-id': 'req-4' } })

    const lines = requests(logger)
    expect(lines.map((line) => line.level)).toEqual(['info', 'info', 'info', 'info'])
    expect(
      lines.map(({ fields }) => [fields?.requestId, fields?.method, fields?.path, fields?.status]),
    ).toEqual([
      ['req-1', 'GET', '/things', 200], // the path, without the query string
      ['req-2', 'GET', '/things/broken', 500],
      ['req-3', 'GET', '/nowhere', 404],
      ['req-4', 'GET', '/health', 200],
    ])
    for (const line of lines) {
      expect(typeof line.fields?.duration).toBe('number')
      expect(line.fields?.duration).toBeGreaterThanOrEqual(0)
    }
  })

  test('`skip` leaves requests out, and without the option nothing is logged', async () => {
    const logger = new Recorder()
    const app = await createApp({
      controllers: [ThingController],
      accessLog: { skip: (c) => c.req.path.startsWith('/health') },
      health: { live: true, ready: true },
      logger,
    })
    await app.request('/health/live')
    await app.request('/health/ready')
    await app.request('/things')
    expect(requests(logger).map((line) => line.fields?.path)).toEqual(['/things'])
    // No request id middleware: the line has no requestId field.
    expect(requests(logger)[0]?.fields).not.toHaveProperty('requestId')

    const quiet = new Recorder()
    const plain = await createApp({ controllers: [ThingController], logger: quiet })
    await plain.request('/things')
    expect(requests(quiet)).toEqual([])
  })
})
