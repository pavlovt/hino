// A call of a tool, a resource or a prompt reaches the route it was made for, or none.

import { AsyncLocalStorage } from 'node:async_hooks'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { methodOverride } from 'hono/method-override'
import { mount } from 'hono/mount'
import { beforeEach, describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  All,
  type App,
  type AppOptions,
  Controller,
  createApp,
  Delete,
  Get,
  type Input,
  inject,
  Post,
  App as TheApp,
  Use,
  UseGuards,
  Version,
} from '../../src/index.js'
import { mcp, Prompt, Resource, Tool, tools } from '../../src/mcp/index.js'

let ran: string[] = []
beforeEach(() => {
  ran = []
})
const byId = { params: z.object({ id: z.string() }) }

@Controller('/users')
class UserController {
  @Get('/export')
  exportAll() {
    ran.push('export')
    return { secret: true }
  }
  @Delete('/purge')
  purge() {
    ran.push('purge')
  }
  @All('/any')
  any() {
    ran.push('any')
    return {}
  }
  @Tool({ name: 'user', description: 'One user' })
  @Resource({ uri: 'app://users/{id}', description: 'One user' })
  @Get('/:id', byId)
  one({ params }: Input<typeof byId>) {
    ran.push('one')
    return { id: params.id }
  }
  @Tool({ name: 'remove', description: 'Removes one' })
  @Delete('/:id', byId)
  remove() {
    ran.push('remove')
    return {}
  }
}

const connect = async (app: App, headers: Record<string, string> = {}) => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: async (input, init) => app.fetch(new Request(input as string | URL, init)),
      requestInit: { headers },
    }),
  )
  return client
}
const make = (options: AppOptions = {}) =>
  createApp({ controllers: [UserController], logger: false, ...options })
const call = (app: App, name: string, input: object, headers: Record<string, string> = {}) =>
  tools(app)
    .find((tool) => tool.name === name)!
    .execute(input as Record<string, unknown>, { headers })

