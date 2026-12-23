// What a plugin can add to an app: providers, controllers, error mappers and events.
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createClientManifest } from '../src/client/manifest.js'
import { createEvent, EventBus, events, OnEvent } from '../src/events/index.js'
import {
  type App,
  type CanActivate,
  ConflictException,
  Controller,
  createApp,
  createMetaKey,
  createToken,
  type ErrorMapper,
  Get,
  getMembersWith,
  Injectable,
  type MemberContext,
  NotFoundException,
  type Plugin,
  Public,
  setMemberMeta,
} from '../src/index.js'
import { createOpenApiDocument } from '../src/openapi/index.js'
import {
  Consume,
  createQueue,
  type FailedJobEvent,
  JobFailed,
  queues,
  UnrecoverableJobError,
} from '../src/queue/index.js'

class NotInStock extends Error {}
class CardDeclined extends Error {}
class Timeout extends Error {}

@Controller('shop')
class ShopController {
  @Get(':what')
  fail(input: { params: { what: string } }) {
    if (input.params.what === 'stock') throw new NotInStock()
    if (input.params.what === 'card') throw new CardDeclined()
    if (input.params.what === 'timeout') throw new Timeout()
    throw new Error('unknown')
  }
}

describe('error mappers', () => {
  const stock: ErrorMapper = (error) =>
    error instanceof NotInStock ? new ConflictException('Not in stock') : undefined
  const card: ErrorMapper = (error) =>
    error instanceof CardDeclined ? new Response('declined', { status: 402 }) : undefined
  const status = async (app: App, what: string) => (await app.request(`/shop/${what}`)).status

  test('`mapError` takes an array: each is asked in turn, the first answer wins', async () => {
    const asked: string[] = []
    const first: ErrorMapper = (error) => {
      asked.push('first')
      return error instanceof NotInStock ? new NotFoundException() : undefined
    }
    const second: ErrorMapper = (error, c) => {
      asked.push('second')
      return stock(error, c) ?? card(error, c)
    }
    const app = await createApp({ controllers: [ShopController], mapError: [first, second], logger: false })

    expect(await status(app, 'stock')).toBe(404) // the first one answered
    expect(asked).toEqual(['first'])
    expect(await status(app, 'card')).toBe(402)
    expect(asked).toEqual(['first', 'first', 'second'])
    expect(await status(app, 'other')).toBe(500) // nobody answered
  })

  test("a plugin's mapper is asked after the app's, in the order of `plugins`", async () => {
    const order: string[] = []
    const tracing =
      (name: string, mapper: ErrorMapper): ErrorMapper =>
      (error, c) => {
        order.push(name)
        return mapper(error, c)
      }
    const payments: Plugin = { name: 'payments', mapError: tracing('payments', card) }
    const network: Plugin = {
      name: 'network',
      mapError: [
        tracing('network', (error) =>
          error instanceof Timeout ? new Response(null, { status: 504 }) : undefined,
        ),
      ],
    }
    const app = await createApp({
      controllers: [ShopController],
      plugins: [payments, network],
      mapError: tracing('app', stock),
      logger: false,
    })

    expect(await status(app, 'stock')).toBe(409)
    expect(order).toEqual(['app'])
    order.length = 0
    expect(await status(app, 'timeout')).toBe(504)
    expect(order).toEqual(['app', 'payments', 'network'])
  })

  test('a plugin alone can map errors', async () => {
    const app = await createApp({
      controllers: [ShopController],
      plugins: [{ name: 'payments', mapError: card }],
      logger: false,
    })
    expect(await status(app, 'card')).toBe(402)
  })
})

