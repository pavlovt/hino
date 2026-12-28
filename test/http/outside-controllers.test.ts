import { Hono } from 'hono'
import { describe, expect, test } from 'vitest'
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Injectable,
  inject,
  type Middleware,
  type Plugin,
  Post,
  Public,
  routeOf,
  SetMetadata,
  UnauthorizedException,
  Use,
  UseGuards,
} from '../../src/index.js'

const signedIn = (context: ExecutionContext) => {
  if (context.c.req.header('authorization') !== 'yes') throw new UnauthorizedException()
  return true
}
const admin = (context: ExecutionContext) => context.c.req.header('role') === 'admin'
const user = { authorization: 'yes' }

describe('routeOf(c)', () => {
  const seen: string[] = []
  const note = async (c: Parameters<Middleware['use']>[0], next: () => Promise<void>) => {
    const route = routeOf(c)
    seen.push(`fn ${String(route?.handlerName)} ${route?.path} ${route?.metadata.get('kind')}`)
    await next()
  }

  @Injectable()
  class Noting implements Middleware {
    async use(c: Parameters<Middleware['use']>[0], next: () => Promise<void>) {
      seen.push(`class ${String(routeOf(c)?.handlerName)}`)
      await next()
    }
  }

  @Controller('things')
  @Use(note, Noting)
  class Things {
    @Get()
    @SetMetadata('kind', 'list')
    list(_: unknown, c: Parameters<Middleware['use']>[0]) {
      return { handler: routeOf(c)?.handlerName }
    }

    @Get(':id')
    @SetMetadata('kind', 'one')
    one() {
      return {}
    }

    @Post(':id/publish')
    publish() {
      return {}
    }
  }

  test('names the route for a function and a class given to @Use(), and for the handler', async () => {
    const app = await createApp({ controllers: [Things], logger: false, middleware: [note] })
    seen.length = 0
    expect(await (await app.request('/things')).json()).toEqual({ handler: 'list' })
    await app.request('/things/7')
    await app.request('/things/7/publish', { method: 'POST' })
    expect(seen).toEqual([
      // the app's middleware runs before a route is chosen
      'fn undefined undefined undefined',
      'fn list /things list',
      'class list',
      'fn undefined undefined undefined',
      'fn one /things/:id one',
      'class one',
      'fn undefined undefined undefined',
      'fn publish /things/:id/publish undefined',
      'class publish',
    ])
    await app.close()
  })

  test('is undefined in a plain Hono route', async () => {
    const app = await createApp({ controllers: [Things], logger: false })
    app.hono.get('/plain', (c) => c.json({ route: routeOf(c) === undefined }))
    expect(await (await app.request('/plain')).json()).toEqual({ route: true })
    await app.close()
  })
})

