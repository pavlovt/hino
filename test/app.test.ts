import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  App,
  ConfigError,
  Controller,
  createApp,
  createConfig,
  createToken,
  Get,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type Plugin,
} from '../src/index.js'
import { createTestApp } from '../src/testing/index.js'

describe('lifecycle', () => {
  test('bootstrap hooks run in creation order, shutdown hooks in reverse, once', async () => {
    const events: string[] = []
    @Injectable()
    class Db implements OnApplicationBootstrap, OnApplicationShutdown {
      onApplicationBootstrap() {
        events.push('db:up')
      }
      async onApplicationShutdown(signal?: string) {
        await Promise.resolve()
        events.push(`db:down:${signal}`)
      }
    }
    @Injectable()
    class Cache implements OnApplicationBootstrap, OnApplicationShutdown {
      db = inject(Db)
      onApplicationBootstrap() {
        events.push('cache:up')
      }
      onApplicationShutdown() {
        events.push('cache:down')
      }
    }
    @Controller()
    class Home {
      cache = inject(Cache)
      @Get()
      index() {
        return {}
      }
    }
    const plugin: Plugin = {
      name: 'probe',
      setup: () => void events.push('plugin:setup'),
      start: () => void events.push('plugin:start'),
      stop: () => void events.push('plugin:stop'),
    }
    const app = await createApp({ controllers: [Home], plugins: [plugin], logger: false })
    expect(events).toEqual(['plugin:setup', 'db:up', 'cache:up', 'plugin:start'])

    await Promise.all([app.close('SIGTERM'), app.close('SIGTERM')])
    expect(events.slice(4)).toEqual(['plugin:stop', 'cache:down', 'db:down:SIGTERM'])
  })

  test('providers listed in `providers` are created even when nothing injects them', async () => {
    let started = false
    @Injectable()
    class Worker implements OnApplicationBootstrap {
      onApplicationBootstrap() {
        started = true
      }
    }
    const app = await createApp({ providers: [Worker], logger: false })
    expect(started).toBe(true)
    expect(app.get(Worker)).toBeInstanceOf(Worker)
    expect(app.get(App)).toBe(app)
    expect(app.get(Logger)).toBe(app.logger)
  })

  test('a failed boot shuts down what was already created', async () => {
    const events: string[] = []
    @Injectable()
    class Db implements OnApplicationShutdown {
      onApplicationShutdown() {
        events.push('db:down')
      }
    }
    @Injectable()
    class Broken implements OnApplicationBootstrap {
      db = inject(Db)
      onApplicationBootstrap() {
        throw new Error('cannot start')
      }
    }
    await expect(createApp({ providers: [Broken], logger: false })).rejects.toThrow('cannot start')
    expect(events).toEqual(['db:down'])
  })

  test('health endpoint reports every indicator', async () => {
    let dbUp = true
    @Injectable()
    class Db implements HealthIndicator {
      checkHealth() {
        if (!dbUp) throw new Error('connection refused')
        return { latencyMs: 2 }
      }
    }
    @Injectable()
    class Cache implements HealthIndicator {
      async checkHealth() {}
    }
    const app = await createApp({ providers: [Db, Cache], health: true, logger: false })
    const healthy = await app.request('/health')
    expect(healthy.status).toBe(200)
    expect(await healthy.json()).toEqual({
      status: 'ok',
      checks: { Db: { status: 'up', detail: { latencyMs: 2 } }, Cache: { status: 'up' } },
    })
    dbUp = false
    const unhealthy = await app.request('/health')
    expect(unhealthy.status).toBe(503)
    expect(await unhealthy.json()).toMatchObject({ status: 'error', checks: { Db: { status: 'down' } } })
  })
})

describe('config', () => {
  const schema = z.object({ DATABASE_URL: z.url(), PORT: z.coerce.number().default(3000) })

  test('is validated when the app boots and injected typed', async () => {
    const Env = createConfig(schema, { source: { DATABASE_URL: 'postgres://localhost/app', PORT: '8080' } })
    @Injectable()
    class Db {
      env = inject(Env)
    }
    const app = await createApp({ providers: [Db], logger: false })
    expect(app.get(Db).env).toEqual({ DATABASE_URL: 'postgres://localhost/app', PORT: 8080 })
    expect(Object.isFrozen(app.get(Env))).toBe(true)
  })

  test('boot fails with every invalid value listed', async () => {
    const Env = createConfig(schema, { name: 'environment', source: { PORT: 'abc' } })
    @Injectable()
    class Db {
      env = inject(Env)
    }
    const boot = createApp({ providers: [Db], logger: false })
    await expect(boot).rejects.toBeInstanceOf(ConfigError)
    await expect(boot).rejects.toThrow(/invalid environment:\n {2}DATABASE_URL: .+\n {2}PORT: /)
  })
})

describe('createTestApp', () => {
  test('overrides replace real providers, tokens and config', async () => {
    const Env = createConfig(z.object({ REGION: z.string() }), { source: {} })
    const CLOCK = createToken<() => number>('CLOCK', { factory: () => Date.now })
    @Injectable()
    class Mailer {
      send(to: string) {
        return `sent to ${to}`
      }
    }
    @Controller('invites')
    class Invites {
      private mailer = inject(Mailer)
      private env = inject(Env)
      private now = inject(CLOCK)

      @Get(':email')
      invite({ params }: { params: { email: string } }) {
        return { result: this.mailer.send(params.email), region: this.env.REGION, at: this.now() }
      }
    }
    const app = await createTestApp({
      controllers: [Invites],
      overrides: [
        { provide: Mailer, useValue: { send: (to: string) => `fake to ${to}` } },
        { provide: Env, useValue: { REGION: 'test' } },
        { provide: CLOCK, useValue: () => 42 },
      ],
    })
    expect(await (await app.request('/invites/a@b.c')).json()).toEqual({
      result: 'fake to a@b.c',
      region: 'test',
      at: 42,
    })
  })
})