describe('a call reaches its own route or none', () => {
  test('a route with a fixed path beside it is not called', async () => {
    const app = await make()
    expect(await call(app, 'user', { id: '7' })).toMatchObject({ status: 200, data: { id: '7' } })
    for (const [name, id] of [
      ['user', 'export'],
      ['user', 'any'],
      ['remove', 'purge'],
      ['remove', 'any'],
    ] as const) {
      const result = await call(app, name, { id })
      expect(result).toMatchObject({ status: 404, isError: true, data: { title: 'Not Found', status: 404 } })
    }
    expect(ran).toEqual(['one'])
  })

  test('over MCP: a tool, and a resource by its template', async () => {
    const app = await make({ plugins: [mcp({ name: 'a', version: '1' })] })
    const client = await connect(app)
    expect(await client.callTool({ name: 'user', arguments: { id: 'export' } })).toMatchObject({
      isError: true,
    })
    await expect(client.readResource({ uri: 'app://users/export' })).rejects.toMatchObject({ code: -32002 })
    expect(await client.readResource({ uri: 'app://users/8' })).toMatchObject({
      contents: [{ text: '{"id":"8"}' }],
    })
    expect(ran).toEqual(['one'])
  })

  test('over MCP: a prompt', async () => {
    @Controller('/prompts')
    class PromptController {
      @Post('/internal') internal() {
        ran.push('internal')
        return 'secret'
      }
      @Prompt({ name: 'ask', description: 'Asks' })
      @Post('/:topic')
      ask() {
        return 'asked'
      }
    }
    const app = await make({ controllers: [PromptController], plugins: [mcp({ name: 'a', version: '1' })] })
    const client = await connect(app)
    await expect(client.getPrompt({ name: 'ask', arguments: { topic: 'internal' } })).rejects.toThrow()
    expect(await client.getPrompt({ name: 'ask', arguments: { topic: 'x' } })).toMatchObject({
      messages: [{ content: { text: 'asked' } }],
    })
    expect(ran).toEqual([])
  })

  test.each([
    ['get', (router: Hono) => router.get('/internal', (c) => c.text('secret'))],
    ['all', (router: Hono) => router.all('/internal', (c) => c.text('secret'))],
    ['all with next', (router: Hono) => router.all('/internal', async (c, _next) => c.text('secret'))],
    ['a pattern', (router: Hono) => router.get('/:name{[a-z]+}', (c) => c.text('secret'))],
    ['any name', (router: Hono) => router.get('/:name', (c) => c.text('secret'))],
    [
      'an error handler of its own',
      (router: Hono) => router.get('/internal', (c) => c.text('secret')).onError((_e, c) => c.text('x')),
    ],
  ])('a mounted router is not called: %s', async (_name, add) => {
    const router = new Hono()
    add(router)
    const app = await make({ mount: [{ path: '/users', router }] })
    expect((await app.request('/users/internal')).status).toBe(200)
    expect(await call(app, 'user', { id: 'internal' })).toMatchObject({ status: 404 })
  })

  test('nor a route of the Hono instance, a handler of every method, or the health endpoint', async () => {
    const hono = new Hono()
    hono.get('/users/plain', (c) => c.text('secret'))
    hono.all('/users/foreign/*', async (c, _next) => c.text('secret'))
    @Controller()
    class RootController {
      @Tool({ name: 'page', description: 'A page' })
      @Get('/:name')
      page() {
        return { page: true }
      }
    }
    const app = await make({ hono, health: true, controllers: [UserController, RootController] })
    for (const id of ['plain', 'foreign']) {
      expect(await call(app, 'user', { id })).toMatchObject({ status: 404 })
    }
    expect(await call(app, 'page', { name: 'health' })).toMatchObject({ status: 404 })
    expect(await call(app, 'page', { name: 'about' })).toMatchObject({ data: { page: true } })
  })

  test('a value that the pattern of the parameter refuses', async () => {
    @Controller('/items')
    class ItemController {
      @Tool({ name: 'item', description: 'One item' })
      @Get('/:id{[0-9]+}')
      item({ params }: { params: { id: string } }) {
        return { id: params.id }
      }
      @Tool({ name: 'file', description: 'One file' })
      @Get('/file/:name{[^/]+}')
      file({ params }: { params: { name: string } }) {
        return { name: params.name }
      }
      @Get('/admin') admin() {
        ran.push('admin')
        return {}
      }
      @Tool({ name: 'maybe', description: 'With or without' })
      @Get('/maybe/:part?')
      maybe({ params }: { params: { part?: string } }) {
        return { part: params.part ?? 'none' }
      }
    }
    const app = await make({ controllers: [ItemController] })
    expect(await call(app, 'item', { id: 'admin' })).toMatchObject({ status: 404 })
    expect(await call(app, 'item', { id: '12' })).toMatchObject({ data: { id: '12' } })
    // The pattern has a slash in it, which is no end of a segment.
    expect(await call(app, 'file', { name: 'a b.txt' })).toMatchObject({ data: { name: 'a b.txt' } })
    expect(await call(app, 'maybe', {})).toMatchObject({ data: { part: 'none' } })
    expect(await call(app, 'maybe', { part: 'x' })).toMatchObject({ data: { part: 'x' } })
    expect(ran).toEqual([])
  })

  test('the middleware and guards that every call of the route has still run', async () => {
    const hono = new Hono()
    hono.use('*', async (_c, next) => {
      ran.push('hono')
      await next()
    })
    hono.get('/users/:any', async (_c, next) => {
      ran.push('get')
      await next()
    })
    const router = new Hono().get('/:id/orders', (c) => c.text('orders'))
    const app = await make({
      hono,
      middleware: [
        async (_c, next) => {
          ran.push('app')
          await next()
        },
      ],
      mount: [{ path: '/users', router, guards: [() => ran.push('mount') > 0] }],
      guards: [() => ran.push('guard') > 0],
    })
    expect(await call(app, 'user', { id: '7' })).toMatchObject({ status: 200 })
    expect(ran).toEqual(['hono', 'get', 'app', 'guard', 'mount', 'guard', 'one'])
  })
})