describe('guardUnknownPaths', () => {
  @Controller('keys')
  @UseGuards(admin)
  class Keys {
    @Get()
    list() {
      return []
    }
  }

  @Controller('pages')
  class Pages {
    @Get()
    @Public()
    list() {
      return []
    }
  }

  @Controller('open')
  @Public()
  class Open {
    @Get()
    list() {
      return []
    }
  }

  const make = (guardUnknownPaths: boolean) =>
    createApp({
      controllers: [Keys, Pages, Open],
      guards: [signedIn],
      prefix: 'api',
      guardUnknownPaths,
      logger: false,
    })
  const statuses = async (app: Awaited<ReturnType<typeof make>>, headers: Record<string, string>) => {
    const out: Record<string, number> = {}
    for (const [method, path] of [
      ['PUT', '/api/keys'],
      ['GET', '/api/keys/1/nope'],
      ['GET', '/api/pages/nope'],
      ['GET', '/api/open/nope'],
      ['GET', '/api/nope'],
      ['GET', '/api'],
      ['GET', '/elsewhere'],
    ] as const) {
      out[`${method} ${path}`] = (await app.request(path, { method, headers })).status
    }
    return out
  }

  test('without it, a path that has no route is a 404 for anyone', async () => {
    const app = await make(false)
    expect(new Set(Object.values(await statuses(app, {})))).toEqual(new Set([404]))
    await app.close()
  })

  test('with it, the guards of the place answer first', async () => {
    const app = await make(true)
    expect(await statuses(app, {})).toEqual({
      'PUT /api/keys': 401,
      'GET /api/keys/1/nope': 401,
      'GET /api/pages/nope': 401,
      // a public controller has no place of its own, so the app's guards answer
      'GET /api/open/nope': 401,
      'GET /api/nope': 401,
      'GET /api': 401,
      // outside the app's prefix nothing is guarded
      'GET /elsewhere': 404,
    })
    // signed in, and not an admin: refused under the controller that asks for one, 404 elsewhere
    expect(await statuses(app, user)).toEqual({
      'PUT /api/keys': 403,
      'GET /api/keys/1/nope': 403,
      'GET /api/pages/nope': 404,
      'GET /api/open/nope': 404,
      'GET /api/nope': 404,
      'GET /api': 404,
      'GET /elsewhere': 404,
    })
    expect(await statuses(app, { ...user, role: 'admin' })).toMatchObject({
      'PUT /api/keys': 404,
      'GET /api/keys/1/nope': 404,
    })
    // routes answer as they did
    expect((await app.request('/api/pages')).status).toBe(200)
    expect((await app.request('/api/keys', { headers: { ...user, role: 'admin' } })).status).toBe(200)
    await app.close()
  })

  test('each guard is asked once for a request', async () => {
    let calls = 0
    @Injectable()
    class Counting implements CanActivate {
      canActivate() {
        calls++
        return true
      }
    }
    const app = await createApp({
      controllers: [Keys],
      guards: [Counting],
      guardUnknownPaths: true,
      logger: false,
    })
    await app.request('/keys/nope', { headers: { role: 'admin' } })
    expect(calls).toBe(1)
    calls = 0
    await app.request('/keys', { headers: { role: 'admin' } })
    expect(calls).toBe(1)
    await app.close()
  })

  test('a prefix that ends in a wildcard is asked for the path in front of the wildcard too', async () => {
    let calls = 0
    const counting = (context: ExecutionContext) => {
      calls++
      return admin(context)
    }
    @Controller('files/*')
    @UseGuards(counting)
    class Files {
      @Get('list')
      list() {
        return []
      }
    }
    const app = await createApp({
      controllers: [Files],
      prefix: 'api',
      guardUnknownPaths: true,
      logger: false,
    })
    for (const path of ['/api/files', '/api/files/a', '/api/files/a/b']) {
      calls = 0
      expect([path, (await app.request(path)).status, calls]).toEqual([path, 403, 1])
      calls = 0
      const allowed = await app.request(path, { headers: { role: 'admin' } })
      expect([path, allowed.status, calls]).toEqual([path, 404, 1])
    }
    expect((await app.request('/api/elsewhere')).status).toBe(404)
    await app.close()
  })

  test('so is the path in front of a last parameter that may be left out', async () => {
    for (const [prefix, below] of [
      ['files/:id?', '/api/files/7'],
      ['files/:id{[0-9]{1,3}}?', '/api/files/7'],
      ['shelf/:name{[a-z]+}/:id{[0-9]+}?', '/api/shelf/a/7'],
    ] as const) {
      let calls = 0
      @Controller(prefix)
      @UseGuards((context: ExecutionContext) => {
        calls++
        return admin(context)
      })
      class Files {
        @Get()
        list() {
          return []
        }
      }
      const app = await createApp({
        controllers: [Files],
        prefix: 'api',
        guardUnknownPaths: true,
        logger: false,
      })
      const front = below.replace(/\/7$/, '')
      for (const path of [front, `${front}/`, below, `${below}/a`]) {
        calls = 0
        expect([path, (await app.request(path, { method: 'POST' })).status, calls]).toEqual([path, 403, 1])
      }
      expect((await app.request('/api/shelf', { method: 'POST' })).status).toBe(404)
      await app.close()
    }
  })

  test('the controller that has that very path is asked for it, and not the one with the wildcard', async () => {
    for (const open of ['files/*', 'files/:id?', 'files/:id{[0-9]+}?']) {
      @Controller(open)
      @UseGuards(() => true)
      class Below {
        @Get('list')
        list() {}
      }
      @Controller('files')
      @UseGuards(admin)
      class Files {
        @Get('all')
        all() {}
      }
      for (const controllers of [
        [Below, Files],
        [Files, Below],
      ]) {
        const app = await createApp({ controllers, guardUnknownPaths: true, logger: false })
        const status = async (path: string) => (await app.request(path, { method: 'POST' })).status
        expect([open, await status('/files')]).toEqual([open, 403])
        expect([open, await status('/files/7')]).toEqual([open, 404])
        // A pattern takes no more than it says.
        expect([open, await status('/files/abc')]).toEqual([open, open.includes('{') ? 403 : 404])
        await app.close()
      }
    }
  })

  test('a plain route added afterwards under a guarded place is behind its guards too', async () => {
    const app = await make(true)
    app.hono.get('/api/keys/export', (c) => c.text('rows'))
    expect((await app.request('/api/keys/export')).status).toBe(401)
    expect((await app.request('/api/keys/export', { headers: { ...user, role: 'admin' } })).status).toBe(200)
    await app.close()
  })
})

