import { buildSchema } from 'graphql'
import { type Context, Hono } from 'hono'
import { mount as mountApp } from 'hono/mount'
import { describe, expect, test } from 'vitest'
import { graphql } from '../src/graphql/index.js'
import {
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Post,
  Render,
  UseGuards,
  VIEW_RENDERER,
  type ViewRenderer,
} from '../src/index.js'
import { mcp } from '../src/mcp/index.js'
import { rateLimit } from '../src/rate-limit/index.js'

function schema() {
  const built = buildSchema('type Query { hello: String }')
  built.getQueryType()!.getFields().hello!.resolve = () => 'hi'
  return built
}

describe('media-type versioning', () => {
  @Controller({ path: 'users', version: '1' })
  class One {
    @Get()
    list() {
      return 'one'
    }
  }
  @Controller({ path: 'users', version: '2' })
  class Two {
    @Get()
    list() {
      return 'two'
    }
  }

  test('reads the name of the parameter in any case, and a value in quotes', async () => {
    const app = await createApp({
      controllers: [One, Two],
      versioning: { type: 'media-type' },
      logger: false,
    })
    for (const accept of ['application/json;V=2', 'application/json; v="2"', 'text/html, x/y;V="2";q=1']) {
      const response = await app.request('/users', { headers: { accept } })
      expect(await response.text(), accept).toBe('two')
    }
    await app.close()
  })
})

describe('the error page', () => {
  const renderer: ViewRenderer = {
    render: (view) => view,
    check: () => {},
    errorView: () => 'error',
  }

  @Controller()
  class CatchAll {
    @Get(':slug{.+}')
    @Render('page')
    page() {
      return {}
    }
  }

  const failing = () => {
    throw new Error('down')
  }

  test('is not for a route that is not a controller’s, in front of a @Render() catch-all', async () => {
    const app = await createApp({
      controllers: [CatchAll],
      providers: [{ provide: VIEW_RENDERER, useValue: renderer }],
      hono: new Hono().get('/plain', failing),
      mount: [{ path: '/api', router: new Hono().get('/thing', failing).post('/thing', failing) }],
      logger: false,
    })
    for (const [path, method] of [
      ['/api/thing', 'GET'],
      ['/api/thing', 'POST'],
      ['/plain', 'GET'],
    ] as const) {
      const response = await app.request(path, { method })
      expect(response.headers.get('content-type'), path).toBe('application/problem+json')
    }
    await app.close()
  })

  test('is still for the catch-all behind a router’s middleware, and for what a router leaves to it', async () => {
    @Controller('pages')
    class Broken {
      @Get(':id')
      @Render('page')
      page(): never {
        throw new Error('down')
      }
    }
    const app = await createApp({
      controllers: [Broken],
      providers: [{ provide: VIEW_RENDERER, useValue: renderer }],
      mount: [
        {
          path: '/pages',
          router: new Hono()
            .use(async (_c, next) => next())
            .get('/:id', async (_c, next) => next())
            .get('/other', (c) => c.text('other')),
        },
      ],
      logger: false,
    })
    const response = await app.request('/pages/1')
    expect([response.status, await response.text()]).toEqual([500, 'error'])
    await app.close()
  })
})

