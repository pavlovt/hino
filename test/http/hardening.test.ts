import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { braceAuthPlugin } from '../../src/brace-auth/index.js'
import { ownAnswer } from '../../src/http/own-answer.js'
import { Idempotent, idempotency } from '../../src/idempotency/index.js'
import {
  type CanActivate,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Header,
  HttpException,
  Injectable,
  type Input,
  Post,
  Render,
  ROLES_KEY,
  Roles,
  reply,
  VIEW_RENDERER,
  type ViewRenderer,
} from '../../src/index.js'

/** Reads `@Roles()`, and takes the role from a header. */
@Injectable()
class ByRole implements CanActivate {
  canActivate(context: ExecutionContext) {
    const roles = context.getMetadata<string[]>(ROLES_KEY)
    return !roles || roles.includes(context.c.req.header('x-role') ?? '')
  }
}

describe('guardUnknownPaths', () => {
  test('a fixed path is more specific than a parameter with a long name', async () => {
    @Controller('users/:theIdentifierOfTheUser')
    class One {
      @Get('posts')
      posts() {}
    }
    @Roles('admin')
    @Controller('users/admin')
    class Admin {
      @Get('list')
      list() {}
    }
    @Roles('admin')
    @Controller('users/admin/deep/:x')
    class Deep {
      @Get('list')
      list() {}
    }
    for (const controllers of [
      [One, Admin, Deep],
      [Deep, Admin, One],
    ]) {
      const app = await createApp({ logger: false, controllers, guards: [ByRole], guardUnknownPaths: true })
      const status = async (path: string, role = '') =>
        (await app.request(path, { headers: { 'x-role': role } })).status

      expect(await status('/users/admin/list')).toBe(403)
      expect(await status('/users/admin/nothing')).toBe(403)
      expect(await status('/users/admin/nothing', 'admin')).toBe(404)
      expect(await status('/users/admin/deep/1/nothing')).toBe(403)
      expect(await status('/users/7/nothing')).toBe(404)
      await app.close()
    }
  })

  const strict = (path: string, version?: string) => {
    @Roles('admin')
    @Controller(version === undefined ? path : { path, version })
    class Strict {
      @Get('list')
      list() {}
    }
    return Strict
  }
  const lax = (path: string, version?: string) => {
    @Controller(version === undefined ? path : { path, version })
    class Lax {
      @Get('list')
      list() {}
    }
    return Lax
  }

  // The place that has to be asked, another that matches too, and a request that no route answers.
  test.each<[strict: string, lax: string | undefined, request: string]>([
    // The place of the whole app is the last.
    [':tenant', undefined, '/acme/nothing'],
    [':org/:repo', undefined, '/hino/core/nothing'],
    ['*', undefined, '/acme/nothing'],
    [':file{.+}', undefined, '/acme/nothing'],
    // The deeper one, whatever it leaves open.
    [':tenant/admin', 'acme', '/acme/admin/zzz'],
    ['users/:id/secrets', 'users/me', '/users/me/secrets/zzz'],
    ['w/*/adm', 'w/:a', '/w/x/adm/zzz'],
    ['p/:id{[0-9]+}/adm', 'p/7', '/p/7/adm/zzz'],
    ['x/:y', 'x', '/x/1/zzz'],
    ['a/:b', 'a-long-name/of/another', '/a/1/zzz'],
    // Of one depth, the one that leaves less open.
    ['u/admin', 'u/:aVeryLongParameter', '/u/admin/zzz'],
    ['u/admin', 'u/:id{[a-z]+[0-9]*}', '/u/admin/zzz'],
    ['u/:n{[0-9]+}', 'u/:aVeryLongParameter', '/u/7/zzz'],
    ['files/*', 'files', '/files/one/zzz'],
    ['files/one', 'files/*', '/files/one/zzz'],
    ['files/:a', 'files/*', '/files/one/zzz'],
    // The slash of a pattern is no deeper place.
    ['d/x/y', ':p{d/x}', '/d/x/y/zzz'],
    // An optional parameter.
    ['o/:id?', 'o', '/o/1/zzz'],
    ['o/one', 'o/:theIdentifier?', '/o/one/zzz'],
  ])('%s is asked, and not %s, for %s', async (guarded, other, path) => {
    for (const turned of [false, true]) {
      const controllers = [strict(guarded), ...(other === undefined ? [] : [lax(other)])]
      if (turned) controllers.reverse()
      const app = await createApp({ logger: false, controllers, guards: [ByRole], guardUnknownPaths: true })
      expect((await app.request(path)).status).toBe(403)
      expect((await app.request(path, { headers: { 'x-role': 'admin' } })).status).toBe(404)
      await app.close()
    }
  })

  test('also under a prefix, a version and a base path, beside a mounted router', async () => {
    const router = new Hono().get('/in', (c) => c.text('mounted'))
    const app = await createApp({
      logger: false,
      hono: new Hono().basePath('/base'),
      prefix: 'api',
      versioning: { type: 'path' },
      controllers: [lax('acme', '1'), strict(':tenant/admin', '1'), strict(':tenant', '2')],
      mount: [{ path: 'mounted', router }],
      guards: [ByRole],
      guardUnknownPaths: true,
    })
    const status = async (path: string) => (await app.request(`/base/api/${path}`)).status
    expect(await status('v1/acme/admin/zzz')).toBe(403)
    expect(await status('v1/acme/zzz')).toBe(404)
    expect(await status('v2/acme/zzz')).toBe(403)
    expect(await status('mounted/in')).toBe(200)
    expect(await status('mounted/zzz')).toBe(404)
    await app.close()
  })

  test('a plain route added afterwards is behind the guards of its place', async () => {
    const app = await createApp({
      logger: false,
      controllers: [strict(':tenant')],
      guards: [ByRole],
      guardUnknownPaths: true,
    })
    app.hono.get('/:tenant/settings', (c) => c.text('settings'))
    expect((await app.request('/acme/settings')).status).toBe(403)
    expect((await app.request('/acme/settings', { headers: { 'x-role': 'admin' } })).status).toBe(200)
    await app.close()
  })
})

