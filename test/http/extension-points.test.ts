import { type Context, Hono, type Next } from 'hono'
import { stream } from 'hono/streaming'
import { describe, expect, test } from 'vitest'
import {
  App,
  type CanActivate,
  CONTEXT,
  ConflictException,
  Controller,
  createApp,
  createContextKey,
  type ExecutionContext,
  Get,
  Injectable,
  type InjectionToken,
  type Input,
  inject,
  type LoggerLike,
  type Middleware,
  NotFoundException,
  type OnRequestEnd,
  Public,
  Scope,
  Token,
  Use,
  UseGuards,
} from '../../src/index.js'

function recordingLogger() {
  const errors: Array<{ message: string; fields: unknown }> = []
  const logger: LoggerLike = {
    debug() {},
    info() {},
    warn() {},
    error: (message, fields) => void errors.push({ message, fields }),
  }
  return { logger, errors }
}

describe('mapError', () => {
  class UserNotFound extends Error {
    constructor(readonly id: string) {
      super(`No user ${id}`)
    }
  }
  class Teapot extends Error {}
  class Unknown extends Error {}

  @Controller('users')
  class UserController {
    @Get('missing')
    missing() {
      throw new UserNotFound('7')
    }

    @Get('teapot')
    teapot() {
      throw new Teapot()
    }

    @Get('unknown')
    async unknown() {
      throw new Unknown('secret detail')
    }

    @Get('conflict')
    conflict() {
      throw new ConflictException('Taken')
    }

    @Get('broken')
    broken() {
      throw new RangeError('mapper cannot handle this')
    }
  }

  async function build() {
    const seen: unknown[] = []
    const { logger, errors } = recordingLogger()
    const app = await createApp({
      controllers: [UserController],
      logger,
      mapError(error, c) {
        seen.push(error)
        if (error instanceof UserNotFound) return new NotFoundException(`${error.message} at ${c.req.path}`)
        if (error instanceof Teapot) return new Response('short and stout', { status: 418 })
        if (error instanceof RangeError) throw new Error('the mapper itself failed')
        return undefined
      },
    })
    return { app, seen, errors }
  }

  test('an error of the application becomes the mapped HTTP error', async () => {
    const { app, errors } = await build()
    const response = await app.request('/users/missing')
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'No user 7 at /users/missing',
    })
    expect(errors).toEqual([])
  })

  test('a mapped Response is sent as it is', async () => {
    const { app } = await build()
    const response = await app.request('/users/teapot')
    expect(response.status).toBe(418)
    expect(await response.text()).toBe('short and stout')
  })

  test('an error that is not mapped stays a 500 without details', async () => {
    const { app, errors } = await build()
    const response = await app.request('/users/unknown')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    })
    expect(errors.map((entry) => entry.message)).toEqual(['Unhandled error'])
  })

  test('an HttpException is not passed to the mapper', async () => {
    const { app, seen } = await build()
    const response = await app.request('/users/conflict')
    expect(response.status).toBe(409)
    expect(seen).toEqual([])
  })

  test('a mapper that throws leaves the error a 500 and is logged', async () => {
    const { app, errors } = await build()
    const response = await app.request('/users/broken')
    expect(response.status).toBe(500)
    expect(errors.map((entry) => entry.message)).toEqual(['mapError failed', 'Unhandled error'])
  })
})