describe('two mounted routers at one path', () => {
  const router = (text: string) => new Hono().get('/x', (c) => c.text(text))
  const boot = (options: Parameters<typeof createApp>[0]) => createApp({ logger: false, ...options })

  test('stop the boot when the second can never answer', async () => {
    await expect(
      boot({
        mount: [
          { path: '/a', router: router('first') },
          { path: '/a', router: router('second') },
        ],
      }),
    ).rejects.toThrow('the router mounted at /a would never answer')
    await expect(
      boot({
        plugins: [mcp({ name: 'one', version: '1' }), mcp({ name: 'two', version: '1' })],
      }),
    ).rejects.toThrow('the router mounted at /mcp would never answer')
    const options = { schema: schema() }
    await expect(boot({ plugins: [graphql(options), graphql(options)] })).rejects.toThrow(
      'the router mounted at /graphql would never answer',
    )
  })

  test('boot as before when each answers something', async () => {
    const app = await boot({
      mount: [
        { path: '/a', router: router('first') },
        // Its own path, and one that the first has too.
        { path: '/a', router: router('second').get('/y', (c) => c.text('y')) },
        // Behind a handler that passes the request on.
        { path: '/b', router: new Hono().get('/x', async (_c, next) => next()) },
        { path: '/b', router: router('b') },
        // Nothing but middleware.
        { path: '/b', router: new Hono().use(async (_c, next) => next()) },
      ],
    })
    expect(await (await app.request('/a/x')).text()).toBe('first')
    expect(await (await app.request('/a/y')).text()).toBe('y')
    expect(await (await app.request('/b/x')).text()).toBe('b')
    await app.close()
  })

  test('boot when the second answers something through all() or mount()', async () => {
    const second = () => router('second')
    const app = await boot({
      mount: [
        { path: '/api', router: router('first').use('/seen/*', async (_c, next) => next()) },
        { path: '/api', router: second().all('/rpc/*', (c) => c.text('rpc')) },
        {
          path: '/api',
          router: second().all(
            '/mounted/*',
            mountApp(() => new Response('mounted')),
          ),
        },
        {
          path: '/api',
          router: second().all(
            '/exact',
            mountApp(() => new Response('exact')),
          ),
        },
        { path: '/api', router: second().all('/seen/*', (c) => c.text('seen')) },
      ],
    })
    for (const [path, text] of [
      ['rpc/x', 'rpc'],
      ['mounted/x', 'mounted'],
      ['exact', 'exact'],
      ['seen/x', 'seen'],
    ]) {
      expect(await (await app.request(`/api/${path}`)).text(), path).toBe(text)
    }
    await app.close()
  })

  test('stop the boot when its all() is answered in front of it too', async () => {
    const both = () => router('x').all('/rpc/*', (c) => c.text('rpc'))
    await expect(
      boot({
        mount: [
          { path: '/a', router: both() },
          { path: '/a', router: both() },
        ],
      }),
    ).rejects.toThrow('the router mounted at /a would never answer')
  })

  test('a `:` inside a segment is a letter, and two such paths are two', async () => {
    const posts = (path: string) => new Hono().post(path, (c) => c.text(path))
    @Controller('batch')
    class Batch {
      @Post('items:batchGet')
      get() {
        return 'get'
      }

      @Post('items:batchDelete')
      delete() {
        return 'delete'
      }
    }
    const app = await boot({
      controllers: [Batch],
      mount: [
        { path: '/api', router: posts('/items:batchGet') },
        { path: '/api', router: posts('/items:batchDelete') },
      ],
    })
    for (const prefix of ['api', 'batch']) {
      const response = await app.request(`/${prefix}/items:batchDelete`, { method: 'POST' })
      expect(await response.text(), prefix).toContain('elete')
    }
    await app.close()
  })
})

describe('the GraphiQL page and a guard that runs at a path itself', () => {
  const refuse = () => false
  const boot = (prefix: string, ui: string) => {
    @Controller(prefix)
    @UseGuards(refuse)
    class Files {
      @Get()
      one() {
        return 1
      }
    }
    return createApp({
      controllers: [Files],
      guardUnknownPaths: true,
      plugins: [
        graphql({
          schema: schema(),
          introspection: true,
          ui,
        }),
      ],
      logger: false,
    })
  }

  test('may be below it, when the guards do not run there', async () => {
    const app = await boot('files/:id{[0-9]+}?', '/files/graphiql')
    expect((await app.request('/files/graphiql')).status).toBe(200)
    // The guards are at the path in front, and below a number.
    expect((await app.request('/files')).status).toBe(403)
    expect((await app.request('/files/1/more')).status).toBe(403)
    await app.close()
  })

  test('may not be where they run', async () => {
    await expect(boot('files/:id?', '/files/graphiql')).rejects.toThrow('guards run for every path under')
    await expect(boot('files/*', '/files/graphiql')).rejects.toThrow('guards run for every path under')
    await expect(boot('files/:id{[0-9]+}?', '/files')).rejects.toThrow('guards run for every path under')
    await expect(boot('files/:id{[0-9]+}?', '/files/1')).rejects.toThrow('guards run for every path under')
  })
})

describe('a limit by user', () => {
  const signedIn = ({ c }: ExecutionContext) => {
    c.set('user', c.req.header('x-user'))
    return true
  }

  @Controller('things')
  @UseGuards(signedIn)
  class Things {
    @Get()
    list() {
      return []
    }
  }

  test('counts the user of a controller below the path of a public mounted router', async () => {
    const app = await createApp({
      controllers: [Things],
      plugins: [rateLimit({ limit: 2, window: 60_000, key: (c: Context) => c.get('user') })],
      mount: [{ path: '/', router: new Hono(), public: true }],
      logger: false,
    })
    const as = async (user: string, address: string) => {
      const env = { incoming: { socket: { remoteAddress: address } } }
      return (await app.request('/things', { headers: { 'x-user': user } }, env)).status
    }
    expect([
      await as('ada', '203.0.113.1'),
      await as('ada', '203.0.113.2'),
      await as('ada', '203.0.113.3'),
      await as('bob', '203.0.113.4'),
    ]).toEqual([200, 200, 429, 200])
    await app.close()
  })
})