describe('mount', () => {
  const router = () =>
    new Hono().get('/session', (c) => c.json({ ok: true })).post('/sign-in', (c) => c.json({}))

  @Controller('posts')
  class Posts {
    @Get()
    @Public()
    list() {
      return []
    }
  }

  test('puts a router under its path, behind the guards, and lists it', async () => {
    const app = await createApp({
      controllers: [Posts],
      prefix: 'api',
      guards: [signedIn],
      mount: [
        { path: 'auth', router: router(), public: true },
        { path: 'admin', router: router(), guards: [admin] },
      ],
      requireGuards: true,
      logger: false,
    })
    expect((await app.request('/api/auth/session')).status).toBe(200)
    expect((await app.request('/api/admin/session')).status).toBe(401)
    expect((await app.request('/api/admin/session', { headers: user })).status).toBe(403)
    expect((await app.request('/api/admin/session', { headers: { ...user, role: 'admin' } })).status).toBe(
      200,
    )
    // a path of the router that has no route is behind the guards as well
    expect((await app.request('/api/admin/nope')).status).toBe(401)
    expect((await app.request('/api/admin')).status).toBe(401)
    expect(app.mounts()).toEqual([
      {
        path: '/api/auth',
        public: true,
        guards: [],
        routes: [
          { method: 'GET', path: '/api/auth/session' },
          { method: 'POST', path: '/api/auth/sign-in' },
        ],
      },
      {
        path: '/api/admin',
        public: false,
        guards: [signedIn, admin],
        routes: [
          { method: 'GET', path: '/api/admin/session' },
          { method: 'POST', path: '/api/admin/sign-in' },
        ],
      },
    ])
    await app.close()
  })

  test('asks each guard once', async () => {
    let calls = 0
    const counting = () => {
      calls++
      return true
    }
    const app = await createApp({
      mount: [{ path: 'auth', router: router(), guards: [counting] }],
      logger: false,
    })
    await app.request('/auth/session')
    await app.request('/auth')
    expect(calls).toBe(2)
    await app.close()
  })

  test('a router without guards stops the boot under requireGuards', async () => {
    await expect(
      createApp({ mount: [{ path: 'auth', router: router() }], requireGuards: true, logger: false }),
    ).rejects.toThrow(/mounted routers have neither guards nor `public: true`:\n {2}\/auth/)
    // the app's guards count
    const app = await createApp({
      mount: [{ path: 'auth', router: router() }],
      guards: [signedIn],
      requireGuards: true,
      logger: false,
    })
    expect((await app.request('/auth/session')).status).toBe(401)
    await app.close()
  })

  test('a router that is a function is made at boot, with what it injects', async () => {
    @Injectable()
    class Sessions {
      current() {
        return { user: 'ada' }
      }
    }
    const order: string[] = []
    const plugin: Plugin = {
      name: 'sign-in',
      mount: [
        {
          path: 'plugin',
          public: true,
          router: async () => {
            order.push('plugin')
            return new Hono().get('/ping', (c) => c.text('pong'))
          },
        },
      ],
    }
    const app = await createApp({
      controllers: [Posts],
      providers: [Sessions],
      prefix: 'api',
      guards: [signedIn],
      plugins: [plugin],
      mount: [
        {
          path: 'auth',
          public: true,
          router: () => {
            order.push('app')
            const sessions = inject(Sessions)
            return new Hono().get('/session', (c) => c.json(sessions.current()))
          },
        },
      ],
      requireGuards: true,
      logger: false,
    })
    expect(await (await app.request('/api/auth/session')).json()).toEqual({ user: 'ada' })
    expect(await (await app.request('/api/plugin/ping')).text()).toBe('pong')
    // the app's own first, then what plugins bring
    expect(order).toEqual(['app', 'plugin'])
    expect(app.mounts().map((mount) => [mount.path, mount.routes.length])).toEqual([
      ['/api/auth', 1],
      ['/api/plugin', 1],
    ])
    await app.close()

    await expect(
      createApp({
        mount: [{ path: 'auth', public: true, router: (() => ({})) as never }],
        logger: false,
      }),
    ).rejects.toThrow('hino: the router mounted at /auth is not a Hono instance.')
    await expect(
      createApp({
        plugins: [{ name: 'open', mount: [{ path: 'open', router: () => new Hono() }] }],
        requireGuards: true,
        logger: false,
      }),
    ).rejects.toThrow(/mounted routers have neither guards nor `public: true`:\n {2}\/open/)
  })

  test('a mounted router goes before a controller route that would take its paths', async () => {
    @Controller()
    class Anything {
      @Get(':collection/:id')
      @Public()
      one() {
        return { from: 'controller' }
      }
    }
    const app = await createApp({
      controllers: [Anything],
      mount: [{ path: 'auth', router: router(), public: true }],
      logger: false,
    })
    expect(await (await app.request('/auth/session')).json()).toEqual({ ok: true })
    expect(await (await app.request('/posts/1')).json()).toEqual({ from: 'controller' })
    await app.close()
  })
})