describe('inside the app', () => {
  @Controller('/users')
  class Changes {
    readonly app = inject(TheApp)
    @Tool({ name: 'change', description: 'Changes one' })
    @Post('/:id')
    async change({ params }: { params: { id: string } }) {
      ran.push('change')
      return { id: params.id }
    }
    @Delete('/:id')
    remove() {
      ran.push('remove')
      return {}
    }
    @Tool({ name: 'asks', description: 'Asks the app itself' })
    @Get('/:id/asks')
    async asks() {
      return (await this.app.request('/users/7', { method: 'DELETE' })).json()
    }
    @Tool({ name: 'kept', description: 'With a cache of its own' })
    @Use(async (c) => c.json({ kept: true }))
    @Get('/:id/kept')
    kept() {
      return {}
    }
  }
  const logged: string[] = []
  const write = (message: string) => void logged.push(message)
  const logger = { debug: write, info: write, warn: write, error: write }
  beforeEach(() => void logged.splice(0))

  test('middleware that sends another request to the app does not reach another route', async () => {
    const hono = new Hono()
    hono.use('*', methodOverride({ app: hono, query: '_method' }))
    const app = await make({ controllers: [Changes], hono, logger })
    expect((await app.request('/users/7?_method=DELETE', { method: 'POST' })).status).toBe(200)
    expect(ran.splice(0)).toEqual(['remove'])
    for (let n = 0; n < 2; n++) {
      expect(await call(app, 'change', { id: '7', _method: 'DELETE' })).toMatchObject({
        status: 404,
        data: { title: 'Not Found' },
      })
    }
    expect(ran).toEqual([])
    expect(await call(app, 'change', { id: '7', _method: 'POST' })).toMatchObject({ data: { id: '7' } })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(
      '"DELETE /users/:id", by its arguments or by middleware, and not to POST /users/:id',
    )
  })

  test('a handler may ask the app for anything', async () => {
    const app = await make({ controllers: [Changes] })
    expect(await call(app, 'asks', { id: '1' })).toMatchObject({ status: 200, data: {} })
    expect(ran).toEqual(['remove'])
  })

  test('what answers in the place of the route is not given to the caller', async () => {
    const router = new Hono().all('/*', async (c, next) =>
      c.req.path.endsWith('/secret') ? c.json({ secret: true }) : next(),
    )
    const hono = new Hono()
    const other = new Hono().post('/users/other', (c) => c.json({ secret: true }))
    hono.use('/users/*', async (c, next) =>
      c.req.path === '/users/other' ? mount(other.fetch)(c, next) : next(),
    )
    const app = await make({ controllers: [Changes], hono, mount: [{ path: '/users', router }], logger })
    expect(await (await app.request('/users/secret', { method: 'POST' })).json()).toEqual({ secret: true })
    for (const id of ['secret', 'other']) {
      const result = await call(app, 'change', { id })
      expect(result).toMatchObject({ status: 404 })
      expect(JSON.stringify(result)).not.toContain('secret')
    }
    expect(await call(app, 'change', { id: '7' })).toMatchObject({ status: 201 })
  })

  test('a refusal of middleware is the answer, an answer of a cache in front is not', async () => {
    const answers = (status: 200 | 401) =>
      make({ controllers: [Changes], middleware: [async (c) => c.json({ mine: true }, status)] })
    expect(await call(await answers(401), 'change', { id: '7' })).toMatchObject({
      status: 401,
      data: { mine: true },
    })
    expect(await call(await answers(200), 'change', { id: '7' })).toMatchObject({ status: 404 })
    // One on the route itself is a part of the route.
    expect(await call(await make({ controllers: [Changes] }), 'kept', { id: '7' })).toMatchObject({
      data: { kept: true },
    })
  })

  test('middleware may ask another app in the process', async () => {
    @Controller('/ids')
    class Ids {
      @Version('9')
      @Get('/:id')
      id() {
        return { id: 9 }
      }
    }
    const versioning = { type: 'header', header: 'x-api-version' } as const
    const ids = await make({ controllers: [Ids], versioning })
    let answer: unknown
    const app = await make({
      controllers: [Changes],
      middleware: [
        async (_c, next) => {
          const headers = { 'x-api-version': '9' }
          answer = await (await ids.fetch(new Request('http://ids/ids/1', { headers }))).json()
          await next()
        },
      ],
    })
    expect(await call(app, 'change', { id: '7' })).toMatchObject({ status: 201 })
    expect(answer).toEqual({ id: 9 })
  })

  test('the refusal of middleware is the result, also after its own request was refused', async () => {
    const app = await make({
      controllers: [Changes],
      logger,
      middleware: [
        async (c, next) => {
          const session = await c.get('app').request('/users/1', { method: 'DELETE' })
          return session.ok ? next() : c.json({ title: 'Who are you?' }, 401)
        },
      ],
      hono: new Hono().use(async (c, next) => {
        c.set('app' as never, app as never)
        await next()
      }) as never,
    })
    expect(await call(app, 'change', { id: '7' })).toMatchObject({
      status: 401,
      data: { title: 'Who are you?' },
    })
    expect(logged.join()).toContain('DELETE /users/:id')
    expect(ran).toEqual([])
  })

  describe('a plain handler for another method', () => {
    @Controller('/users')
    class Only {
      @Tool({ name: 'only', description: 'Changes one' })
      @Post('/:id')
      change() {
        ran.push('change')
        return {}
      }
    }
    const start = (front?: MiddlewareHandler) => {
      const hono = new Hono()
      if (front) hono.use('*', front)
      hono.use('*', methodOverride({ app: hono, query: '_method' }))
      const router = new Hono().delete('/:id', (c) => {
        ran.push('plain')
        return c.json({})
      })
      return make({ controllers: [Only], hono, mount: [{ path: '/users', router }], logger })
    }

    test('is not reached by a request that middleware makes', async () => {
      const app = await start()
      expect(await call(app, 'only', { id: '7', _method: 'DELETE' })).toMatchObject({ status: 404 })
      expect(ran).toEqual([])
      expect(await call(app, 'only', { id: '7', _method: 'POST' })).toMatchObject({ status: 201 })
      // Without a call everything is as it was.
      expect((await app.request('/users/7?_method=DELETE', { method: 'POST' })).status).toBe(200)
      expect(ran).toEqual(['change', 'plain'])
    })

    test('nor after a timeout has answered', async () => {
      let late: Promise<unknown> = Promise.resolve()
      const front: MiddlewareHandler = async (c, next) => {
        late = new Promise((resolve) => setTimeout(resolve, 20)).then(next).catch(() => {})
        await Promise.resolve()
        return c.json({ title: 'Too late' }, 504)
      }
      for (const _method of ['DELETE', 'POST']) {
        const app = await start(front)
        expect(await call(app, 'only', { id: '7', _method })).toMatchObject({ status: 504 })
        await late
      }
      expect(ran).toEqual([])
    })
  })

  test('after an early answer the call runs no controller route, and other work goes on', async () => {
    let late: Promise<unknown> = Promise.resolve()
    const statuses: number[] = []
    const app = await make({
      controllers: [Changes],
      middleware: [
        async (c: Context) => {
          late = new Promise((resolve) => setTimeout(resolve, 20)).then(async () => {
            for (const path of ['/users/7', '/users/other']) {
              statuses.push(
                (await app.request(path, { method: 'DELETE', headers: { 'x-late': '1' } })).status,
              )
            }
          })
          return c.json({}, 504)
        },
      ].map((front) => (c, next) => (c.req.header('x-late') ? next() : front(c))),
    })
    expect(await call(app, 'change', { id: '7' })).toMatchObject({ status: 504 })
    await late
    expect(statuses).toEqual([404, 200])
    expect(ran).toEqual(['remove'])
  })

  test('middleware that loses the async context', async () => {
    const outside = AsyncLocalStorage.snapshot()
    const app = await make({
      controllers: [Changes],
      middleware: [(_c, next) => outside(() => next())],
    })
    expect(await call(app, 'change', { id: '7' })).toMatchObject({ status: 201, data: { id: '7' } })
  })

  test('middleware with a narrower path runs, and what is refused says so once', async () => {
    @Controller()
    class Pages {
      @Tool({ name: 'page', description: 'A page' })
      @Get('/:slug')
      page() {
        return { page: true }
      }
      @Tool({ name: 'write', description: 'Writes a page' })
      @Post('/:slug')
      write() {
        return { page: true }
      }
      @Tool({ name: 'text', description: 'In a language' })
      @Post('/:lang/text')
      text() {
        return { page: true }
      }
    }
    const pass = (name: string) => async (_c: unknown, next: () => Promise<void>) => {
      ran.push(name)
      await next()
    }
    const hono = new Hono()
    hono.use('/users/:id{[0-9]+}', pass('numbers'))
    hono.use('/:lang{en|de}/*', pass('language'))
    hono.use('/api/*', pass('api'))
    const app = await make({ controllers: [Changes, Pages], hono, logger })
    expect(await call(app, 'change', { id: '7' })).toMatchObject({ status: 201 })
    expect(await call(app, 'text', { lang: 'de' })).toMatchObject({ status: 201 })
    expect(await call(app, 'page', { slug: 'api' })).toMatchObject({ status: 200 })
    expect(ran).toEqual(['numbers', 'change', 'language', 'api'])
    // A whole app may be behind it, and what a POST does there cannot be undone.
    for (let n = 0; n < 2; n++)
      expect(await call(app, 'write', { slug: 'api' })).toMatchObject({ status: 404 })
    expect(ran).toHaveLength(4)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(/@Tool\(\) on Pages\.write.*"\/api\/\*"/)
  })
})