describe('an error after the answer was made', () => {
  test('is not cut to the length of that answer, and keeps its cookies', async () => {
    const hono = new Hono()
    const app = await createApp({
      logger: false,
      hono,
      middleware: [
        async (_c, next) => {
          await next()
          throw new HttpException('This text is longer than the answer', 409)
        },
      ],
    })
    app.hono.get('/file', (c) => {
      c.header('set-cookie', 'a=1')
      return c.body('abc', 200, { 'content-length': '3', etag: '"abc"', 'content-encoding': 'identity' })
    })
    const response = await app.request('/file')
    expect(response.status).toBe(409)
    for (const name of ['content-length', 'content-encoding', 'etag']) {
      expect(response.headers.get(name)).toBeNull()
    }
    expect(response.headers.get('set-cookie')).toBe('a=1')
    await app.close()
  })

  test('is not cut to the length that the handler had set before it failed', async () => {
    @Controller()
    class Files {
      @Get('file')
      file(_input: Input, c: Context) {
        c.header('content-length', '3')
        c.header('x-kept', 'yes')
        throw new HttpException('The file is gone', 404)
      }
    }
    const app = await createApp({ logger: false, controllers: [Files], middleware: [cors()] })
    const response = await app.request('/file')
    expect(response.headers.get('content-length')).toBeNull()
    expect(response.headers.get('x-kept')).toBe('yes')
    await app.close()
  })

  test.each([
    ['public, max-age=31536000, immutable', null],
    ['no-store', 'no-store'],
    ['private, max-age=600', 'private'],
    ['Private, No-Cache, s-maxage=5', 'private, no-cache'],
    ['public, max-age=0, must-revalidate', 'max-age=0, must-revalidate'],
    ['max-age=05, s-maxage=0', 's-maxage=0'],
  ])('is not kept as the answer was to be: %s becomes %s', async (value, left) => {
    const far = 'Fri, 01 Jan 2100 00:00:00 GMT'
    @Controller()
    class Files {
      @Get('before')
      before(_input: Input, c: Context) {
        c.header('cache-control', value)
        c.header('content-disposition', 'attachment; filename="a.pdf"')
        c.header('expires', far)
        throw new HttpException('The file is gone', 404)
      }

      @Get('after')
      after() {
        return new Response('abc', {
          headers: { 'cache-control': value, 'content-disposition': 'attachment', expires: far },
        })
      }
    }
    const app = await createApp({
      logger: false,
      controllers: [Files],
      middleware: [
        cors(),
        async (c, next) => {
          await next()
          if (c.req.path === '/after') throw new HttpException('Too late', 409)
        },
      ],
    })
    for (const path of ['/before', '/after']) {
      const { headers } = await app.request(path)
      expect([path, headers.get('cache-control')]).toEqual([path, left])
      expect([headers.get('content-disposition'), headers.get('expires')]).toEqual([null, null])
      expect(headers.get('access-control-allow-origin')).toBe('*')
    }
    await app.close()
  })

  test('nor on a route whose answer is kept, when the handler had set an answer before it failed', async () => {
    @Controller()
    class Files {
      @Post('file')
      @Idempotent()
      file(_input: Input, c: Context) {
        c.header('cache-control', 'public, max-age=31536000')
        c.header('content-encoding', 'x-own')
        c.header('x-kept', 'yes')
        c.res = c.body('abc', 200, { 'content-length': '3' })
        throw new HttpException('This text is longer than the answer', 409)
      }
    }
    const app = await createApp({
      logger: false,
      controllers: [Files],
      plugins: [idempotency({ caller: () => 'ada' })],
    })
    const send = () => app.request('/file', { method: 'POST', headers: { 'idempotency-key': 'key-1' } })
    // The answer, and what is kept of it for a repeat.
    for (const response of [await send(), await send()]) {
      expect(response.status).toBe(409)
      for (const name of ['cache-control', 'content-encoding', 'content-length']) {
        expect([name, response.headers.get(name)]).toEqual([name, null])
      }
      expect(response.headers.get('x-kept')).toBe('yes')
      expect(await response.json()).toMatchObject({ detail: 'This text is longer than the answer' })
    }
    await app.close()
  })

  test('a no-store that middleware sets for everything is there on errors, set before or after', async () => {
    @Controller()
    class Failing {
      @Get('fails')
      fails(_input: Input, c: Context) {
        c.status(204)
        throw new HttpException('No', 409)
      }
    }
    for (const early of [true, false]) {
      const app = await createApp({
        logger: false,
        controllers: [Failing],
        middleware: [
          cors(),
          async (c, next) => {
            if (early) c.header('cache-control', 'no-store')
            await next()
            if (!early) c.header('cache-control', 'no-store')
          },
        ],
      })
      const response = await app.request('/fails')
      expect([response.status, response.headers.get('cache-control')]).toEqual([409, 'no-store'])
      await app.close()
    }
  })

  test('a refusal of brace-auth as a problem document has headers and a text of its own', async () => {
    const routes = new Hono()
    routes.post('/login', () => {
      const body = JSON.stringify({ error: 'constructor' })
      return new Response(body, {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'content-length': String(body.length),
          etag: '"old"',
        },
      })
    })
    const app = await createApp({
      logger: false,
      plugins: [
        braceAuthPlugin({
          problems: true,
          auth: () => ({
            routes,
            userOf: () => undefined,
            mustSetUpTwoFactor: () => false,
            session: {},
          }),
        }),
      ],
    })
    const response = await app.request('/auth/login', { method: 'POST' })
    expect([response.headers.get('content-length'), response.headers.get('etag')]).toEqual([null, null])
    expect(await response.json()).toMatchObject({ status: 401, detail: 'constructor', code: 'constructor' })
    await app.close()
  })
})