describe("a plugin's controllers", () => {
  @Controller('admin/jobs')
  class JobAdminController {
    @Get('', { response: z.array(z.object({ id: z.string() })) })
    list() {
      return [{ id: 'job-1' }]
    }

    @Get('ping')
    @Public()
    ping() {
      return 'pong'
    }
  }
  const admin: Plugin = { name: 'job-admin', controllers: [JobAdminController] }
  const signedIn: CanActivate = { canActivate: (context) => context.c.req.header('authorization') === 'yes' }

  test('are part of the app: prefix, guards, the route table, OpenAPI and the client', async () => {
    const app = await createApp({
      controllers: [ShopController],
      plugins: [admin],
      prefix: 'api',
      guards: [signedIn],
      versioning: { type: 'path', defaultVersion: '1' },
      requireGuards: true,
      logger: false,
    })

    expect((await app.request('/api/v1/admin/jobs')).status).toBe(403)
    const allowed = await app.request('/api/v1/admin/jobs', { headers: { authorization: 'yes' } })
    expect(await allowed.json()).toEqual([{ id: 'job-1' }])
    expect(await (await app.request('/api/v1/admin/jobs/ping')).text()).toBe('pong')

    expect(app.routes().map((route) => `${route.controller.name} ${route.path}`)).toEqual([
      'ShopController /api/v1/shop/:what',
      'JobAdminController /api/v1/admin/jobs',
      'JobAdminController /api/v1/admin/jobs/ping',
    ])
    const document = createOpenApiDocument(app, { info: { title: 'Shop', version: '1' } })
    expect(Object.keys(document.paths)).toContain('/api/v1/admin/jobs')
    expect(createClientManifest(app, { jobs: JobAdminController }).jobs?.list).toEqual({
      method: 'GET',
      path: '/api/v1/admin/jobs',
    })
    expect(app.versioning).toEqual({ type: 'path', defaultVersion: '1' })
  })

  test('a controller the app lists too is registered once, and a clash of routes stops the boot', async () => {
    const once = await createApp({ controllers: [JobAdminController], plugins: [admin], logger: false })
    expect(once.routes()).toHaveLength(2)

    @Controller('admin/jobs')
    class Clash {
      @Get()
      list() {
        return []
      }
    }
    await expect(createApp({ controllers: [Clash], plugins: [admin], logger: false })).rejects.toThrow(
      /duplicate route GET \/admin\/jobs/,
    )
  })
})

describe('two plugins and one token', () => {
  class Bus {
    constructor(readonly owner = 'a') {}
  }
  const Hooks = createToken<string>('Hooks')

  test('stop the boot with an error that names both', async () => {
    const a: Plugin = { name: 'a', providers: [{ provide: Bus, useValue: new Bus('a') }] }
    const b: Plugin = { name: 'b', providers: [{ provide: Bus, useValue: new Bus('b') }] }
    await expect(createApp({ plugins: [a, b], logger: false })).rejects.toThrow(
      'hino: the plugins "a" and "b" both provide Bus. Remove one of them, or give your own provider for it in `providers`, which replaces both.',
    )
    await expect(createApp({ plugins: [events(), events()], logger: false })).rejects.toThrow(
      'hino: the plugin "events" is in `plugins` twice, and both provide EventBus. List it once.',
    )
  })

  test("the app's own provider still replaces a plugin's, and lists are added to", async () => {
    const a: Plugin = {
      name: 'a',
      providers: [
        { provide: Bus, useValue: new Bus('a') },
        { provide: Hooks, useValue: 'from a', multi: true },
      ],
    }
    const b: Plugin = { name: 'b', providers: [{ provide: Hooks, useValue: 'from b', multi: true }] }
    const app = await createApp({
      plugins: [a, b],
      providers: [{ provide: Bus, useValue: new Bus('app') }],
      logger: false,
    })
    expect(app.get(Bus).owner).toBe('app')
    expect(app.getAll(Hooks)).toEqual(['from a', 'from b'])
  })
})

