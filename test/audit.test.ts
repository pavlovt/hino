// One test for each bug that an audit of the whole project found (0.22.0).

import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  ConsoleLogger,
  Controller,
  createApp,
  createToken,
  Delete,
  Get,
  type HealthIndicator,
  HttpCode,
  Injectable,
  type Input,
  inject,
  type LogFields,
  Post,
  Scope,
} from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { createClient } from 'hinojs/client'
import { EventBus, events, OnEvent, redisTransport } from 'hinojs/events'
import { createOpenApiDocument, openapi } from 'hinojs/openapi'
import { Consume, createQueue, memoryQueue, type QueueAdapter, Queues, queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'
import { Cron, Scheduler, schedule } from 'hinojs/schedule'
import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'

type Line = [level: string, message: string, fields: LogFields | undefined]

/** A logger that keeps what it is given. */
function recorder() {
  const lines: Line[] = []
  const at = (level: string) => (message: string, fields?: LogFields) =>
    void lines.push([level, message, fields])
  return { lines, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('responses', () => {
  test('@HttpCode(204) on a handler that returns a value sends no body', async () => {
    @Controller('items')
    class Items {
      @Delete(':id')
      @HttpCode(204)
      remove() {
        return { deleted: 1 }
      }

      @Post()
      @HttpCode(204)
      touch() {
        return 'done'
      }
    }
    const app = await createApp({ logger: false, controllers: [Items] })

    for (const response of [
      await app.request('/items/1', { method: 'DELETE' }),
      await app.request('/items', { method: 'POST' }),
    ]) {
      expect(response.status).toBe(204)
      expect(await response.text()).toBe('')
    }
    await app.close()
  })

  test('a form that cannot be read is a 400, not a 500', async () => {
    const { lines, logger } = recorder()

    @Controller('up')
    class Up {
      @Post('', { body: z.object({ name: z.string() }) })
      post() {
        return 'ok'
      }
    }
    const app = await createApp({ logger, controllers: [Up] })

    for (const type of ['multipart/form-data', 'multipart/form-data; boundary=x']) {
      const response = await app.request('/up', {
        method: 'POST',
        headers: { 'content-type': type },
        body: 'garbage',
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ title: 'Bad Request', status: 400 })
    }
    expect(lines.filter(([level]) => level === 'error')).toEqual([])
    await app.close()
  })

  test("an HTTPException of Hono with a 5xx status is logged, as Hino's own is", async () => {
    const { lines, logger } = recorder()

    @Controller('x')
    class X {
      @Get()
      get() {
        throw new HTTPException(503, { message: 'upstream is down' })
      }

      @Get('missing')
      missing() {
        throw new HTTPException(404, { message: 'nothing here' })
      }
    }
    const app = await createApp({ logger, controllers: [X] })

    expect((await app.request('/x')).status).toBe(503)
    expect((await app.request('/x/missing')).status).toBe(404)
    expect(lines.map(([level, message]) => [level, message])).toEqual([['error', 'upstream is down']])
    await app.close()
  })

  test('"__proto__" in the query does not change what a validated query is', async () => {
    @Controller('q')
    class Q {
      @Get('', { query: z.object({ sort: z.string().optional() }) })
      get({ query }: { query: { sort?: string } }) {
        return { sort: query.sort ?? null }
      }
    }
    const app = await createApp({ logger: false, controllers: [Q] })
    const response = await app.request('/q?__proto__=a&__proto__=b')

    expect([response.status, await response.json()]).toEqual([200, { sort: null }])
    await app.close()
  })
})

describe('routes and providers', () => {
  test('two routes that differ only in the name of a parameter stop the boot', async () => {
    @Controller('users')
    class Users {
      @Get(':id')
      one() {
        return 'one'
      }

      @Get(':userId')
      two() {
        return 'two'
      }
    }

    // A parameter with a pattern is another route than one without.
    @Controller('files')
    class Files {
      @Get(':id{[0-9]+}')
      byId() {
        return 'id'
      }

      @Get(':name')
      byName() {
        return 'name'
      }
    }

    await expect(createApp({ logger: false, controllers: [Users] })).rejects.toThrow(/duplicate route/)
    const app = await createApp({ logger: false, controllers: [Files] })
    expect(await (await app.request('/files/7')).text()).toBe('id')
    expect(await (await app.request('/files/a')).text()).toBe('name')
    await app.close()
  })

  test('an async factory outside the singleton scope stops the boot', async () => {
    const Tenant = createToken<{ id: number }>('Tenant')

    for (const scope of [Scope.REQUEST, Scope.TRANSIENT]) {
      await expect(
        createApp({
          logger: false,
          providers: [{ provide: Tenant, scope, useFactory: async () => ({ id: 1 }) }],
        }),
      ).rejects.toThrow(/Tenant\) has an async factory, and its scope is/)
    }
  })

  test('a factory outside the singleton scope that returns a promise is an error, not a promise', async () => {
    const Tenant = createToken<{ id: number }>('Tenant')
    const { lines, logger } = recorder()

    @Controller('t')
    class T {
      @Get()
      get(_input: Input, c: Parameters<typeof app.resolve>[1]) {
        return app.resolve(Tenant, c)
      }
    }
    const app = await createApp({
      logger,
      controllers: [T],
      // Not an `async` function, so only the call shows what it returns.
      providers: [{ provide: Tenant, scope: Scope.REQUEST, useFactory: () => Promise.resolve({ id: 1 }) }],
    })

    expect((await app.request('/t')).status).toBe(500)
    expect(lines[0]?.[2]?.error).toMatchObject({
      message: expect.stringMatching(/Tenant\) has an async factory/),
    })
    await app.close()
  })

  test('two health indicators with one class name are both in the report', async () => {
    const make = (ok: boolean) => {
      @Injectable()
      class Database implements HealthIndicator {
        checkHealth() {
          return ok
        }
      }
      return Database
    }
    const app = await createApp({ logger: false, providers: [make(false), make(true)] })

    expect(await app.health()).toEqual({
      status: 'error',
      checks: { Database: { status: 'down' }, 'Database#2': { status: 'up' } },
    })
    await app.close()
  })

  test('a health check that does not answer in time is down', async () => {
    const { lines, logger } = recorder()

    @Injectable()
    class Stuck implements HealthIndicator {
      checkHealth() {
        return new Promise<never>(() => {})
      }
    }
    const app = await createApp({ logger, providers: [Stuck], health: { timeout: 30 } })
    const response = await app.request('/health')

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ status: 'error', checks: { Stuck: { status: 'down' } } })
    expect(lines).toContainEqual([
      'warn',
      'Health check failed',
      { check: 'Stuck', error: expect.objectContaining({ message: expect.stringMatching(/30 ms/) }) },
    ])
    await app.close()
  })
})

