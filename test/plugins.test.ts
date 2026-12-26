// What a plugin can add to an app: providers, controllers, error mappers and events.
import type { Context, MiddlewareHandler, Next } from 'hono'
import { Hono } from 'hono'
import { requestId } from 'hono/request-id'
import { describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { createClientManifest } from '../src/client/manifest.js'
import { createEvent, EventBus, events, OnEvent } from '../src/events/index.js'
import type { InnerSteps } from '../src/http/router.js'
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
  Header,
  Injectable,
  type Input,
  inject,
  type MemberContext,
  type Middleware,
  NotFoundException,
  type OnRequestEnd,
  type Plugin,
  Post,
  Public,
  type RouteSteps,
  Scope,
  Sse,
  setMemberMeta,
  Use,
  UseGuards,
  type ValidatedInput,
  type Work,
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
import { Cron, Scheduler, schedule } from '../src/schedule/index.js'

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

  test('hinojs/queue emits JobFailed when a job has used its last attempt', async () => {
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
    const counter = app.get(Counter)
    // Not a fixed time: on a busy machine the timer is late.
    await vi.waitFor(() => expect(counter.count).toBeGreaterThan(1), { timeout: 4_000 })
    await app.close()

    expect(counter.count).toBeGreaterThan(1)
    expect(counter.seen[0]).toBe('Counter.tick')
    const after = counter.count
    await new Promise((done) => setTimeout(done, 20))
    expect(counter.count).toBe(after) // stopped
  })
})

describe("a plugin's middleware", () => {
  const order: string[] = []
  const step =
    (name: string): MiddlewareHandler =>
    async (_c, next) => {
      order.push(`${name} in`)
      await next()
      order.push(`${name} out`)
    }

  @Controller('things')
  @Use(step('controller'))
  class ThingController {
    @Get()
    @Use(step('route'))
    @UseGuards(() => {
      order.push('guard')
      return true
    })
    list(_input: Input, c: Context) {
      order.push('handler')
      return { requestId: c.get('requestId'), seenBy: c.get('seenBy') }
    }
  }

  test("runs after the app's own, in plugin order, and before a route's middleware and guards", async () => {
    const first: Plugin = { name: 'first', middleware: [step('first')] }
    const second: Plugin = { name: 'second', middleware: [step('second a'), step('second b')] }

    order.length = 0
    const one = await createApp({ controllers: [ThingController], plugins: [first], logger: false })
    await one.request('/things')
    expect(order).toEqual([
      'first in',
      'controller in',
      'route in',
      'guard',
      'handler',
      'route out',
      'controller out',
      'first out',
    ])

    order.length = 0
    const two = await createApp({
      controllers: [ThingController],
      middleware: [step('app')],
      plugins: [second, first],
      accessLog: true,
      logger: false,
    })
    await two.request('/things')
    expect(order.slice(0, 6)).toEqual([
      'app in',
      'second a in',
      'second b in',
      'first in',
      'controller in',
      'route in',
    ])
    expect(order.at(-1)).toBe('app out')
  })

  test('a middleware class injects a service, and reads what the app set before it', async () => {
    @Injectable()
    class Visits {
      ids: unknown[] = []
    }
    @Injectable()
    class Tracing implements Middleware {
      private visits = inject(Visits)

      async use(c: Context, next: Next) {
        // The app's requestId() ran first, so the id is there.
        this.visits.ids.push(c.get('requestId'))
        c.set('seenBy', 'tracing')
        await next()
      }
    }
    const tracing: Plugin = { name: 'tracing', middleware: [Tracing] }
    const app = await createApp({
      controllers: [ThingController],
      middleware: [requestId()],
      plugins: [tracing],
      logger: false,
    })

    const response = await app.request('/things', { headers: { 'x-request-id': 'req-1' } })
    expect(await response.json()).toEqual({ requestId: 'req-1', seenBy: 'tracing' })
    expect(app.get(Visits).ids).toEqual(['req-1'])
  })

  test('an entry the app also lists runs once, where the app put it', async () => {
    const early = step('plugin')
    const plugin: Plugin = { name: 'early', middleware: [early, step('plugin rest')] }
    const other: Plugin = { name: 'other', middleware: [early] } // the same function: still once

    order.length = 0
    const app = await createApp({
      controllers: [ThingController],
      middleware: [early, step('app')],
      plugins: [plugin, other],
      logger: false,
    })
    await app.request('/things')
    expect(order.filter((entry) => entry.endsWith(' in')).slice(0, 4)).toEqual([
      'plugin in',
      'app in',
      'plugin rest in',
      'controller in',
    ])
    expect(order.filter((entry) => entry === 'plugin in')).toHaveLength(1)
  })

  test('a plain Hono route that a plugin adds in setup, and a 404, pass through it too', async () => {
    const pages: Plugin = {
      name: 'pages',
      middleware: [step('pages')],
      setup: (app) => void app.hono.get('/page', (c) => c.text('a page')),
    }
    order.length = 0
    const app = await createApp({ plugins: [pages], logger: false })
    expect(await (await app.request('/page')).text()).toBe('a page')
    expect(order).toEqual(['pages in', 'pages out'])
    expect((await app.request('/nowhere')).status).toBe(404)
    expect(order).toEqual(['pages in', 'pages out', 'pages in', 'pages out'])
  })

  test('the request scope still ends once, after the outermost middleware', async () => {
    const ended: string[] = []
    @Injectable({ scope: Scope.REQUEST })
    class Session implements OnRequestEnd {
      onRequestEnd() {
        ended.push('session')
      }
    }
    @Controller({ path: 'scoped', scope: Scope.REQUEST })
    class ScopedController {
      private session = inject(Session)

      @Get()
      get() {
        return { ok: this.session !== undefined }
      }
    }
    const after: Plugin = {
      name: 'after',
      middleware: [
        async (_c, next) => {
          await next()
          ended.push('plugin middleware done')
        },
      ],
    }
    // The app has no middleware of its own: the plugin's is the outermost one.
    const app = await createApp({ controllers: [ScopedController], plugins: [after], logger: false })
    expect(await (await app.request('/scoped')).json()).toEqual({ ok: true })
    expect(ended).toEqual(['plugin middleware done', 'session'])
  })
})

