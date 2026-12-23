import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  type AppOptions,
  Controller,
  createApp,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  type Input,
  type LogFields,
  Logger,
  NotFoundException,
  Post,
  Render,
  Scope,
  Sse,
  UnauthorizedException,
  UseGuards,
  VIEW_RENDERER,
  type ViewRenderer,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug() {}
  info() {}
  warn() {}
  error(message: string, fields?: LogFields) {
    this.entries.push({ level: 'error', message, fields })
  }
}

/** A renderer that shows what it was asked for: `<view> <data as JSON>`. */
function fakeRenderer(extra: Partial<ViewRenderer> = {}) {
  const checked: string[] = []
  const renderer: ViewRenderer = {
    render: (view, data) => `${view} ${JSON.stringify(data)}`,
    check: (view) => void checked.push(view),
    ...extra,
  }
  return { renderer, checked, provider: { provide: VIEW_RENDERER, useValue: renderer } }
}

const errorPages = { errorView: (status: number) => (status === 404 ? 'not-found' : 'error') }

const byId = { params: z.object({ id: z.coerce.number().int() }) }

@Controller('posts')
class PostController {
  @Get()
  @Render('posts/list')
  list() {
    return { posts: [{ id: 1, title: 'One' }] }
  }

  @Get(':id', byId)
  @Render('posts/show')
  async show({ params }: Input<typeof byId>) {
    if (params.id !== 1) throw new NotFoundException(`No post ${params.id}`)
    return { post: { id: 1, title: 'One' } }
  }

  @Post()
  @Render('posts/list')
  @Header('cache-control', 'no-store')
  create() {}

  @Post('drafts')
  @Render('posts/list')
  @HttpCode(202)
  draft() {
    return { queued: true }
  }

  @Get('old/:id', byId)
  @Render('posts/show')
  moved(_input: Input<typeof byId>, c: Context) {
    return c.redirect('/posts/1', 301)
  }

  @Get('broken/text')
  @Render('posts/list')
  text() {
    return 'not data'
  }

  @Get('secret/area')
  @Render('posts/list')
  @UseGuards(() => {
    throw new ForbiddenException('Members only')
  })
  secret() {
    return {}
  }
}

@Controller('api')
class ApiController {
  @Get('posts/:id', byId)
  show({ params }: Input<typeof byId>) {
    if (params.id !== 1) throw new NotFoundException(`No post ${params.id}`)
    return { id: 1 }
  }
}

const build = (options: Partial<AppOptions> = {}, renderer = fakeRenderer(errorPages)) =>
  createApp({
    controllers: [PostController, ApiController],
    providers: [renderer.provider],
    logger: false,
    ...options,
  })