describe('the console logger', () => {
  const written = () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
    vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line))
    return lines
  }

  test('writes a BigInt and an object that contains itself', () => {
    const lines = written()
    const circular: Record<string, unknown> = { name: 'loop' }
    circular.self = circular

    new ConsoleLogger().info('row', { id: 10n, circular })

    expect(JSON.parse(lines[0]!)).toMatchObject({
      message: 'row',
      id: '10',
      circular: { name: 'loop', self: '[Circular]' },
    })
  })

  test("keeps an error's own fields, and the errors of an AggregateError", () => {
    const lines = written()
    const refused = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'users_email_key',
    })

    new ConsoleLogger().error('failed', {
      error: new AggregateError([refused], 'two things', { cause: refused }),
    })

    const { error } = JSON.parse(lines[0]!)
    expect(error).toMatchObject({
      name: 'AggregateError',
      message: 'two things',
      cause: { message: 'duplicate key', code: '23505', constraint: 'users_email_key' },
      errors: [{ code: '23505' }],
    })
    expect(error.stack).toContain('AggregateError')
  })

  test("a field cannot take the place of the line's own level, time or message", () => {
    const lines = written()

    new ConsoleLogger().info('the real message', { message: 'from a field', level: 'fake', time: 'never' })

    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: 'info',
      message: 'the real message',
      _message: 'from a field',
      _level: 'fake',
      _time: 'never',
    })
    expect(JSON.parse(lines[0]!).time).toMatch(/^\d{4}-/)
  })

  test('the level decides what is written, and where', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logger = new ConsoleLogger({ level: 'info' })

    logger.debug('hidden')
    logger.info('out')
    logger.warn('err')
    logger.error('err')

    expect([log.mock.calls.length, error.mock.calls.length]).toEqual([1, 2])
  })
})

describe('the client', () => {
  test('a header of a call replaces the default one, whatever the case of its name', async () => {
    const sent: Array<string | null> = []
    const client = createClient<never>(
      { users: { create: { method: 'POST', path: '/users' } } },
      {
        headers: { Authorization: 'Bearer default', 'Content-Type': 'application/merge-patch+json' },
        fetch: (_url, init) => {
          const headers = new Headers(init?.headers)
          sent.push(headers.get('authorization'), headers.get('content-type'))
          return new Response('{}', { headers: { 'content-type': 'application/json' } })
        },
      },
    ) as unknown as { users: { create(input: object): Promise<unknown> } }

    await client.users.create({ body: { a: 1 }, headers: { authorization: 'Bearer call' } })

    expect(sent).toEqual(['Bearer call', 'application/merge-patch+json'])
  })
})