describe('what a handler returns', () => {
  const views: ViewRenderer = { render: (view) => `<p>${view}</p>`, errorView: () => undefined }

  test('a Response gets the headers of @Header(), and its own win', async () => {
    @Controller()
    class Routes {
      @Get('json')
      @Header('cache-control', 'no-store')
      @Header('x-own', 'decorator')
      json() {
        return Response.json({ ok: true }, { headers: { 'x-own': 'response' } })
      }

      /** Its headers cannot be changed, as those of `fetch()`. */
      @Get('fixed')
      @Header('cache-control', 'no-store')
      fixed() {
        return Response.redirect('http://localhost/json')
      }

      @Get('page')
      @Header('cache-control', 'no-store')
      @Render('page')
      page() {
        return Response.json({ ok: true })
      }
    }
    const app = await createApp({
      logger: false,
      controllers: [Routes],
      providers: [{ provide: VIEW_RENDERER, useValue: views }],
    })
    const json = await app.request('/json')
    expect([json.headers.get('cache-control'), json.headers.get('x-own')]).toEqual(['no-store', 'response'])
    const fixed = await app.request('/fixed')
    expect([fixed.status, fixed.headers.get('cache-control'), fixed.headers.get('location')]).toEqual([
      302,
      'no-store',
      'http://localhost/json',
    ])
    expect((await app.request('/page')).headers.get('cache-control')).toBe('no-store')
    await app.close()
  })

  test('nothing is a 204 also with a response schema, as the guide says', async () => {
    const schemas = { responses: { 200: z.object({ id: z.number() }) } }
    @Controller()
    class Routes {
      @Get('one', { response: z.object({ id: z.number() }) })
      one() {
        return null as never
      }

      @Get('reply', schemas)
      reply() {
        return reply(200, null as never)
      }
    }
    const app = await createApp({ logger: false, controllers: [Routes] })
    expect((await app.request('/one')).status).toBe(204)
    const empty = await app.request('/reply')
    expect([empty.status, await empty.text()]).toEqual([200, ''])
    await app.close()
  })

  test('an error without a view goes through renderProblem', async () => {
    @Controller()
    class Pages {
      @Get('page')
      @Render('page')
      page() {
        throw new HttpException('Not now', 409, { headers: { 'retry-after': '5' } })
      }
    }
    const errors: unknown[] = []
    const app = await createApp({
      logger: false,
      controllers: [Pages],
      providers: [{ provide: VIEW_RENDERER, useValue: views }],
      renderProblem: (problem, c, error) => {
        errors.push(error)
        return c.json({ error: problem.status }, problem.status as 400)
      },
    })
    const conflict = await app.request('/page')
    expect([await conflict.json(), conflict.headers.get('retry-after')]).toEqual([{ error: 409 }, '5'])
    const missing = await app.request('/nothing', { headers: { accept: 'text/html' } })
    expect(await missing.json()).toEqual({ error: 404 })
    expect(errors).toEqual([expect.any(HttpException), undefined])
    await app.close()
  })

  test('the message of an HTTPException of Hono is for the client, and that of its cause is not', async () => {
    @Controller()
    class Routes {
      @Get('said')
      said() {
        throw new HTTPException(503, { message: 'Back at noon' })
      }

      @Get('cause')
      cause() {
        throw new HTTPException(500, { cause: new Error('db.internal refused') })
      }
    }
    const app = await createApp({ logger: false, controllers: [Routes] })
    expect(await (await app.request('/said')).json()).toMatchObject({ detail: 'Back at noon' })
    expect(await (await app.request('/cause')).text()).not.toContain('db.internal')
    await app.close()
  })
})

