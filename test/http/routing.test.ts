import { type Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { describe, expect, test } from 'vitest'
import {
  All,
  ConflictException,
  Controller,
  createApp,
  Delete,
  Get,
  Header,
  HttpCode,
  Injectable,
  type Input,
  inject,
  type LogFields,
  Logger,
  type OnRequestEnd,
  Post,
  Redirect,
  Scope,
  Use,
} from '../../src/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug(message: string, fields?: LogFields) {
    this.entries.push({ level: 'debug', message, fields })
  }
  info(message: string, fields?: LogFields) {
    this.entries.push({ level: 'info', message, fields })
  }
  warn(message: string, fields?: LogFields) {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields) {
    this.entries.push({ level: 'error', message, fields })
  }
}

describe('routing', () => {
  test('registers controller routes on Hono and injects services', async () => {
    @Injectable()
    class Greetings {
      greet(name: string) {
        return { message: `Hello, ${name}` }
      }
    }
    @Controller('hello')
    class HelloController {
      private greetings = inject(Greetings)

      @Get()
      index() {
        return { ok: true }
      }

      @Get(':name')
      hello({ params }: { params: { name: string } }) {
        return this.greetings.greet(params.name)
      }

      @Get('search/all')
      search({ query }: Input) {
        return { q: query.q }
      }
    }
    const app = await createApp({ controllers: [HelloController], prefix: 'api', logger: false })

    const index = await app.request('/api/hello')
    expect(index.status).toBe(200)
    expect(await index.json()).toEqual({ ok: true })
    expect(await (await app.request('/api/hello/Ada')).json()).toEqual({ message: 'Hello, Ada' })
    expect(await (await app.request('/api/hello/search/all?q=x')).json()).toEqual({ q: 'x' })
    expect(app.routes().map((route) => `${route.method} ${route.path}`)).toEqual([
      'GET /api/hello',
      'GET /api/hello/:name',
      'GET /api/hello/search/all',
    ])
  })

  test('status codes, headers, redirects and return values', async () => {
    @Controller()
    class Things {
      @Post('things')
      create() {
        return { id: 1 }
      }

      @Post('accepted')
      @HttpCode(202)
      accept() {
        return { queued: true }
      }

      @Delete('things/:id')
      remove() {}

      @Get('text')
      @Header('cache-control', 'no-store')
      @Header('x-two', '2')
      text() {
        return 'plain'
      }

      @Get('old')
      @Redirect('/new', 301)
      old() {}

      @Get('raw')
      raw() {
        return new Response('raw', { status: 418 })
      }

      @Get('async')
      async later() {
        await Promise.resolve()
        return { later: true }
      }

      @Get('context')
      context(_input: Input, c: import('hono').Context) {
        return c.json({ method: c.req.method }, 203)
      }
    }
    const app = await createApp({ controllers: [Things], logger: false })

    expect((await app.request('/things', { method: 'POST' })).status).toBe(201)
    expect((await app.request('/accepted', { method: 'POST' })).status).toBe(202)
    const removed = await app.request('/things/1', { method: 'DELETE' })
    expect(removed.status).toBe(204)
    expect(await removed.text()).toBe('')

    const text = await app.request('/text')
    expect(text.headers.get('content-type')).toMatch(/^text\/plain/)
    expect(text.headers.get('cache-control')).toBe('no-store')
    expect(text.headers.get('x-two')).toBe('2')
    expect(await text.text()).toBe('plain')

    const old = await app.request('/old')
    expect(old.status).toBe(301)
    expect(old.headers.get('location')).toBe('/new')

    expect((await app.request('/raw')).status).toBe(418)
    expect(await (await app.request('/async')).json()).toEqual({ later: true })
    expect((await app.request('/context')).status).toBe(203)
  })

  test('errors become problem+json', async () => {
    const logger = new MemoryLogger()
    @Controller('errors')
    class Errors {
      @Get('conflict')
      conflict() {
        throw new ConflictException('Email is taken')
      }

      @Get('extensions')
      extensions() {
        throw new ConflictException(
          { detail: 'Email is taken', field: 'email' },
          { headers: { 'retry-after': '5' } },
        )
      }

      @Get('crash')
      crash() {
        throw new Error('database password is hunter2')
      }

      @Get('async-crash')
      async asyncCrash() {
        throw new Error('later')
      }

      @Get('hono')
      hono() {
        throw new HTTPException(402, { message: 'Pay first' })
      }
    }
    const app = await createApp({ controllers: [Errors], logger })

    const conflict = await app.request('/errors/conflict')
    expect(conflict.status).toBe(409)
    expect(conflict.headers.get('content-type')).toBe('application/problem+json')
    expect(await conflict.json()).toEqual({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      detail: 'Email is taken',
    })

    const extensions = await app.request('/errors/extensions')
    expect(extensions.headers.get('retry-after')).toBe('5')
    expect(await extensions.json()).toMatchObject({ detail: 'Email is taken', field: 'email' })

    const crash = await app.request('/errors/crash')
    expect(crash.status).toBe(500)
    expect(await crash.text()).not.toContain('hunter2')
    expect(logger.entries.at(-1)).toMatchObject({ level: 'error', message: 'Unhandled error' })
    expect((await app.request('/errors/async-crash')).status).toBe(500)

    const hono = await app.request('/errors/hono')
    expect(hono.status).toBe(402)
    expect(await hono.json()).toMatchObject({ status: 402, detail: 'Pay first' })

    const missing = await app.request('/nope')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ title: 'Not Found', status: 404 })
  })

  test('@Use runs Hono middleware: app, controller, then route', async () => {
    const order: string[] = []
    const mark =
      (name: string): import('hono').MiddlewareHandler =>
      async (_c, next) => {
        order.push(name)
        await next()
      }
    @Controller('mw')
    @Use(mark('class-1'), mark('class-2'))
    class Middleware {
      @Get()
      @Use(mark('route-1'))
      @Use(mark('route-2'))
      index() {
        order.push('handler')
        return {}
      }
    }
    const app = await createApp({ controllers: [Middleware], middleware: [mark('app')], logger: false })
    await app.request('/mw')
    expect(order).toEqual(['app', 'class-1', 'class-2', 'route-1', 'route-2', 'handler'])
  })

  test('controllers inherit routes, and a subclass can replace a handler', async () => {
    abstract class Crud {
      @Get()
      list(): unknown {
        return ['base']
      }

      @Get('count')
      count() {
        return { count: 1 }
      }
    }
    @Controller('cats')
    class Cats extends Crud {
      override list() {
        return ['cat']
      }

      @Get('purr')
      purr() {
        return { purr: true }
      }
    }
    const app = await createApp({ controllers: [Cats], logger: false })
    expect(await (await app.request('/cats')).json()).toEqual(['cat'])
    expect(await (await app.request('/cats/count')).json()).toEqual({ count: 1 })
    expect(await (await app.request('/cats/purr')).json()).toEqual({ purr: true })
  })

  test('works on an existing Hono instance next to plain routes', async () => {
    const hono = new Hono()
    hono.get('/plain', (c) => c.text('plain'))
    @Controller('decorated')
    class Decorated {
      @Get()
      index() {
        return 'decorated'
      }
    }
    const app = await createApp({ controllers: [Decorated], hono, logger: false })
    expect(app.hono).toBe(hono)
    expect(await (await hono.request('/plain')).text()).toBe('plain')
    expect(await (await hono.request('/decorated')).text()).toBe('decorated')
  })

  test('a handler that returns a thenable is waited for, like one that returns a promise', async () => {
    // What a query builder is: an object with `then` that is not a Promise.
    const query = <T>(rows: () => T) => ({
      sql: 'select 1',
      // biome-ignore lint/suspicious/noThenProperty: a thenable is what this test is about
      then: (resolve: (value: T) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve().then(rows).then(resolve, reject),
    })
    const scoped: string[] = []

    @Injectable({ scope: Scope.REQUEST })
    class Unit implements OnRequestEnd {
      onRequestEnd(error?: unknown) {
        scoped.push(error ? 'failed' : 'done')
      }
    }

    @Controller('rows')
    class Rows {
      @Get('')
      list() {
        return query(() => [{ id: 1 }])
      }

      @Get('scoped')
      scoped(_input: unknown, c: Context) {
        app.resolve(Unit, c)
        return query(() => [{ id: 2 }])
      }

      @Get('broken')
      broken(_input: unknown, c: Context) {
        app.resolve(Unit, c)
        return query(() => {
          throw new ConflictException('refused')
        })
      }
    }
    const app = await createApp({ controllers: [Rows], logger: false })

    expect(await (await app.request('/rows')).json()).toEqual([{ id: 1 }])
    expect(await (await app.request('/rows/scoped')).json()).toEqual([{ id: 2 }])
    expect((await app.request('/rows/broken')).status).toBe(409)
    expect(scoped).toEqual(['done', 'failed'])
  })

  test('configuration mistakes fail at boot', async () => {
    class NotAController {}
    await expect(createApp({ controllers: [NotAController], logger: false })).rejects.toThrow(
      /no @Controller\(\)/,
    )

    @Controller('a')
    class One {
      @Get('x')
      x() {}
    }
    @Controller('a')
    class Two {
      @Get('x')
      y() {}
    }
    await expect(createApp({ controllers: [One, Two], logger: false })).rejects.toThrow(
      /duplicate route GET \/a\/x \(One\.x\) and GET \/a\/x \(Two\.y\)/,
    )
  })

  test('an @All() may answer what is left, but not hide a route that comes after it', async () => {
    @Controller('a')
    class Rest {
      @Get(':id')
      one() {
        return 'one'
      }
      @All(':name')
      rest() {
        return 'rest'
      }
    }
    const app = await createApp({ controllers: [Rest], logger: false })
    const answers = [await app.request('/a/1'), await app.request('/a/1', { method: 'DELETE' })]
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual(['one', 'rest'])

    @Controller('a')
    class Before {
      @All(':name')
      rest() {}
    }
    await expect(createApp({ controllers: [Before, Rest], logger: false })).rejects.toThrow(
      /GET \/a\/:id \(Rest\.one\) would never answer: ALL \/a\/:name \(Before\.rest\)/,
    )
  })
})