describe('what a plugin runs around the work of the app', () => {
  const around = (name: string, order: string[]): Plugin => ({
    name,
    async aroundRequest(c, next, app) {
      order.push(`${name} in ${app.routePattern(c)}`)
      await next()
      app.whenRequestEnds(c, () => void order.push(`${name} out ${c.res.status}`))
    },
    async aroundWork(work, run) {
      order.push(`${name} in ${work.kind} ${work.name}`)
      try {
        return await run()
      } finally {
        order.push(`${name} out`)
      }
    },
    logFields: () => ({ [name]: order.length }),
  })

  test('requests: outside the access log and all middleware, the first plugin outermost', async () => {
    const order: string[] = []
    const app = await createApp({
      plugins: [around('a', order), around('b', order)],
      middleware: [
        async (_c, next) => {
          order.push('middleware')
          await next()
        },
      ],
      accessLog: true,
      health: true,
      logger: {
        debug() {},
        info: (message, fields) => void order.push(`${message} ${Object.keys(fields ?? {}).slice(0, 2)}`),
        warn() {},
        error() {},
      },
    })
    await app.request('/health')
    expect(order).toEqual([
      'a in /health',
      'b in /health',
      'middleware',
      'Request a,b',
      'b out 200',
      'a out 200',
    ])
    await app.close()
  })

  test('work: also that of a plugin of your own, and without such a plugin there is nothing', async () => {
    const order: string[] = []
    const app = await createApp({ plugins: [around('a', order), around('b', order)], logger: false })
    const work: Work = { kind: 'import.file', name: 'users', detached: true }
    const result = await app._aroundWork!(work, async () => {
      order.push('run')
      return 5
    })
    expect(result).toBe(5)
    expect(order).toEqual(['a in import.file users', 'b in import.file users', 'run', 'b out', 'a out'])
    await app.close()

    const plain = await createApp({ plugins: [events()], logger: false })
    expect(plain._aroundWork).toBeUndefined()
    await plain.close()
  })

  test('a failure goes through to the outermost, and is logged once', async () => {
    const seen: unknown[] = []
    const errors: string[] = []
    const watch: Plugin = {
      name: 'watch',
      aroundWork: (_work, run) =>
        run().catch((error) => {
          seen.push(error)
          throw error
        }),
    }
    const app = await createApp({
      plugins: [watch, events()],
      logger: { debug() {}, info() {}, warn() {}, error: (message) => void errors.push(message) },
    })
    const failure = new Error('no')
    app.get(EventBus).on('x', () => {
      throw failure
    })
    await app.get(EventBus).emit('x')
    expect(seen).toEqual([failure])
    expect(errors).toEqual(['Event listener failed'])
    await app.close()
  })

  /** An app whose error lines are kept, with `Bus` events and the plugins given. */
  const logged = async (...plugins: Plugin[]) => {
    const errors: Array<[message: string, error: string]> = []
    const app = await createApp({
      controllers: [Watched],
      plugins: [...plugins, events()],
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (message, fields) => void errors.push([message, (fields?.error as Error)?.message]),
      },
    })
    return { app, errors }
  }
  @Controller()
  class Watched {
    @Get('one')
    one() {
      return 'one'
    }

    @Get('open')
    @Sse()
    async *open() {
      yield 1
    }
  }

  const faults: Array<[string, NonNullable<Plugin['aroundWork']>, string]> = [
    [
      'throws before the work',
      async () => {
        throw new Error('early')
      },
      'early',
    ],
    [
      'throws after the work',
      async (_work, run) => {
        await run()
        throw new Error('late')
      },
      'late',
    ],
    [
      'returns without the work',
      (async () => undefined) as unknown as NonNullable<Plugin['aroundWork']>,
      'It returned without calling run()',
    ],
    [
      'runs the work twice',
      async (_work, run) => {
        await run()
        return run()
      },
      'run() was called a second time, which is refused',
    ],
  ]
  test.each(faults)('a plugin that %s: the work runs once and keeps its result', async (_, fault, reason) => {
    const { app, errors } = await logged({ name: 'faulty', aroundWork: fault })
    const line = ['Plugin faulty: aroundWork failed', reason]
    const work: Work = { kind: 'import.file', name: 'users', detached: true }
    let ran = 0
    expect(await app._aroundWork!(work, async () => ++ran)).toBe(1)
    expect(ran).toBe(1)
    expect(errors).toEqual([line])

    const failure = new Error('the work failed')
    const failing = app._aroundWork!(work, async () => {
      ran++
      throw failure
    })
    await expect(failing).rejects.toBe(failure)
    expect(ran).toBe(2)
    await app.close()
  })

  test('a plugin that keeps the result, or the error, to itself does not change it', async () => {
    const { app } = await logged({
      name: 'keeps',
      aroundWork: (_work, run) =>
        run().then(
          () => undefined as never,
          () => undefined as never,
        ),
    })
    const work: Work = { kind: 'import.file', name: 'users', detached: true }
    expect(await app._aroundWork!(work, async () => 5)).toBe(5)
    await expect(app._aroundWork!(work, () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await app.close()
  })

  test('schedules and events log a plugin that fails, and run', async () => {
    let ticks = 0
    @Injectable()
    class Jobs {
      @Cron('0 0 1 1 *', { name: 'yearly' })
      tick() {
        ticks++
      }
    }
    const errors: unknown[] = []
    const app = await createApp({
      providers: [Jobs],
      plugins: [
        {
          name: 'faulty',
          aroundWork: async () => {
            throw new Error('early')
          },
        },
        events(),
        schedule(),
      ],
      logger: { debug() {}, info() {}, warn() {}, error: (message) => void errors.push(message) },
    })
    await app.get(Scheduler).run('yearly')
    expect(ticks).toBe(1)
    expect(errors).toEqual(['Plugin faulty: aroundWork failed'])
    let heard = 0
    app.get(EventBus).on('x', () => void heard++)
    await app.get(EventBus).emit('x')
    expect(heard).toBe(1)
    expect(errors).toEqual(['Plugin faulty: aroundWork failed', 'Plugin faulty: aroundWork failed'])
    await app.close()
  })

  test('a request is answered whatever aroundRequest does wrong', async () => {
    const { app, errors } = await logged(
      {
        name: 'early',
        aroundRequest: () => {
          throw new Error('early')
        },
      },
      { name: 'silent', aroundRequest: () => {} },
      {
        name: 'late',
        aroundRequest: async (_c, next) => {
          await next()
          throw new Error('late')
        },
      },
    )
    const response = await app.request('/one')
    expect([response.status, await response.text()]).toEqual([200, 'one'])
    expect(errors).toEqual([
      ['Plugin early: aroundRequest failed', 'early'],
      ['Plugin silent: aroundRequest failed', 'It returned without calling run()'],
      ['Plugin late: aroundRequest failed', 'late'],
    ])
    await app.close()
  })

  test.each([
    ['rejects', () => Promise.reject(new Error('no'))],
    [
      'throws',
      () => {
        throw new Error('no')
      },
    ],
  ])('a whenRequestEnds callback that %s is logged, the others run, and the app closes', async (_, done) => {
    const ended: string[] = []
    const { app, errors } = await logged({
      name: 'ends',
      async aroundRequest(c, next, app) {
        await next()
        app.whenRequestEnds(c, done)
        app.whenRequestEnds(c, () => void ended.push(c.req.path))
      },
    })
    for (const path of ['/one', '/open']) {
      const response = await app.request(path)
      expect(response.status).toBe(200)
      await response.text()
    }
    await app.close()
    expect(ended).toEqual(['/one', '/open'])
    expect(errors).toEqual([
      ['A whenRequestEnds callback failed', 'no'],
      ['A whenRequestEnds callback failed', 'no'],
    ])
  })

  test('closing does not wait for a stream whose end cannot even be logged', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class Session implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('no')
      }
    }
    @Controller({ path: 'held', scope: Scope.REQUEST })
    class Held {
      private session = inject(Session)

      @Get()
      @Sse()
      async *open() {
        yield this.session !== undefined
      }
    }
    const app = await createApp({
      controllers: [Held],
      logger: {
        debug() {},
        info() {},
        warn() {},
        error() {
          throw new Error('the disk is full')
        },
      },
    })
    const response = await app.request('/held')
    await response.text().catch(() => {})
    await app.close()
  }, 3_000)

  test('closing does not wait for a stream that could not start for its headers', async () => {
    @Controller()
    class Bad {
      @Get('bad')
      @Sse()
      @Header('x-bad', 'a\nb')
      async *open() {
        yield 1
      }
    }
    const app = await createApp({ controllers: [Bad], logger: false })
    expect((await app.request('/bad')).status).toBe(500)
    await app.close()
  }, 3_000)

  test('a line is written without the fields of a logFields that throws', async () => {
    const lines: unknown[] = []
    const app = await createApp({
      plugins: [
        {
          name: 'faulty',
          logFields: () => {
            throw new Error('no')
          },
        },
        { name: 'fine', logFields: () => ({ pid: 1 }) },
      ],
      logger: { debug() {}, info: (...line) => void lines.push(line), warn() {}, error() {} },
    })
    app.logger.info('hello', { a: 1 })
    expect(lines).toEqual([['hello', { pid: 1, a: 1 }]])
    await app.close()
  })

  test('the pattern of a route is not that of a wildcard in front of it', async () => {
    const seen: Array<string | undefined> = []
    const hono = new Hono()
    hono.get('*', (_c, next) => next())
    hono.get('/static/*', (_c, next) => next())
    const app = await createApp({
      hono,
      controllers: [Watched],
      plugins: [
        {
          name: 'sees',
          async aroundRequest(c, next, app) {
            seen.push(app.routePattern(c))
            await next()
          },
        },
      ],
      logger: false,
    })
    app.hono.get('/static/about', (c) => c.text('about'))
    app.hono.get('/files/*', (c) => c.text('a file'))
    for (const path of ['/one', '/static/about', '/files/a.css']) await app.request(path)
    expect(seen).toEqual(['/one', '/static/about', '/files/*'])
    await app.close()
  })
})