describe('plugins', () => {
  test('one plugin object can serve two apps, one after the other', async () => {
    let heard = 0
    const mail = createQueue('audit-mail')

    @Injectable()
    class Worker {
      @OnEvent('ping')
      on() {
        heard++
      }

      @Cron('0 0 1 1 *')
      job() {}

      @Consume(mail)
      work() {}
    }
    const plugins = [events(), schedule(), queues()]

    const first = await createApp({ logger: false, plugins, providers: [Worker] })
    await first.close()
    const second = await createApp({ logger: false, plugins, providers: [Worker] })
    await second.get(EventBus).emit('ping')

    expect(heard).toBe(1)
    expect(second.get(Scheduler)).not.toBe(first.get(Scheduler))
    expect(second.get(Queues)).not.toBe(first.get(Queues))
    await second.close()
  })

  test('a job, a listener or a consumer on a provider that is not a singleton stops the boot', async () => {
    const mail = createQueue('audit-scoped')

    @Injectable({ scope: Scope.REQUEST })
    class Jobs {
      @Cron('0 0 1 1 *')
      job() {}
    }

    @Injectable({ scope: Scope.TRANSIENT })
    class Listeners {
      @OnEvent('x')
      on() {}
    }

    @Injectable({ scope: Scope.REQUEST })
    class Consumers {
      @Consume(mail)
      work() {}
    }

    for (const [provider, plugin, what] of [
      [Jobs, schedule(), /Jobs .*scheduled job/s],
      [Listeners, events(), /Listeners .*@OnEvent/s],
      [Consumers, queues(), /Consumers .*@Consume/s],
    ] as const) {
      await expect(createApp({ logger: false, plugins: [plugin], providers: [provider] })).rejects.toThrow(
        what,
      )
    }
  })

  test('a singleton that is first created after the boot says what of it will not run', async () => {
    const { lines, logger } = recorder()

    @Injectable()
    class Late {
      onApplicationBootstrap() {}

      @OnEvent('ping')
      on() {}
    }

    @Injectable()
    class Plain {}

    @Controller({ path: 'late', scope: Scope.REQUEST })
    class LateController {
      late = inject(Late)
      plain = inject(Plain)

      @Get()
      get() {
        return 'ok'
      }
    }
    const app = await createApp({ logger, controllers: [LateController], plugins: [events()] })

    await app.request('/late')
    await app.request('/late')

    const warnings = lines.filter(([level]) => level === 'warn')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]![1]).toMatch(/Late was created after the app started/)
    expect(warnings[0]![1]).toMatch(/onApplicationBootstrap/)
    expect(warnings[0]![1]).toMatch(/@OnEvent/)
    await app.close()
  })
})

describe('queues', () => {
  test('the adapter is closed also when a consumer fails to stop', async () => {
    const mail = createQueue('audit-stop')
    let closed = 0
    const adapter: QueueAdapter = {
      add: async () => ({ id: '1' }),
      consume: async () => async () => {
        throw new Error('the worker would not close')
      },
      close: async () => {
        closed++
      },
    }

    @Injectable()
    class Worker {
      @Consume(mail)
      work() {}
    }
    const app = await createApp({ logger: false, plugins: [queues({ adapter })], providers: [Worker] })
    await app.close()

    expect(closed).toBe(1)
  })

  test('a payload schema that fails for another reason than the payload is retried', async () => {
    let checks = 0
    const done: unknown[] = []
    // By hand: a schema library may catch what a check throws and try again by itself.
    const schema: StandardSchemaV1<{ to: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => {
          // The first check is `add`; the second, the first attempt, cannot reach what it asks.
          if (++checks === 2) throw new Error('the database is down')
          return { value: value as { to: string } }
        },
      },
    }
    const mail = createQueue('audit-retry', schema, { attempts: 2, backoff: 1 })
    const adapter = memoryQueue()

    @Injectable()
    class Worker {
      @Consume(mail)
      work(payload: { to: string }) {
        done.push(payload)
      }
    }
    const app = await createApp({ logger: false, plugins: [queues({ adapter })], providers: [Worker] })
    await app.get(Queues).add(mail, { to: 'ada' })
    await adapter.idle()

    expect([checks, done]).toEqual([3, [{ to: 'ada' }]])
    expect(adapter.failed).toEqual([])
    await app.close()
  })

  test('BullMQ: a Redis that does not answer stops the boot with a reason', async () => {
    const { lines, logger } = recorder()
    const mail = createQueue('audit-offline')

    @Injectable()
    class Worker {
      @Consume(mail)
      work() {}
    }
    const booting = createApp({
      logger,
      providers: [Worker],
      // Nothing listens on port 1.
      plugins: [
        queues({ adapter: bullmq({ connection: { host: '127.0.0.1', port: 1 }, readyTimeout: 300 }) }),
      ],
    })

    await expect(booting).rejects.toThrow(/audit-offline.*Redis.*300 ms/s)
    expect(lines.some(([level, message]) => level === 'warn' && message === 'Queue worker error')).toBe(true)
  }, 15_000)
})