describe("a plugin's events", () => {
  const Work = createQueue<{ fail: 'never' | 'always' | 'now' }>('work', undefined, {
    attempts: 2,
    backoff: 1,
  })

  @Injectable()
  class Worker {
    @Consume(Work)
    run(payload: { fail: string }) {
      if (payload.fail === 'now') throw new UnrecoverableJobError('bad job')
      if (payload.fail === 'always') throw new Error('still broken')
    }
  }

  @Injectable()
  class Alerts {
    failed: FailedJobEvent[] = []

    @OnEvent(JobFailed)
    onFailed(job: FailedJobEvent) {
      this.failed.push(job)
    }
  }

  const failedOnce = async (plugins: Plugin[]) => {
    const app = await createApp({ providers: [Worker, Alerts], plugins, logger: false })
    const { Queues } = await import('../src/queue/index.js')
    const added = await app.get(Queues).add(Work, { fail: 'always' })
    await app.get(Queues).add(Work, { fail: 'never' })
    await app.get(Queues).add(Work, { fail: 'now' })
    await new Promise((done) => setTimeout(done, 60))
    await app.close()
    return { failed: app.get(Alerts).failed, id: added.id }
  }

  test('hino/queue emits JobFailed when a job has used its last attempt', async () => {
    const { failed, id } = await failedOnce([events(), queues()])
    expect(failed.map((job) => [job.queue, job.attempt, job.attempts, (job.error as Error).message])).toEqual(
      [
        ['work', 1, 2, 'bad job'], // unrecoverable: no second attempt
        ['work', 2, 2, 'still broken'], // told once, after the last attempt, not after the first
      ],
    )
    expect(failed[1]).toMatchObject({ id, payload: { fail: 'always' } })
  })

  test('the order of the two plugins does not matter', async () => {
    const { failed } = await failedOnce([queues(), events()])
    expect(failed).toHaveLength(2)
  })

  test('without events() nothing is emitted and nothing breaks', async () => {
    const { failed } = await failedOnce([queues()])
    expect(failed).toEqual([])
  })
})

describe('a plugin of your own', () => {
  // A decorator, a setup that collects the decorated methods, an event, and a clean stop.
  const Ticked = createEvent<{ name: string }>('ticker.ticked')
  const TICK = createMetaKey<number>('ticker.every')
  const Every =
    (ms: number) =>
    (_value: () => void, context: ClassMethodDecoratorContext): void =>
      setMemberMeta(context as MemberContext, TICK, ms)

  function ticker(): Plugin {
    const timers: Array<ReturnType<typeof setInterval>> = []
    const found: Array<{ name: string; every: number; run: () => void }> = []
    return {
      name: 'ticker',
      setup(app) {
        const bus = app.container.has(EventBus) ? app.get(EventBus) : undefined
        for (const instance of app.instances()) {
          if (typeof instance !== 'object' || instance === null) continue
          const cls = instance.constructor as new () => object
          for (const [member, every] of getMembersWith(cls, TICK)) {
            const name = `${cls.name}.${String(member)}`
            const method = (instance as Record<string | symbol, () => void>)[member]!
            found.push({
              name,
              every,
              run: () => {
                method.call(instance)
                void bus?.emit(Ticked, { name })
              },
            })
          }
        }
      },
      start() {
        for (const entry of found) timers.push(setInterval(entry.run, entry.every))
      },
      stop() {
        for (const timer of timers) clearInterval(timer)
      },
    }
  }

  test('collects decorated methods in setup, starts after bootstrap, emits, and stops on close', async () => {
    @Injectable()
    class Counter {
      count = 0
      seen: string[] = []

      @Every(5)
      tick() {
        this.count++
      }

      @OnEvent(Ticked)
      onTick(event: { name: string }) {
        this.seen.push(event.name)
      }
    }
    const app = await createApp({ providers: [Counter], plugins: [events(), ticker()], logger: false })
    await new Promise((done) => setTimeout(done, 40))
    await app.close()

    const counter = app.get(Counter)
    expect(counter.count).toBeGreaterThan(1)
    expect(counter.seen[0]).toBe('Counter.tick')
    const after = counter.count
    await new Promise((done) => setTimeout(done, 20))
    expect(counter.count).toBe(after) // stopped
  })
})