describe('a plugin around the handler', () => {
  const log: string[] = []
  const step =
    (name: string): MiddlewareHandler =>
    async (c, next) => {
      log.push(name)
      await next()
      log.push(`${name} after ${c.res.status}${c.error ? `, ${c.error.message}` : ''}`)
    }
  const around: Plugin = {
    name: 'around',
    route: (route): InnerSteps | undefined =>
      route.path.startsWith('/things')
        ? {
            before: step('before'),
            afterGuards: () => void log.push('afterGuards'),
            aroundHandler: async (c, next) => {
              if (c.req.query('kept')) return c.text('kept')
              return step('around')(c, next)
            },
          }
        : undefined,
  }
  const query = { query: z.object({ kept: z.string().optional(), n: z.coerce.number().default(0) }) }

  @Injectable({ scope: Scope.REQUEST })
  class Unit implements OnRequestEnd {
    onRequestEnd(error?: unknown) {
      log.push(`end ${error instanceof Error ? error.message : 'well'}`)
    }
  }
  @Controller({ path: 'things', scope: Scope.REQUEST })
  @Use(step('middleware'))
  class Things {
    unit = inject(Unit)
    @Get('', query)
    @UseGuards(({ c }) => {
      log.push('guard')
      return c.req.header('x-out') === undefined
    })
    list() {
      log.push('handler')
      return []
    }
    @Get('fails')
    fails() {
      throw new ConflictException('failed')
    }
    @Get('stream')
    @Sse()
    async *stream({ signal }: Input) {
      yield signal.aborted
    }
  }
  const get = async (path: string, init?: RequestInit) => {
    log.length = 0
    const app = await createApp({ controllers: [Things], plugins: [around], logger: false })
    const response = await app.request(path, init)
    return { status: response.status, text: await response.text() }
  }

  test('runs behind the guards, and in front of the validation', async () => {
    expect((await get('/things')).status).toBe(200)
    const outside = ['before', 'middleware', 'guard', 'afterGuards']
    const back = ['middleware after 200', 'before after 200']
    expect(log).toEqual([...outside, 'around', 'handler', 'around after 200', ...back, 'end well'])
    expect((await get('/things?n=x')).status).toBe(400)
    expect(log).toContain('around after 400, Request validation failed')
    expect(log).not.toContain('handler')
  })

  test('may answer without the handler, and is not asked when a guard refuses', async () => {
    expect(await get('/things?kept=1')).toEqual({ status: 200, text: 'kept' })
    expect(log).not.toContain('handler')
    expect((await get('/things?kept=1', { headers: { 'x-out': '1' } })).status).toBe(403)
    expect(log).not.toContain('afterGuards')
  })

  test('sees the answer of an error, and the request ends with that error', async () => {
    expect((await get('/things/fails')).status).toBe(409)
    expect(log).toContain('around after 409, failed')
    expect(log.at(-1)).toBe('end failed')
  })

  test('leaves a stream its signal', async () => {
    expect((await get('/things/stream')).text).toContain('data: false')
  })
})