describe('events', () => {
  const fakeRedis = (subscribe: () => Promise<unknown>) => {
    const listeners = new Map<string, (value: never) => void>()
    let quits = 0
    return {
      emit: (event: string, value: unknown) => listeners.get(event)?.(value as never),
      quits: () => quits,
      client: {
        publish: async () => 1,
        duplicate: () => ({
          subscribe,
          on: (event: string, listener: (value: never) => void) => void listeners.set(event, listener),
          quit: async () => {
            quits++
          },
        }),
      },
    }
  }

  test('an error of the Redis connection is logged', async () => {
    const { lines, logger } = recorder()
    const redis = fakeRedis(async () => 1)
    const app = await createApp({
      logger,
      plugins: [events({ transport: redisTransport(redis.client as never) })],
    })

    redis.emit('error', new Error('connection lost'))

    expect(lines).toContainEqual([
      'warn',
      'Event transport error',
      { error: expect.objectContaining({ message: 'connection lost' }) },
    ])
    await app.close()
  })

  test('the connection is closed when it cannot subscribe', async () => {
    const redis = fakeRedis(async () => {
      throw new Error('NOPERM')
    })

    await expect(
      createApp({ logger: false, plugins: [events({ transport: redisTransport(redis.client as never) })] }),
    ).rejects.toThrow('NOPERM')
    expect(redis.quits()).toBe(1)
  })
})

describe('sign-in with a token', () => {
  test('a token whose payload is not an object means no caller', async () => {
    const { lines, logger } = recorder()

    @Controller('me')
    class Me {
      @Get()
      get() {
        return 'ok'
      }
    }
    const app = await createApp({
      logger,
      controllers: [Me],
      guards: [SignedIn],
      plugins: [jwtAuth({ secret: 'a-secret-for-this-test-only-0123456789', alg: 'HS256' })],
    })
    const part = (text: string) => Buffer.from(text).toString('base64url')

    for (const payload of ['null', '5', '"text"', '[]']) {
      const token = `${part('{"alg":"HS256","typ":"JWT"}')}.${part(payload)}.x`
      const response = await app.request('/me', { headers: { authorization: `Bearer ${token}` } })
      expect([payload, response.status]).toEqual([payload, 401])
    }
    expect(lines.filter(([level]) => level === 'error')).toEqual([])
    await app.close()
  })
})

describe('the OpenAPI document', () => {
  test('a route with an optional parameter is two paths', async () => {
    @Controller('files')
    class Files {
      @Get(':id?')
      get() {
        return {}
      }
    }
    const app = await createApp({ logger: false, controllers: [Files] })
    const { paths } = createOpenApiDocument(app, { info: { title: 't', version: '1' } })
    const operation = (path: string) => (paths[path] as Record<string, Record<string, unknown>>).get!

    expect(Object.keys(paths)).toEqual(['/files', '/files/{id}'])
    expect(operation('/files').parameters).toBeUndefined()
    expect(operation('/files/{id}').parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ])
    expect(operation('/files').operationId).not.toBe(operation('/files/{id}').operationId)
    await app.close()
  })

  test('a validation problem can be about a cookie', async () => {
    const app = await createApp({ logger: false })
    const { components } = createOpenApiDocument(app, { info: { title: 't', version: '1' } })
    const problem = components.schemas.ValidationProblem as {
      allOf: Array<{ properties: { errors: { items: { properties: { in: { enum: string[] } } } } } }>
    }

    expect(problem.allOf[1]!.properties.errors.items.properties.in.enum).toEqual([
      'params',
      'query',
      'headers',
      'cookies',
      'body',
    ])
    await app.close()
  })

  test('the warning about a schema without JSON Schema says why', async () => {
    const { lines, logger } = recorder()
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => {
            throw new Error('A date has no JSON Schema')
          },
        },
      },
    } as never

    @Controller('when')
    class When {
      @Post('', { body: schema })
      post() {
        return {}
      }
    }
    const app = await createApp({
      logger,
      controllers: [When],
      plugins: [openapi({ info: { title: 't', version: '1' } })],
    })
    await app.request('/openapi.json')

    expect(lines).toContainEqual([
      'warn',
      'OpenAPI: some schemas have no JSON Schema and are documented as any value',
      { schemas: ['When.post body: A date has no JSON Schema'] },
    ])
    await app.close()
  })
})