test('a content type that only begins like JSON or a form is a 415', async () => {
  @Controller('things')
  class Things {
    @Post('', { body: z.object({ name: z.string().optional() }) })
    create({ body }: { body: { name?: string } }) {
      return body
    }
  }
  const app = await createApp({ logger: false, controllers: [Things] })
  const status = async (type: string, body = '{}') =>
    (await app.request('/things', { method: 'POST', body, headers: { 'content-type': type } })).status

  for (const type of ['application/json-evil', 'application/json.x', 'multipart/form-data-foo']) {
    expect([type, await status(type)]).toEqual([type, 415])
  }
  for (const type of [
    'application/json',
    'Application/JSON ; charset=utf-8',
    'application/json;charset=utf-8',
    'application/merge-patch+json',
  ]) {
    expect([type, await status(type)]).toEqual([type, 201])
  }
  expect(await status('application/x-www-form-urlencoded; charset=UTF-8', 'name=a')).toBe(201)
  await app.close()
})

test('a route without a version does not hide a versioned one that names its parameter otherwise', async () => {
  @Controller('users')
  class Any {
    @Get(':userId')
    get() {
      return 'any'
    }
  }
  @Controller({ path: 'users', version: '2' })
  class Second {
    @Get(':id')
    get() {
      return 'second'
    }
  }
  const app = await createApp({
    logger: false,
    controllers: [Any, Second],
    versioning: { type: 'header', header: 'x-version' },
  })
  expect(await (await app.request('/users/1', { headers: { 'x-version': '2' } })).text()).toBe('second')
  expect(await (await app.request('/users/1')).text()).toBe('any')
  await app.close()
})