describe('a plugin that needs the validated input', () => {
  const order = {
    params: z.object({ id: z.coerce.number() }),
    query: z.object({ dry: z.stringbool().default(false) }),
    body: z.object({ total: z.number(), note: z.string().trim() }),
  }

  function app(afterValidation: NonNullable<RouteSteps['afterValidation']>, log: unknown[] = []) {
    @Controller('orders')
    class OrderController {
      @Post(':id', order)
      add({ body }: Input<typeof order>) {
        log.push(body)
        return { total: body.total }
      }
      @Get(':id')
      one({ params }: Input) {
        return params
      }
    }
    const plugin: Plugin = {
      name: 'input',
      route: () => ({ afterValidation, problems: { 409: 'Refused by the plugin' } }),
    }
    return createApp({ controllers: [OrderController], plugins: [plugin], logger: false })
  }
  const post = (body: unknown) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

  test('gets what the handler gets, the same object, before the handler', async () => {
    const seen: ValidatedInput[] = []
    const log: unknown[] = []
    const { hono } = await app(async (_c, input) => {
      await Promise.resolve()
      expect(log).toEqual([])
      seen.push(input)
    }, log)
    const request = new Request(
      'http://localhost/orders/7?dry=yes',
      post({ total: 5, note: ' hi ', more: 1 }),
    )
    expect((await hono.fetch(request)).status).toBe(201)
    const [input] = seen
    expect([input!.params, input!.query, input!.body]).toEqual([
      { id: 7 },
      { dry: true },
      { total: 5, note: 'hi' },
    ])
    expect(input!.body).toBe(log[0])
  })

  test('does not run for a request that the validation refuses', async () => {
    const step = vi.fn()
    const built = await app(step)
    expect((await built.request('/orders/7', post({ total: 'x' }))).status).toBe(400)
    expect(step).not.toHaveBeenCalled()
  })

  test('refuses the request by throwing, and the handler does not run', async () => {
    const log: unknown[] = []
    const built = await app(() => {
      throw new ConflictException('Not twice')
    }, log)
    expect((await built.request('/orders/7', post({ total: 5, note: '' }))).status).toBe(409)
    expect(log).toEqual([])
  })

  test('has what the request says on a route without schemas, whose body is not read', async () => {
    const seen: unknown[] = []
    const built = await app((_c, { params, query, body }) => void seen.push(params, query, body))
    expect(await (await built.request('/orders/7?a=1')).json()).toEqual({ id: '7' })
    expect(seen).toEqual([{ id: '7' }, { a: '1' }, undefined])
  })
})