describe('@Render()', () => {
  test("the handler's result is the view's data, and the response is HTML", async () => {
    const app = await build()

    const list = await app.request('/posts')
    expect(list.status).toBe(200)
    expect(list.headers.get('content-type')).toBe('text/html; charset=UTF-8')
    expect(await list.text()).toBe('posts/list {"posts":[{"id":1,"title":"One"}]}')

    expect(await (await app.request('/posts/1')).text()).toBe('posts/show {"post":{"id":1,"title":"One"}}')

    // A page after a POST is a 200, not a 201. Nothing returned is an empty object.
    const created = await app.request('/posts', { method: 'POST' })
    expect([created.status, created.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(await created.text()).toBe('posts/list {}')
    expect((await app.request('/posts/drafts', { method: 'POST' })).status).toBe(202)

    // A Response is sent as it is.
    const moved = await app.request('/posts/old/1')
    expect([moved.status, moved.headers.get('location')]).toEqual([301, '/posts/1'])
  })

  test('the renderer gets the request, and may render asynchronously', async () => {
    const { provider } = fakeRenderer({
      render: async (view, data, c) => `${view} for ${c.req.header('x-user')} ${JSON.stringify(data)}`,
    })
    const app = await createApp({ controllers: [PostController], providers: [provider], logger: false })
    const response = await app.request('/posts', { headers: { 'x-user': 'ada' } })
    expect(await response.text()).toBe('posts/list for ada {"posts":[{"id":1,"title":"One"}]}')
  })

  test('a handler that returns something other than an object is a logged 500', async () => {
    const logger = new MemoryLogger()
    const app = await build({ logger }, fakeRenderer())
    const response = await app.request('/posts/broken/text')
    expect(response.status).toBe(500)
    expect(logger.entries[0]).toMatchObject({
      message: "A @Render() handler returns the view's data: an object, or nothing",
      fields: { route: 'GET /posts/broken/text (PostController.text)', returned: 'string' },
    })
  })

  test('works on a request-scoped controller and behind a version', async () => {
    @Controller({ path: 'pages', scope: Scope.REQUEST, version: '2' })
    class PageController {
      @Get()
      @Render('page')
      page() {
        return { n: 1 }
      }
    }
    const app = await createApp({
      controllers: [PageController],
      providers: [fakeRenderer().provider],
      versioning: { type: 'header', header: 'x-api-version' },
      logger: false,
    })
    expect(await (await app.request('/pages', { headers: { 'x-api-version': '2' } })).text()).toBe(
      'page {"n":1}',
    )
    expect((await app.request('/pages')).status).toBe(404)
  })

  test('routes() says which routes are pages, and they are left out of OpenAPI and the client', async () => {
    const app = await build()
    const pages = app.routes().filter((route) => route.kind === 'view')
    expect(pages.map((route) => [route.method, route.path, route.view])).toContainEqual([
      'GET',
      '/posts/:id',
      'posts/show',
    ])
    expect(app.routes().find((route) => route.path === '/api/posts/:id')).toMatchObject({ kind: 'json' })

    const document = createOpenApiDocument(app, { info: { title: 'Blog', version: '1' } })
    expect(Object.keys(document.paths)).toEqual(['/api/posts/{id}'])
    expect(createClientManifest(app, { api: ApiController })).toEqual({
      api: { show: { method: 'GET', path: '/api/posts/:id' } },
    })
    expect(() => createClientManifest(app, { posts: PostController })).toThrow(
      'hino: PostController (client group "posts") has only pages (@Render()), which the client does not call.',
    )
  })
})

describe('@Render() at boot', () => {
  test('every view is checked once, and a view that cannot be used stops the boot', async () => {
    const fine = fakeRenderer()
    await build({}, fine)
    expect(fine.checked.sort()).toEqual(['posts/list', 'posts/show'])

    const broken = fakeRenderer({
      check(view) {
        if (view === 'posts/show') throw new Error('there is no views/posts/show.braceml')
      },
    })
    await expect(build({}, broken)).rejects.toThrow(
      "hino: GET /posts/:id (PostController.show): the view 'posts/show' cannot be used: " +
        'there is no views/posts/show.braceml',
    )
  })

  test('a page without a view renderer stops the boot', async () => {
    await expect(createApp({ controllers: [PostController], logger: false })).rejects.toThrow(
      "hino: GET /posts (PostController.list) has @Render('posts/list'), but the app has no view renderer. " +
        'Add the braceml() plugin from hinojs/braceml, or a provider for VIEW_RENDERER.',
    )
    // An app without pages needs none.
    await createApp({ controllers: [ApiController], logger: false })
  })

  test('a route is a page or a stream, and a page has no response schema', async () => {
    @Controller()
    class Both {
      @Get('a')
      @Render('a')
      @Sse()
      async *a() {}
    }
    await expect(createApp({ controllers: [Both], logger: false })).rejects.toThrow(
      'hino: Both.a has both @Render() and @Sse(). A route sends a page or a stream.',
    )

    @Controller()
    class WithSchema {
      @Get('b', { response: z.object({ id: z.number() }) })
      @Render('b')
      b() {
        return { id: 1 }
      }
    }
    await expect(createApp({ controllers: [WithSchema], logger: false })).rejects.toThrow(
      'hino: WithSchema.b has @Render() and a `response` schema.',
    )
  })
})

describe('error pages', () => {
  test('an error on a page is shown with the view for its status; an API route keeps the document', async () => {
    const app = await build()

    const missing = await app.request('/posts/2')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toBe('text/html; charset=UTF-8')
    expect(await missing.text()).toBe(
      'not-found {"type":"about:blank","title":"Not Found","status":404,"detail":"No post 2"}',
    )

    // The same error on an API route.
    const api = await app.request('/api/posts/2', { headers: { accept: 'text/html' } })
    expect(api.headers.get('content-type')).toBe('application/problem+json')
    expect(await api.json()).toMatchObject({ status: 404, detail: 'No post 2' })
  })

  test('validation errors, guards and unexpected errors on a page are pages too', async () => {
    const logger = new MemoryLogger()
    const app = await build({ logger })

    const invalid = await app.request('/posts/abc')
    expect(invalid.status).toBe(400)
    const text = await invalid.text()
    expect(text.startsWith('error {')).toBe(true)
    expect(JSON.parse(text.slice('error '.length))).toMatchObject({
      status: 400,
      errors: [{ in: 'params', path: 'id' }],
    })

    const forbidden = await app.request('/posts/secret/area')
    expect(forbidden.status).toBe(403)
    expect(await forbidden.text()).toContain('"detail":"Members only"')

    const failed = await app.request('/posts/broken/text')
    expect(failed.status).toBe(500)
    expect(await failed.text()).toBe(
      'error {"type":"about:blank","title":"Internal Server Error","status":500}',
    )
  })

  test('no route: a page for a request that accepts HTML, the document for the others', async () => {
    const app = await build()

    const browser = await app.request('/nowhere', { headers: { accept: 'text/html,application/xhtml+xml' } })
    expect(browser.status).toBe(404)
    expect(await browser.text()).toBe(
      'not-found {"type":"about:blank","title":"Not Found","status":404,"detail":"No route for GET /nowhere"}',
    )

    const client = await app.request('/nowhere', { headers: { accept: 'application/json' } })
    expect(client.headers.get('content-type')).toBe('application/problem+json')
    expect((await app.request('/nowhere')).headers.get('content-type')).toBe('application/problem+json')
  })

  test('an error in middleware on the way to a page is a page, with the headers of the error', async () => {
    const app = await build({
      middleware: [
        async (c, next) => {
          if (c.req.header('x-user') === undefined) {
            throw new UnauthorizedException('Sign in', { headers: { 'www-authenticate': 'Cookie' } })
          }
          await next()
        },
      ],
    })

    const page = await app.request('/posts')
    expect([page.status, page.headers.get('www-authenticate')]).toEqual([401, 'Cookie'])
    expect(await page.text()).toContain('error {')

    const api = await app.request('/api/posts/1')
    expect(api.headers.get('content-type')).toBe('application/problem+json')
    expect((await app.request('/posts', { headers: { 'x-user': 'ada' } })).status).toBe(200)
  })

  test('a mapped error is shown as a page, and a mapper that answers itself is left alone', async () => {
    class Gone extends Error {}
    @Controller('things')
    class ThingController {
      @Get('gone')
      @Render('thing')
      gone() {
        throw new Gone('was here')
      }

      @Get('own')
      @Render('thing')
      own() {
        throw new TypeError('own answer')
      }
    }
    const app = await createApp({
      controllers: [ThingController],
      providers: [fakeRenderer(errorPages).provider],
      mapError: (error) =>
        error instanceof Gone
          ? new NotFoundException(error.message)
          : error instanceof TypeError
            ? new Response('plain', { status: 418 })
            : undefined,
      logger: false,
    })
    expect(await (await app.request('/things/gone')).text()).toContain('not-found {')
    const own = await app.request('/things/own')
    expect([own.status, await own.text()]).toEqual([418, 'plain'])
  })

  test('an error view that fails falls back to the document and is logged', async () => {
    const logger = new MemoryLogger()
    const renderer = fakeRenderer({
      ...errorPages,
      render(view, data) {
        if (view === 'not-found') throw new Error('the view is broken')
        return `${view} ${JSON.stringify(data)}`
      },
    })
    const app = await build({ logger }, renderer)
    const response = await app.request('/posts/2')
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(logger.entries.map((entry) => entry.message)).toEqual(['The error view could not be rendered'])
  })

  test('a renderer without error views, or without one for the status, sends the document', async () => {
    const none = await build({}, fakeRenderer())
    expect((await none.request('/posts/2')).headers.get('content-type')).toBe('application/problem+json')

    const only404 = await build(
      {},
      fakeRenderer({ errorView: (status) => (status === 404 ? 'not-found' : undefined) }),
    )
    expect((await only404.request('/posts/2')).headers.get('content-type')).toBe('text/html; charset=UTF-8')
    expect((await only404.request('/posts/secret/area')).headers.get('content-type')).toBe(
      'application/problem+json',
    )
  })
})