describe('middleware classes', () => {
  @Injectable()
  class Clock {
    now() {
      return 1000
    }
  }

  @Injectable()
  class Stamp implements Middleware {
    private clock = inject(Clock)

    async use(c: Context, next: Next) {
      c.set('trail', [...(c.get('trail') ?? []), 'stamp'])
      await next()
      c.header('x-stamped-at', String(this.clock.now()))
    }
  }

  @Injectable()
  class Maintenance implements Middleware {
    use(c: Context) {
      return c.json({ maintenance: true }, 503)
    }
  }

  @Injectable({ scope: Scope.REQUEST })
  class PerRequest implements Middleware {
    static created = 0
    private c = inject(CONTEXT)

    constructor() {
      PerRequest.created += 1
    }

    async use(_c: Context, next: Next) {
      this.c.set('trail', [...(this.c.get('trail') ?? []), 'per-request'])
      await next()
    }
  }

  const plain = async (c: Context, next: Next) => {
    c.set('trail', [...(c.get('trail') ?? []), 'plain'])
    await next()
  }

  @Controller('reports')
  @Use(Stamp)
  class ReportController {
    @Get()
    @Use(plain, PerRequest)
    list(_input: unknown, c: Context) {
      return { trail: c.get('trail') }
    }

    @Get('closed')
    @Use(Maintenance)
    closed() {
      return { reached: true }
    }
  }

  test('a middleware class uses an injected service and runs in the order written', async () => {
    const app = await createApp({ controllers: [ReportController], logger: false })
    const response = await app.request('/reports')
    expect(await response.json()).toEqual({ trail: ['stamp', 'plain', 'per-request'] })
    expect(response.headers.get('x-stamped-at')).toBe('1000')
  })

  test('a middleware class can answer without calling next', async () => {
    const app = await createApp({ controllers: [ReportController], logger: false })
    const response = await app.request('/reports/closed')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ maintenance: true })
    expect(response.headers.get('x-stamped-at')).toBe('1000')
  })

  test('a singleton middleware class is created once at boot, a request-scoped one per request', async () => {
    PerRequest.created = 0
    const app = await createApp({ controllers: [ReportController], logger: false })
    expect(app.instances().some((instance) => instance instanceof Stamp)).toBe(true)
    expect(PerRequest.created).toBe(0)
    await app.request('/reports')
    await app.request('/reports')
    expect(PerRequest.created).toBe(2)
  })

  test('app middleware takes classes too, and a provider can replace one', async () => {
    @Controller()
    class PingController {
      @Get('ping')
      ping() {
        return 'pong'
      }
    }
    const app = await createApp({
      controllers: [PingController],
      middleware: [Stamp],
      providers: [{ provide: Clock, useValue: { now: () => 42 } }],
      logger: false,
    })
    const response = await app.request('/ping')
    expect(await response.text()).toBe('pong')
    expect(response.headers.get('x-stamped-at')).toBe('42')
    expect((await app.request('/nowhere')).headers.get('x-stamped-at')).toBe('42')
  })

  test('the route table lists middleware as it was given', async () => {
    const app = await createApp({ controllers: [ReportController], logger: false })
    const route = app.routes().find((entry) => entry.path === '/reports')
    expect(route?.middleware).toEqual([Stamp, plain, PerRequest])
  })
})

describe('typed request values', () => {
  interface User {
    name: string
  }
  const CurrentUser = createContextKey<User>('user')

  class SignedIn implements CanActivate {
    canActivate(context: ExecutionContext) {
      const name = context.c.req.header('x-user')
      if (name) CurrentUser.set(context.c, { name })
      return name !== undefined
    }
  }

  @Controller('me')
  @UseGuards(SignedIn)
  class MeController {
    @Get()
    me(_input: unknown, c: Context) {
      return { name: CurrentUser.get(c).name }
    }

    @Public()
    @Get('greeting')
    greeting(_input: unknown, c: Context) {
      return { hello: CurrentUser.find(c)?.name ?? 'stranger' }
    }

    @Public()
    @Get('mistake')
    mistake(_input: unknown, c: Context) {
      return CurrentUser.get(c)
    }
  }

  test('a handler reads what a guard set', async () => {
    const app = await createApp({ controllers: [MeController], logger: false })
    const response = await app.request('/me', { headers: { 'x-user': 'ada' } })
    expect(await response.json()).toEqual({ name: 'ada' })
  })

  test('find() returns undefined where nothing set the value', async () => {
    const app = await createApp({ controllers: [MeController], logger: false })
    expect(await (await app.request('/me/greeting')).json()).toEqual({ hello: 'stranger' })
  })

  test('get() on a route where nothing set the value is a 500 that names the key', async () => {
    const { logger, errors } = recordingLogger()
    const app = await createApp({ controllers: [MeController], logger })
    expect((await app.request('/me/mistake')).status).toBe(500)
    const fields = errors[0]?.fields as { error: Error }
    expect(fields.error.message).toContain('"user" was read before it was set')
  })

  test('a key reads a variable that Hono middleware set under the same name', async () => {
    const RequestNumber = createContextKey<number>('requestNumber')

    @Controller()
    class NumberController {
      @Get('number')
      number(_input: unknown, c: Context) {
        return { number: RequestNumber.get(c) }
      }
    }
    const app = await createApp({
      controllers: [NumberController],
      middleware: [
        async (c, next) => {
          c.set('requestNumber', 7)
          await next()
        },
      ],
      logger: false,
    })
    expect(await (await app.request('/number')).json()).toEqual({ number: 7 })
  })
})