describe('a path that the guards in front of it would not cover', () => {
  const router = new Hono().get('/', (c) => c.text('rows')).get('/export', (c) => c.text('rows'))
  const mounted = (path: string, options: AppOptions = {}) =>
    createApp({ mount: [{ path, router, guards: [admin] }], logger: false, ...options })

  test('a wildcard in the path of a mounted router stops the boot', async () => {
    await expect(mounted('/auth/*')).rejects.toThrow(
      'hino: the router mounted at /auth/* has a `*` in its path, and its guards would not run for every path ' +
        'that it takes. Leave the `*` out: a mounted router has every path under its own.',
    )
    for (const path of ['*', 'auth*', 'a/*/b', '/:id{[0-9]+}/*']) {
      await expect(mounted(path)).rejects.toThrow('has a `*` in its path')
    }
    // A public one too, and one of a plugin: what it is behind may change later.
    await expect(
      createApp({ mount: [{ path: 'auth/*', router, public: true }], logger: false }),
    ).rejects.toThrow('has a `*` in its path')
    await expect(
      createApp({ plugins: [{ name: 'p', mount: [{ path: 'auth/*', router }] }], logger: false }),
    ).rejects.toThrow('has a `*` in its path')
  })

  test('so does a last parameter that may be left out, and a pattern with a slash in it', async () => {
    for (const path of ['auth/:id?', 'auth/:id{[0-9]+}?']) {
      await expect(mounted(path)).rejects.toThrow('ends with a parameter that may be left out')
    }
    await expect(mounted('auth/:id{a/b}')).rejects.toThrow('has a pattern with a `/` in it')
  })

  test('a parameter and a pattern in the path are behind the guards', async () => {
    for (const path of ['auth/:id', 'auth/:id{[0-9]+}', 'auth/:id{[0-9]{1,3}}', 'auth/:id{[0-9]*}']) {
      const app = await mounted(path)
      expect((await app.request('/auth/7')).status, path).toBe(403)
      expect((await app.request('/auth/7/export')).status, path).toBe(403)
      expect((await app.request('/auth/7/export', { headers: { role: 'admin' } })).status, path).toBe(200)
      await app.close()
    }
  })

  test('the prefix of the app counts too', async () => {
    await expect(mounted('auth', { prefix: 'api/*' })).rejects.toThrow(
      'hino: the router mounted at /api/*/auth has a `*` in its path',
    )
  })
})

describe('app.plainRoutes()', () => {
  @Controller('posts')
  class Posts {
    @Get()
    list() {
      return []
    }
  }

  test('lists what is on the Hono instance and is not a controller, a mount or the app’s own', async () => {
    const hono = new Hono()
    hono.use('/before/*', async (_c, next) => next())
    hono.get('/before/ping', (c) => c.text('pong'))
    const app = await createApp({
      hono,
      controllers: [Posts],
      guards: [signedIn],
      middleware: [async (_c, next) => next()],
      mount: [{ path: 'auth', router: new Hono().get('/session', (c) => c.json({})) }],
      health: true,
      guardUnknownPaths: true,
      logger: false,
    })
    expect(app.plainRoutes()).toEqual([
      { method: 'ALL', path: '/before/*' },
      { method: 'GET', path: '/before/ping' },
    ])
    app.hono.post('/after', (c) => c.text(''))
    expect(app.plainRoutes()).toContainEqual({ method: 'POST', path: '/after' })
    await app.close()
  })
})