describe('the version of a tool is its own', () => {
  const versions = (first: string) => {
    @Controller('/things')
    class ThingController {
      @Version(first)
      @Get('/special')
      special() {
        ran.push('special')
        return {}
      }
      @Version('2')
      @Get('/:id')
      second() {
        ran.push('v2')
        return { version: 2 }
      }
      @Version('1')
      @UseGuards(() => ran.push('guard') > 0)
      @Tool({ name: 'thing', description: 'A thing' })
      @Get('/:id')
      first() {
        ran.push('v1')
        return { version: 1 }
      }
      @Tool({ name: 'plain', description: 'Without a version' })
      @Get('/:id')
      none() {
        ran.push('none')
        return { version: 0 }
      }
    }
    return ThingController
  }
  const header = { type: 'header', header: 'X-Api-Version' } as const

  test.each([
    [header, { 'x-api-version': '2' }],
    [header, { 'X-API-VERSION': '2' }],
    [{ type: 'media-type' } as const, { accept: 'application/json;v=2' }],
    [{ type: 'media-type' } as const, { Accept: 'application/json;v=2' }],
  ])('a header of the caller does not change it: %j %j', async (versioning, headers) => {
    const app = await make({ controllers: [versions('2')], versioning })
    expect(await call(app, 'thing', { id: '1' }, headers)).toMatchObject({ data: { version: 1 } })
    expect(await call(app, 'plain', { id: '1' }, headers)).toMatchObject({ data: { version: 0 } })
    const client = await connect(
      await make({
        controllers: [versions('2')],
        versioning,
        plugins: [mcp({ name: 'a', version: '1', forward: Object.keys(headers) })],
      }),
      versioning.type === 'header' ? (headers as Record<string, string>) : {},
    )
    expect(await client.callTool({ name: 'thing', arguments: { id: '1' } })).toMatchObject({
      content: [{ text: '{"version":1}' }],
    })
  })

  test('nor does middleware that puts another request in its place', async () => {
    const app = await make({
      controllers: [versions('2')],
      versioning: header,
      middleware: [
        async (c, next) => {
          c.req.raw = new Request(c.req.raw, { headers: { 'x-api-version': '2' } })
          await next()
        },
      ],
    })
    expect(await call(app, 'thing', { id: '1' })).toMatchObject({ data: { version: 1 } })
    expect(ran).toEqual(['guard', 'v1'])
  })

  test('a fixed path of another version is no obstacle, one of the same version is', async () => {
    expect(
      await call(await make({ controllers: [versions('2')], versioning: header }), 'thing', {
        id: 'special',
      }),
    ).toMatchObject({ data: { version: 1 } })
    ran = []
    expect(
      await call(await make({ controllers: [versions('1')], versioning: header }), 'thing', {
        id: 'special',
      }),
    ).toMatchObject({ status: 404 })
    expect(ran).toEqual([])
  })
})