describe('the end of the app', () => {
  test('streams or sockets that fail to end do not keep the plugins and the hooks from it', async () => {
    const calls: string[] = []
    @Injectable()
    class Store {
      onApplicationShutdown() {
        calls.push('hook')
      }
    }
    const app = await createApp({
      logger: false,
      providers: [Store],
      plugins: [{ name: 'p', stop: () => void calls.push('plugin') }],
    })
    vi.spyOn(app, 'endStreams').mockRejectedValue(new Error('no'))
    vi.spyOn(app, 'endSockets').mockImplementation(() => {
      throw new Error('no')
    })
    await app.close()
    expect(calls).toEqual(['plugin', 'hook'])
    expect(app._closeFailed).toBe(true)
  })

  test('ownAnswer() can run inside itself', async () => {
    const hono = new Hono()
    hono.use(async (c, next) => void (await ownAnswer(c, next)))
    hono.use(async (c, next) => void (await ownAnswer(c, next)))
    hono.get('/', (c) => {
      c.header('x-a', '1')
      return c.json({ ok: true })
    })
    const response = await hono.request('/')
    expect([response.status, response.headers.get('x-a'), await response.json()]).toEqual([
      200,
      '1',
      { ok: true },
    ])
  })
})

describe('health', () => {
  test('requests that come together share one run of the checks', async () => {
    let asked = 0
    @Injectable()
    class Store {
      async checkHealth() {
        asked++
        await new Promise((resolve) => setTimeout(resolve, 20))
        return asked < 3
      }
    }
    const app = await createApp({
      logger: false,
      providers: [Store],
      health: { path: 'health', ready: true },
    })
    const together = await Promise.all(
      ['/health', '/health/ready', '/health', '/health'].map((path) => app.request(path)),
    )
    expect(together.map((response) => response.status)).toEqual([200, 200, 200, 200])
    expect(asked).toBe(1)
    // And the next one asks again: an answer is not kept.
    expect((await app.request('/health')).status).toBe(200)
    expect((await app.request('/health')).status).toBe(503)
    expect(asked).toBe(3)
    await app.close()
  })

  test('a time that is no number stops the boot', async () => {
    for (const timeout of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 2 ** 31, '5000' as never]) {
      await expect(createApp({ logger: false, health: { timeout } })).rejects.toThrow('health: { timeout }')
    }
    for (const streamGrace of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      await expect(createApp({ logger: false, streamGrace })).rejects.toThrow('streamGrace')
    }
    await (await createApp({ logger: false, streamGrace: 0, health: { timeout: 1 } })).close()
  })
})