describe('onRequestEnd', () => {
  let events: string[] = []

  @Injectable({ scope: Scope.REQUEST })
  class Connection implements OnRequestEnd {
    constructor() {
      events.push('connection created')
    }

    onRequestEnd(error?: unknown) {
      events.push(`connection ended${error ? ` with ${(error as Error).message}` : ''}`)
    }
  }

  @Injectable({ scope: Scope.REQUEST })
  class Transaction implements OnRequestEnd {
    readonly connection = inject(Connection)

    constructor() {
      events.push('transaction created')
    }

    async onRequestEnd(error?: unknown) {
      await Promise.resolve()
      events.push(`transaction ended${error ? ` with ${(error as Error).message}` : ''}`)
    }
  }

  @Injectable()
  class Around implements Middleware {
    async use(_c: Context, next: Next) {
      events.push('middleware before')
      await next()
      events.push('middleware after')
    }
  }

  class NeedsTransaction implements CanActivate {
    canActivate(context: ExecutionContext) {
      context.get(Transaction)
      return context.c.req.header('x-allowed') === 'yes'
    }
  }

  @Controller({ path: 'scoped', scope: Scope.REQUEST })
  class ScopedController {
    private transaction = inject(Transaction)

    @Get()
    ok() {
      events.push('handler')
      return { ok: this.transaction instanceof Transaction }
    }

    @Get('async')
    async later() {
      await Promise.resolve()
      events.push('handler')
      return { ok: true }
    }

    @Get('fails')
    fails() {
      throw new Error('boom')
    }

    @Get('fails-later')
    async failsLater() {
      await Promise.resolve()
      throw new NotFoundException('gone')
    }

    @Get('around')
    @Use(Around)
    around() {
      events.push('handler')
      return { ok: true }
    }

    @Get('around-fails')
    @Use(Around)
    aroundFails() {
      throw new Error('boom')
    }
  }

  @Controller('plain')
  class PlainController {
    private app = inject(App)

    @Get()
    none() {
      return { ok: true }
    }

    @Get('resolved')
    async resolved(_input: unknown, c: Context) {
      await Promise.resolve()
      this.app.resolve(Connection, c)
      return { ok: true }
    }

    @Get('guarded')
    @UseGuards(NeedsTransaction)
    guarded() {
      events.push('handler')
      return { ok: true }
    }
  }

  async function call(
    path: string,
    options: { middleware?: boolean; headers?: Record<string, string> } = {},
  ) {
    events = []
    const app = await createApp({
      controllers: [ScopedController, PlainController],
      middleware: options.middleware ? [Around] : [],
      logger: false,
    })
    const response = await app.request(path, { headers: options.headers })
    return { response, events }
  }

  test('runs once, last created first, after the handler', async () => {
    const { response, events } = await call('/scoped')
    expect(await response.json()).toEqual({ ok: true })
    expect(events).toEqual([
      'connection created',
      'transaction created',
      'handler',
      'transaction ended',
      'connection ended',
    ])
  })

  test('runs after an async handler', async () => {
    const { events } = await call('/scoped/async')
    expect(events.slice(-3)).toEqual(['handler', 'transaction ended', 'connection ended'])
  })

  test('receives the error when the handler threw', async () => {
    const { response, events } = await call('/scoped/fails')
    expect(response.status).toBe(500)
    expect(events.slice(-2)).toEqual(['transaction ended with boom', 'connection ended with boom'])
  })

  test('receives an HttpException thrown after an await', async () => {
    const { response, events } = await call('/scoped/fails-later')
    expect(response.status).toBe(404)
    expect(events.slice(-2)).toEqual(['transaction ended with gone', 'connection ended with gone'])
  })

  test('runs for an instance that a guard created, also when the guard refuses', async () => {
    const allowed = await call('/plain/guarded', { headers: { 'x-allowed': 'yes' } })
    expect(allowed.events).toEqual([
      'connection created',
      'transaction created',
      'handler',
      'transaction ended',
      'connection ended',
    ])
    const refused = await call('/plain/guarded')
    expect(refused.response.status).toBe(403)
    expect(refused.events.slice(-2)).toEqual([
      'transaction ended with Forbidden',
      'connection ended with Forbidden',
    ])
  })

  test('runs for an instance that a singleton controller resolved in the handler', async () => {
    const { events } = await call('/plain/resolved')
    expect(events).toEqual(['connection created', 'connection ended'])
  })

  test.each([true, false])('runs for a mounted router without guards (public: %s)', async (open) => {
    events = []
    const app = await createApp({
      mount: [
        {
          path: 'mounted',
          public: open,
          router: () => {
            const app = inject(App)
            return new Hono()
              .get('/', (c) => {
                app.resolve(Connection, c)
                return c.json({ ok: true })
              })
              .get('/fails', (c) => {
                app.resolve(Connection, c)
                throw new Error('boom')
              })
          },
        },
      ],
      logger: false,
    })
    expect(await (await app.request('/mounted')).json()).toEqual({ ok: true })
    expect(events).toEqual(['connection created', 'connection ended'])
    events = []
    expect((await app.request('/mounted/fails')).status).toBe(500)
    expect(events).toEqual(['connection created', 'connection ended with boom'])
  })

  test('a request without request-scoped instances calls nothing', async () => {
    const { response, events } = await call('/plain')
    expect(await response.json()).toEqual({ ok: true })
    expect(events).toEqual([])
  })

  test('runs after route middleware has finished', async () => {
    const { events } = await call('/scoped/around')
    expect(events).toEqual([
      'middleware before',
      'connection created',
      'transaction created',
      'handler',
      'middleware after',
      'transaction ended',
      'connection ended',
    ])
  })

  test('receives the error behind route middleware', async () => {
    const { response, events } = await call('/scoped/around-fails')
    expect(response.status).toBe(500)
    expect(events.slice(-3)).toEqual([
      'middleware after',
      'transaction ended with boom',
      'connection ended with boom',
    ])
  })

  test('runs once after app middleware has finished', async () => {
    const { events } = await call('/scoped/around', { middleware: true })
    expect(events).toEqual([
      'middleware before',
      'middleware before',
      'connection created',
      'transaction created',
      'handler',
      'middleware after',
      'middleware after',
      'transaction ended',
      'connection ended',
    ])
  })

  test('a hook that throws is logged and the others still run', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class Faulty implements OnRequestEnd {
      connection = inject(Connection)

      onRequestEnd() {
        throw new Error('cannot release')
      }
    }

    @Controller({ path: 'faulty', scope: Scope.REQUEST })
    class FaultyController {
      faulty = inject(Faulty)

      @Get()
      ok() {
        return { ok: true }
      }
    }
    events = []
    const { logger, errors } = recordingLogger()
    const app = await createApp({ controllers: [FaultyController], logger })
    const response = await app.request('/faulty')
    expect(response.status).toBe(200)
    expect(errors.map((entry) => entry.message)).toEqual(['Faulty.onRequestEnd failed'])
    expect(events).toEqual(['connection created', 'connection ended'])
  })

  describe('a provider that is first asked for after the end', () => {
    const POOLED = new Token<Connection>('POOLED')

    @Injectable({ scope: Scope.REQUEST })
    class Holder {
      readonly connection = inject(Connection)
    }

    @Injectable({ scope: Scope.REQUEST })
    class Plain {}

    @Injectable({ scope: Scope.REQUEST })
    class Late implements OnRequestEnd {
      readonly connection = inject.lazy(Connection)

      onRequestEnd() {
        this.connection()
      }
    }

    @Controller({ path: 'late', scope: Scope.REQUEST })
    class LateController {
      readonly connection = inject.lazy(Connection)

      @Get()
      ok() {
        return { ok: true }
      }

      @Get('hook')
      hook(_input: Input, c: Context) {
        app.resolve(Late, c)
        return { ok: true }
      }

      @Get('other')
      other() {
        throw new Error('boom')
      }

      @Get('fails')
      fails() {
        this.connection()
        throw new Error('boom')
      }

      @Get('early')
      early(_input: Input, c: Context) {
        app.resolve(Connection, c)
        return { ok: true }
      }
    }

    /** A singleton that resolves nothing: the request has no scope when it ends. */
    @Controller('bare')
    class BareController {
      @Get()
      ok() {
        return { ok: true }
      }

      @Get('fails')
      fails() {
        throw new Error('boom')
      }

      @Get('stream')
      stream(_input: Input, c: Context) {
        if (c.req.query('early') !== undefined) app.resolve(Connection, c)
        return stream(c, async (out) => {
          await new Promise((resolve) => setTimeout(resolve, 5))
          try {
            app.resolve(Connection, c)
            await out.write('made')
          } catch (error) {
            await out.write((error as Error).message)
          }
        })
      }
    }

    const SAME = new Token<Connection>('SAME')

    let app: App
    /** Asks for the token at the two places of a plugin that come after the end. */
    const askLate = async (token: InjectionToken, path = '/late') => {
      events = []
      const { logger, errors } = recordingLogger()
      const said: string[] = []
      const ask = (c: Context) => {
        try {
          said.push(app.resolve(token, c) ? 'made' : 'nothing')
        } catch (error) {
          said.push((error as Error).message)
        }
      }
      app = await createApp({
        controllers: [LateController, BareController],
        providers: [
          { provide: SAME, useFactory: () => inject(Connection), scope: Scope.REQUEST },
          { provide: POOLED, useFactory: () => new Connection(), scope: Scope.REQUEST },
        ],
        plugins: [
          {
            name: 'late',
            aroundRequest: async (c, next) => {
              await next()
              ask(c)
              app.whenRequestEnds(c, () => ask(c))
            },
          },
        ],
        logger,
      })
      expect((await app.request(path)).status).toBe(200)
      return { app, said, errors: errors.map((entry) => entry.message) }
    }

    test('is refused when it has the hook, before it holds anything', async () => {
      const refusal = expect.stringMatching(
        /request-scoped Connection was resolved after its request had ended/,
      )
      expect((await askLate(Connection)).said).toEqual([refusal, refusal])
      expect(events).toEqual([])
      // Also behind another provider.
      expect((await askLate(Holder)).said).toEqual([refusal, refusal])
      expect(events).toEqual([])
    })

    test('is ended at once when only what its factory made says that it has the hook', async () => {
      const refusal = expect.stringMatching(/request-scoped .*POOLED.* was resolved after/)
      expect((await askLate(POOLED)).said).toEqual([refusal, refusal])
      const both = ['connection created', 'connection ended']
      expect(events).toEqual([...both, ...both])
    })

    test('is refused in an onRequestEnd too, which is logged', async () => {
      expect((await askLate(Plain, '/late/hook')).errors).toEqual(['Late.onRequestEnd failed'])
      expect(events).toEqual([])
    })

    test('is refused too when the request had resolved nothing before', async () => {
      const { said } = await askLate(Connection, '/bare')
      const refusal = expect.stringMatching(/Connection was resolved after its request had ended/)
      expect(said).toEqual([refusal, refusal])
      expect(events).toEqual([])
    })

    test('is refused in the callback of a stream of Hono, unless the handler resolved it', async () => {
      const refusal = expect.stringMatching(/Connection was resolved after its request had ended/)
      for (const [path, expected] of [
        ['/bare/stream', refusal],
        ['/bare/stream?early', 'made'],
      ] as const) {
        const { app } = await askLate(Plain)
        events = []
        expect(await (await app.request(path)).text()).toEqual(expected)
        expect(events).toEqual(expected === 'made' ? ['connection created', 'connection ended'] : [])
      }
    })

    test('is made by a factory that gives what the request has already, and not ended again', async () => {
      const { said } = await askLate(SAME, '/late/early')
      expect(said).toEqual(['made', 'made'])
      expect(events).toEqual(['connection created', 'connection ended'])
    })

    describe.each([
      ['without middleware', []],
      ['with middleware', [(_c: Context, next: Next) => next()]],
    ])('by what renders an error, %s', (_name, middleware) => {
      const failing = async (more: Partial<Parameters<typeof createApp>[0]>, path: string) => {
        events = []
        const app = await createApp({
          controllers: [BareController, LateController],
          providers: [{ provide: SAME, useFactory: () => inject(Connection), scope: Scope.REQUEST }],
          middleware,
          logger: false,
          ...more,
        })
        return app.request(path)
      }

      test.each([
        ['mapError', Connection, '/bare/fails'],
        ['mapError, when the request had others', Connection, '/late/other'],
        ['mapError, through a factory', SAME, '/bare/fails'],
      ])('is made and ended for %s', async (_what, token, path) => {
        let app: App | undefined
        const answer = await failing(
          {
            plugins: [
              {
                name: 'keep',
                setup: (made) => {
                  app = made
                },
              },
            ],
            mapError: (error, c) => {
              app!.resolve(token as InjectionToken, c)
              events.push('mapped')
              return new ConflictException((error as Error).message)
            },
          },
          path,
        )
        expect(answer.status).toBe(409)
        expect(events).toEqual(['connection created', 'mapped', 'connection ended with boom'])
      })

      test('is not ended twice when the handler had it', async () => {
        let app: App | undefined
        const answer = await failing(
          {
            plugins: [
              {
                name: 'keep',
                setup: (made) => {
                  app = made
                },
              },
            ],
            mapError: (_error, c) => {
              app!.resolve(Connection, c)
              return new ConflictException()
            },
          },
          '/late/fails',
        )
        expect(answer.status).toBe(409)
        expect(events).toEqual(['connection created', 'connection ended with boom'])
      })
    })

    test('is made for the answer to an unknown path, also on an instance of the app', async () => {
      @Controller({ path: 'versioned', version: '1' })
      class VersionedController {
        @Get()
        ok() {
          return { ok: true }
        }
      }
      for (const hono of [undefined, new Hono()]) {
        events = []
        let made: App | undefined
        const app = await createApp({
          controllers: [VersionedController],
          versioning: { type: 'header', header: 'x-version' },
          ...(hono && { hono }),
          logger: false,
          renderProblem: (problem, c) => {
            made!.resolve(Connection, c)
            return c.json(problem, 404)
          },
        })
        made = app
        expect((await app.request('/nowhere')).status).toBe(404)
        expect(events).toEqual(['connection created', 'connection ended'])
        // Its route lets a request for another version pass.
        events = []
        expect((await app.request('/versioned', { headers: { 'x-version': '2' } })).status).toBe(404)
        expect(events).toEqual(['connection created', 'connection ended'])
      }
    })

    test('is made after `c.notFound()` in a handler that still runs', async () => {
      let made: App | undefined
      const goOn = async (c: Context) => {
        const answer = await c.notFound()
        made!.resolve(Connection, c)
        events.push('handler done')
        return answer
      }

      @Controller('asks')
      class AskingController {
        @Get()
        ask(_input: Input, c: Context) {
          return goOn(c)
        }
      }
      const app = await createApp({ controllers: [AskingController], logger: false })
      made = app
      app.hono.get('/plain', (c) => goOn(c))
      app.hono.get('/plain-next', (c, _next) => goOn(c))
      events = []
      expect((await app.request('/asks')).status).toBe(404)
      expect(events).toEqual(['connection created', 'handler done', 'connection ended'])
      for (const path of ['/plain', '/plain-next']) {
        events = []
        expect((await app.request(path)).status).toBe(404)
        // Nothing ends the request of a plain Hono route.
        expect(events).toEqual(['connection created', 'handler done'])
      }
    })

    test('is made in the middleware of an app that has another one mounted', async () => {
      const inner = await createApp({ controllers: [BareController], logger: false })
      for (const path of ['/in/bare', '/in/bare/fails', '/in/nowhere']) {
        events = []
        let made: App | undefined
        const app = await createApp({
          mount: [{ path: '/in', router: inner.hono, public: true }],
          middleware: [
            async (c, next) => {
              await next()
              made!.resolve(Connection, c)
              events.push('middleware done')
            },
          ],
          logger: false,
        })
        made = app
        expect((await app.request(path)).status).toBe({ '/in/bare': 200, '/in/bare/fails': 500 }[path] ?? 404)
        const error =
          path === '/in/bare/fails' ? expect.stringMatching(/^connection ended/) : 'connection ended'
        expect(events).toEqual(['connection created', 'middleware done', error])
      }
    })

    test('is ended once when a factory gives the instance of another provider', async () => {
      @Controller({ path: 'twice', scope: Scope.REQUEST })
      class TwiceController {
        readonly connection = inject(SAME)

        @Get()
        ok() {
          return { ok: true }
        }
      }
      const app = await createApp({
        controllers: [TwiceController],
        providers: [{ provide: SAME, useFactory: () => inject(Connection), scope: Scope.REQUEST }],
        logger: false,
      })
      events = []
      await app.request('/twice')
      expect(events).toEqual(['connection created', 'connection ended'])
    })

    test('is made when it has no hook, and one that was made before is still given', async () => {
      expect((await askLate(Plain)).said).toEqual(['made', 'made'])
      expect((await askLate(Connection, '/late/early')).said).toEqual(['made', 'made'])
      expect(events).toEqual(['connection created', 'connection ended'])
    })
  })
})
