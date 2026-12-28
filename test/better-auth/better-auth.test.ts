import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { APIError } from 'better-auth/api'
import { admin, bearer } from 'better-auth/plugins'
import type { Context } from 'hono'
import { cors } from 'hono/cors'
import { sign } from 'hono/jwt'
import { expect, test, vi } from 'vitest'
import {
  Auth,
  type Authenticator,
  definePermissions,
  firstOf,
  RolesGuard,
  SignedIn,
  signedInAs,
} from '../../src/auth/index.js'
import { jwtAuthenticator } from '../../src/auth/jwt.js'
import { betterAuthPlugin, betterAuthToken, sessionKey } from '../../src/better-auth/index.js'
import {
  type App,
  type CanActivate,
  Controller,
  createToken,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpException,
  type Input,
  inject,
  Post,
  Public,
  ROLES_KEY,
  Roles,
  Sse,
} from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

// The real better-auth, on its own adapter for memory: no database, and the rows are in reach.
type Store = Record<string, Record<string, unknown>[]>
const newStore = (): Store => ({ user: [], session: [], account: [], verification: [] })
const url = 'http://localhost:3000'

const makeAuth = (store: Store, more: { basePath?: string } = {}) =>
  betterAuth({
    baseURL: url,
    secret: 'a-secret-for-tests-only-0123456789abcdef',
    database: memoryAdapter(store),
    emailAndPassword: { enabled: true },
    plugins: [admin(), bearer()],
    logger: { disabled: true },
    ...more,
  })
type Instance = ReturnType<typeof makeAuth>

const Session = sessionKey<Instance>()
const BetterAuth = betterAuthToken<Instance>()
const STORE = createToken<Store>('store')

@Controller()
class Routes {
  private auth = inject(Auth)
  private betterAuth = inject(BetterAuth)

  @Get('me')
  me(_input: Input, c: Context) {
    const { user, session } = Session.get(c)
    return { email: user.email, role: user.role, hasSession: session.token.length > 0 }
  }

  @Public()
  @Get('open')
  async open(_input: Input, c: Context) {
    return { email: (await this.auth.find(c, Session))?.user.email ?? null }
  }

  @Public()
  @Get('quiet')
  quiet() {
    return { ok: true }
  }

  @Roles('admin')
  @Get('reports')
  reports() {
    return { ok: true }
  }

  // An id that better-auth does not know is its APIError, and the handler has no `try`.
  @Roles('admin')
  @Post('ban/:id')
  @HttpCode(204)
  async ban({ params }: Input, c: Context) {
    await this.betterAuth.api.banUser({
      body: { userId: (params as { id: string }).id },
      headers: c.req.raw.headers,
    })
  }
}

const build = (options: Record<string, unknown> = {}, plugin: object = {}) =>
  createTestApp({
    controllers: [Routes],
    providers: [{ provide: STORE, useValue: newStore() }],
    // The function runs at boot in an injection context, as it does for a database.
    plugins: [betterAuthPlugin({ auth: () => makeAuth(inject(STORE)), ...plugin })],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
    ...options,
  })

// better-auth refuses a POST from another origin, so a request names the application's own.
const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: url, ...headers },
  body: JSON.stringify(body),
})
const password = 'correct horse battery'
const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')

async function signUp(app: App, name: string, base = '/api/auth') {
  const response = await app.request(
    `${base}/sign-up/email`,
    post({ name, email: `${name}@example.com`, password }),
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as { user: { id: string } }
  return {
    id: body.user.id,
    cookie: { cookie: cookiesOf(response) },
    bearer: { authorization: `Bearer ${response.headers.get('set-auth-token')}` },
  }
}

test("sign-up, sign-in and sign-out are better-auth's routes, and a session opens a guarded route", async () => {
  const app = await build()

  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(await none.json()).toMatchObject({ title: 'Unauthorized', detail: 'Sign in first' })

  const ana = await signUp(app, 'ana')
  const me = await app.request('/me', { headers: ana.cookie })
  expect(await me.json()).toEqual({ email: 'ana@example.com', role: 'user', hasSession: true })

  // better-auth answers for its own routes, in its own format.
  const wrong = await app.request(
    '/api/auth/sign-in/email',
    post({ email: 'ana@example.com', password: 'not this one' }),
  )
  expect(wrong.status).toBe(401)
  expect(wrong.headers.get('content-type')).toContain('application/json')
  expect(await wrong.json()).toMatchObject({ code: 'INVALID_EMAIL_OR_PASSWORD' })

  const signIn = await app.request('/api/auth/sign-in/email', post({ email: 'ana@example.com', password }))
  const again = { cookie: cookiesOf(signIn) }
  expect((await app.request('/me', { headers: again })).status).toBe(200)

  expect((await app.request('/api/auth/sign-out', post({}, again))).status).toBe(200)
  expect((await app.request('/me', { headers: again })).status).toBe(401)
  expect(
    (await app.request('/me', { headers: { cookie: 'better-auth.session_token=made-up' } })).status,
  ).toBe(401)
})

test("with better-auth's bearer plugin a token in Authorization is the session", async () => {
  const app = await build()
  const ana = await signUp(app, 'ana')

  expect(await (await app.request('/me', { headers: ana.bearer })).json()).toMatchObject({
    email: 'ana@example.com',
  })
  expect((await app.request('/me', { headers: { authorization: 'Bearer made-up' } })).status).toBe(401)
})

test('the session is read once for a guarded route and never for a public one', async () => {
  const app = await build()
  const ana = await signUp(app, 'ana')
  const read = vi.spyOn(app.get(BetterAuth).api, 'getSession')

  expect((await app.request('/quiet', { headers: ana.cookie })).status).toBe(200)
  expect((await app.request('/nowhere', { headers: ana.cookie })).status).toBe(404)
  expect(read).toHaveBeenCalledTimes(0)

  // Two guards ask, SignedIn and RolesGuard: one read.
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)
  expect(read).toHaveBeenCalledTimes(1)

  // A public route that asks gets the session, or nobody.
  expect(await (await app.request('/open', { headers: ana.cookie })).json()).toEqual({
    email: 'ana@example.com',
  })
  expect(await (await app.request('/open')).json()).toEqual({ email: null })
  expect(read).toHaveBeenCalledTimes(3)
})

test('@Roles() reads the role that the admin plugin keeps', async () => {
  const app = await build()
  const ana = await signUp(app, 'ana')

  expect((await app.request('/reports')).status).toBe(401)
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)

  const row = app.get(STORE).user!.find((user) => user.id === ana.id)!
  row.role = 'admin'
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(200)

  // Several roles are kept with commas.
  row.role = 'support, admin'
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(200)
  row.role = 'support'
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)
})

test('a role that is a list is read as one, and a role that is neither is no role', async () => {
  // What `getSession` answers is the plugin's to read, whatever the adapter keeps.
  let role: unknown = ['admin', 7]
  const app = await build(
    {},
    {
      auth: () => {
        const instance = makeAuth(inject(STORE))
        const { getSession } = instance.api
        const withRole = async (context: Parameters<typeof getSession>[0]) => {
          const result = (await getSession(context)) as unknown as { response: { user: object } | null }
          if (result.response) result.response.user = { ...result.response.user, role }
          return result
        }
        return { ...instance, api: { ...instance.api, getSession: withRole } } as unknown as Instance
      },
    },
  )
  const ana = await signUp(app, 'ana')

  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(200)
  role = ['support']
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)
  role = 1
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)
  role = null
  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(403)
})

test('mapError answers only for an APIError that is an error', () => {
  const { mapError } = betterAuthPlugin({ auth: () => makeAuth(newStore()) })
  const map = (error: unknown) => (mapError as (error: unknown, c: Context) => unknown)(error, {} as Context)

  expect(map(new Error('not from better-auth'))).toBeUndefined()
  // A redirect is thrown as an APIError too, and is not a problem to report.
  expect(map(new APIError('FOUND', { message: 'elsewhere' }))).toBeUndefined()
  // What better-auth could not do is left a 500, which is logged and sent without its message.
  expect(map(new APIError('INTERNAL_SERVER_ERROR', { message: 'the database said no' }))).toBeUndefined()

  const plain = map(new APIError('BAD_REQUEST', { message: 'No such thing' })) as HttpException
  expect(plain).toBeInstanceOf(HttpException)
  expect(plain.getResponse()).toEqual({
    type: 'about:blank',
    title: 'Bad Request',
    status: 400,
    detail: 'No such thing',
  })

  const coded = map(new APIError('FORBIDDEN', { message: 'Not yours', code: 'NOT_OWNER' })) as HttpException
  expect(coded.getResponse()).toMatchObject({ status: 403, detail: 'Not yours', code: 'NOT_OWNER' })
})

test('the `roles` option replaces the rule, and gets the type of the session', async () => {
  const app = await build(
    {},
    { roles: ({ user }: Instance['$Infer']['Session']) => (user.name === 'ana' ? ['admin'] : []) },
  )
  const ana = await signUp(app, 'ana')
  const bo = await signUp(app, 'bo')

  expect((await app.request('/reports', { headers: ana.cookie })).status).toBe(200)
  expect((await app.request('/reports', { headers: bo.cookie })).status).toBe(403)
})

test('`roles: false` leaves @Roles() to a guard of the application', async () => {
  class OwnRoles implements CanActivate {
    canActivate(context: ExecutionContext) {
      const needed = context.getMetadata<string[]>(ROLES_KEY)
      return !needed || needed.includes(Session.get(context.c).user.name)
    }
  }
  const app = await build({ guards: [SignedIn, OwnRoles] }, { roles: false })
  const admin = await signUp(app, 'admin')
  const bo = await signUp(app, 'bo')

  expect((await app.request('/reports', { headers: admin.cookie })).status).toBe(200)
  expect((await app.request('/reports', { headers: bo.cookie })).status).toBe(403)

  // Without it, @Roles() that RolesGuard does not guard stops the boot, as in hinojs/auth.
  await expect(build({ guards: [SignedIn, OwnRoles] })).rejects.toThrow(/RolesGuard does not guard them/)
})

test('a session that better-auth extends sends its new cookie with the response', async () => {
  const app = await build()
  const ana = await signUp(app, 'ana')

  const fresh = await app.request('/me', { headers: ana.cookie })
  expect(fresh.headers.getSetCookie()).toEqual([])

  // A session lasts a week and is extended once a day. One that ends in an hour is due.
  app.get(STORE).session![0]!.expiresAt = new Date(Date.now() + 60 * 60 * 1000)

  const extended = await app.request('/me', { headers: ana.cookie })
  expect(extended.status).toBe(200)
  expect(extended.headers.getSetCookie().join()).toMatch(/better-auth\.session_token=.+Max-Age=604800/)
})

test('an APIError from a call in a handler is a problem with its status and code', async () => {
  const app = await build()
  const ana = await signUp(app, 'ana')
  const bo = await signUp(app, 'bo')
  app.get(STORE).user!.find((user) => user.id === ana.id)!.role = 'admin'

  const unknown = await app.request('/ban/nobody', post({}, ana.cookie))
  expect(unknown.status).toBe(404)
  expect(unknown.headers.get('content-type')).toContain('application/problem+json')
  expect(await unknown.json()).toMatchObject({ title: 'Not Found', code: 'USER_NOT_FOUND' })

  // A ban ends the user's sessions: the cookie is worth nothing from here on.
  expect((await app.request(`/ban/${bo.id}`, post({}, ana.cookie))).status).toBe(204)
  expect((await app.request('/me', { headers: bo.cookie })).status).toBe(401)
})

test('signedInAs replaces the session read, and better-auth is not asked', async () => {
  const session = { user: { email: 'eve@example.com', role: 'admin' }, session: { token: 'none' } }
  const app = await build({ overrides: [signedInAs(session)] })
  const read = vi.spyOn(app.get(BetterAuth).api, 'getSession')

  expect(await (await app.request('/me')).json()).toMatchObject({ email: 'eve@example.com', role: 'admin' })
  // The roles rule stays the plugin's.
  expect((await app.request('/reports')).status).toBe(200)
  expect(read).toHaveBeenCalledTimes(0)
})

test("the application's middleware runs for better-auth's routes", async () => {
  const origin = 'http://localhost:5173'
  const app = await build({ middleware: [cors({ origin, credentials: true })] })

  const preflight = await app.request('/api/auth/sign-in/email', {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST' },
  })
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
  expect(preflight.headers.get('access-control-allow-credentials')).toBe('true')

  // And for an answer of better-auth's own.
  const ok = await app.request('/api/auth/ok', { headers: { origin } })
  expect(ok.status).toBe(200)
  expect(ok.headers.get('access-control-allow-origin')).toBe(origin)
})

test("the routes are at better-auth's base path, outside the prefix and the route table", async () => {
  const app = await build(
    { prefix: 'v1' },
    { auth: () => makeAuth(inject(STORE), { basePath: '/accounts/' }) },
  )

  const ana = await signUp(app, 'ana', '/accounts')
  expect((await app.request('/v1/me', { headers: ana.cookie })).status).toBe(200)
  expect((await app.request('/api/auth/ok')).status).toBe(404)
  expect((await app.request('/v1/accounts/ok')).status).toBe(404)
  // A path that better-auth does not know is its own 404.
  expect((await app.request('/accounts/no-such-route')).status).toBe(404)
  expect(app.routes().some((route) => route.path.includes('accounts'))).toBe(false)
})

test("better-auth's routes get a body limit, which it does not have itself", async () => {
  const large = post({ email: 'ana@example.com', password: 'x'.repeat(2_000_000) })

  const app = await build()
  const refused = await app.request('/api/auth/sign-in/email', large)
  expect(refused.status).toBe(413)
  expect(await refused.json()).toEqual({
    message: 'The request body is too large',
    code: 'PAYLOAD_TOO_LARGE',
  })

  const small = await build({}, { bodyLimit: 200 })
  expect(
    (
      await small.request(
        '/api/auth/sign-in/email',
        post({ email: 'a@example.com', password: 'x'.repeat(300) }),
      )
    ).status,
  ).toBe(413)

  // Without a limit better-auth reads it all, and then says what is wrong with it.
  const open = await build({}, { bodyLimit: false })
  expect((await open.request('/api/auth/sign-in/email', large)).status).not.toBe(413)
})

test('the instance may be made by an async function, and closing the app leaves nothing open', async () => {
  const store = newStore()
  const app = await build({}, { auth: async () => makeAuth(store) })

  const ana = await signUp(app, 'ana')
  expect((await app.request('/me', { headers: ana.cookie })).status).toBe(200)
  await expect(app.close()).resolves.toBeUndefined()
})

test('auth() of hinojs/auth beside the plugin stops the boot: the plugin is the authenticator', async () => {
  const { auth } = await import('../../src/auth/index.js')
  const second = auth({ authenticator: () => ({ authenticate: () => null }) })
  await expect(
    build({ plugins: [betterAuthPlugin({ auth: () => makeAuth(newStore()) }), second] }),
  ).rejects.toThrow(/Authenticator/)
})

test('permissions of a session, and other credentials beside it', async () => {
  const secret = 'another-secret-0123456789abcdef0123'
  type Can = { report: { actions: 'read' } }
  const { Permission, decide } = definePermissions<Can>()
  @Controller('stats')
  class Stats {
    @Permission('report', 'read')
    @Get()
    stats() {
      return { ok: true }
    }
  }
  const store = newStore()
  const app = await createTestApp({
    controllers: [Stats],
    plugins: [
      betterAuthPlugin({
        auth: () => makeAuth(store),
        authenticator: (own) =>
          firstOf(
            {
              challenge: 'ApiKey',
              has: (c) => c.req.header('x-api-key') !== undefined,
              authenticate: (c) => (c.req.header('x-api-key') === 'k-1' ? { machine: 'printer' } : null),
            },
            jwtAuthenticator<{ sub: string }>({ secret, alg: 'HS256' }),
            own,
          ),
        permissions: () => (caller) =>
          decide(
            (need) =>
              need.action === 'read' &&
              ('machine' in caller || 'sub' in caller || caller.user.role === 'admin'),
          ),
      }),
    ],
  })
  const signUp = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({ name: 'Ada', email: 'ada@example.com', password: 'a-long-password' }),
  })
  expect(signUp.status).toBe(200)
  const authorization = `Bearer ${signUp.headers.get('set-auth-token')}`
  const status = async (headers: Record<string, string>) => (await app.request('/stats', { headers })).status

  const nobody = await app.request('/stats')
  expect(nobody.status).toBe(401)
  expect(nobody.headers.get('www-authenticate')).toBe('ApiKey, Bearer')
  expect(await status({ authorization })).toBe(403)
  store.user![0]!.role = 'admin'
  expect(await status({ authorization })).toBe(200)
  expect(await status({ 'x-api-key': 'k-1' })).toBe(200)
  expect(await status({ 'x-api-key': 'wrong', authorization })).toBe(401)
  // The session's own bearer token has no three parts, so it is not taken for the other's.
  expect(authorization.split('.').length).not.toBe(3)
  expect(await status({ authorization: `Bearer ${await sign({ sub: 'service' }, secret, 'HS256')}` })).toBe(
    200,
  )
})

@Controller('notes')
class Notes {
  private auth = inject(Auth)

  @Post()
  async add(_input: Input, c: Context) {
    return { email: (await this.auth.find(c, Session))?.user?.email }
  }

  @Public()
  @Post('open')
  open() {
    return { ok: true }
  }
}

const foreign = { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }

test("a request that another site started does not count with the browser's cookie", async () => {
  const app = await build({ controllers: [Notes] })
  const ana = await signUp(app, 'ana')
  const add = async (headers: Record<string, string>, path = '/notes', on = app) => {
    // A form of another site: no CORS preflight comes before it.
    const type = { 'content-type': 'application/x-www-form-urlencoded' }
    return (await on.request(path, { method: 'POST', body: 'a=1', headers: { ...type, ...headers } })).status
  }
  expect(await add(ana.cookie)).toBe(201) // no browser
  expect(await add({ ...ana.cookie, origin: url, 'sec-fetch-site': 'same-origin' })).toBe(201)
  expect(await add({ ...ana.cookie, origin: url })).toBe(201)
  expect(await add({ ...ana.cookie, origin: 'http://localhost', host: 'localhost' })).toBe(201)

  expect(await add({ ...ana.cookie, ...foreign })).toBe(403)
  expect(await add({ ...ana.cookie, ...foreign }, '/notes/open')).toBe(403)
  expect(await add({ ...ana.cookie, origin: foreign.origin, host: 'localhost' })).toBe(403)
  expect(await add({ ...ana.cookie, origin: 'null', host: 'localhost' })).toBe(403)
  // A subdomain is the same site, to which a `Lax` cookie goes too.
  const sub = { origin: 'http://blog.localhost:3000', 'sec-fetch-site': 'same-site' }
  expect(await add({ ...ana.cookie, ...sub })).toBe(403)
  const answer = await app.request('/notes', { method: 'POST', headers: { ...ana.cookie, ...foreign } })
  expect(await answer.json()).toMatchObject({ status: 403, code: 'cross_site' })
  // Reading is never refused.
  expect((await app.request('/notes', { headers: { ...ana.cookie, ...foreign } })).status).toBe(404)

  // A token that a script put into a header counts, and the cookie beside it does not.
  expect(await add({ ...ana.bearer, ...foreign })).toBe(201)
  expect(await add({ ...ana.bearer, ...ana.cookie, ...foreign })).toBe(201)
  expect(await add({ authorization: 'Bearer made-up', ...ana.cookie, ...foreign })).toBe(403)
  // Nothing that a browser adds by itself: a public route answers whoever asks.
  expect(await add(foreign, '/notes/open')).toBe(201)
  expect(await add(foreign)).toBe(401)

  const off = await build({ controllers: [Notes] }, { crossSite: false })
  const bo = await signUp(off, 'bo')
  expect(await add({ ...bo.cookie, ...foreign }, '/notes', off)).toBe(201)
})

test('without Sec-Fetch-Site the origin says it: its scheme, and its host however that is written', async () => {
  const app = await build({ controllers: [Notes] })
  const ana = await signUp(app, 'ana')
  const add = async (at: string, origin: string, more: Record<string, string> = {}) => {
    const headers = { ...ana.cookie, host: 'shop.example', origin, ...more }
    return (await app.request(`${at}/notes`, { method: 'POST', headers })).status
  }
  const [plain, tls] = ['http://shop.example', 'https://shop.example']
  expect(await add(tls, tls)).toBe(201)
  expect(await add(plain, plain)).toBe(201)
  // A page of `http:` may be anyone's who is in between.
  expect(await add(tls, plain)).toBe(403)
  // A proxy that ends TLS: the app sees `http:`, and the browser said `https:`.
  expect(await add(plain, tls)).toBe(201)
  expect(await add(plain, tls, { 'x-forwarded-proto': 'https' })).toBe(201)
  expect(await add(plain, tls, { 'x-forwarded-proto': 'http' })).toBe(201)
  // Where that proxy says so, a page of `http:` is refused there too.
  expect(await add(plain, plain, { 'x-forwarded-proto': 'https' })).toBe(403)
  expect(await add(plain, plain, { 'x-forwarded-proto': 'HTTPS, http' })).toBe(403)
  expect(await add(plain, plain, { forwarded: 'for=192.0.2.1;proto=https, for=10.0.0.1' })).toBe(403)
  expect(await add(plain, plain, { 'x-forwarded-proto': 'http' })).toBe(201)

  expect(await add(tls, tls, { host: 'SHOP.Example' })).toBe(201)
  expect(await add(tls, tls, { host: 'shop.example:443' })).toBe(201)
  expect(await add(plain, tls, { host: 'shop.example:443' })).toBe(201)
  expect(await add(plain, plain, { host: 'shop.example:80' })).toBe(201)
  expect(await add(tls, tls, { host: 'shop.example:8443' })).toBe(403)
  expect(await add(tls, 'https://shop.example:8443')).toBe(403)
  expect(await add(tls, tls, { host: 'not a host' })).toBe(403)
  // An application or an extension is none of this host's pages.
  expect(await add(tls, 'capacitor://shop.example')).toBe(403)
})

test("with better-auth at the root, the application's own routes are still checked", async () => {
  const app = await build(
    { controllers: [Notes] },
    {
      auth: () =>
        makeAuth(inject(STORE), { basePath: '/', advanced: { disableOriginCheck: false } } as object),
    },
  )
  const ana = await signUp(app, 'ana', '')
  const send = (path: string, headers = {}) => app.request(path, post({}, { ...ana.cookie, ...headers }))
  expect((await send('/notes/open')).status).toBe(201)
  for (const path of ['/notes/open', '/notes', '/no/such/route']) {
    const answer = await send(path, foreign)
    expect([answer.status, await answer.json()], path).toMatchObject([403, { code: 'cross_site' }])
  }
  // better-auth's own routes answer for themselves, by the method too.
  expect(await (await send('/sign-out', foreign)).json()).toMatchObject({ code: 'INVALID_ORIGIN' })
  const callback = await send('/callback/apple', foreign)
  expect(((await callback.json().catch(() => ({}))) as { code?: string }).code).not.toBe('cross_site')
  expect(await (await send('/get-session/more', foreign)).json()).toMatchObject({ code: 'cross_site' })
})

test("a front end on another origin is one of better-auth's trustedOrigins, as for signing in", async () => {
  const origin = 'https://app.example.com'
  const lists = [
    [origin],
    ['https://*.example.com'],
    async (request?: Request) => (request?.headers.get('origin') === origin ? [origin] : []),
  ]
  for (const trustedOrigins of lists) {
    const app = await build(
      { controllers: [Notes] },
      { auth: () => makeAuth(inject(STORE), { trustedOrigins } as object) },
    )
    const ana = await signUp(app, 'ana')
    const add = async (from: string) =>
      (await app.request('/notes', post({}, { ...ana.cookie, ...foreign, origin: from }))).status
    expect(await add(origin)).toBe(201)
    expect(await add('https://evil.example')).toBe(403)
  }
})

test("better-auth's own routes answer for themselves, and other credentials say what they are", async () => {
  const machine = {
    has: (c: Context) => c.req.header('x-api-key') !== undefined,
    crossSiteSafe: () => true,
    authenticate: (c: Context) => (c.req.header('x-api-key') === 'k-1' ? { machine: 'printer' } : null),
  }
  const basic = {
    has: (c: Context) => c.req.header('authorization')?.startsWith('Basic ') === true,
    authenticate: () => ({ machine: 'ada' }),
  }
  const app = await build(
    { controllers: [Notes] },
    {
      // better-auth leaves its own check out in a test, unless it is told not to.
      auth: () => makeAuth(inject(STORE), { advanced: { disableOriginCheck: false } } as object),
      authenticator: (own: Authenticator) => firstOf(machine, basic, own),
      roles: () => [],
    },
  )
  const ana = await signUp(app, 'ana')
  const add = async (headers: Record<string, string>) =>
    (await app.request('/notes', post({}, { ...foreign, ...headers }))).status
  expect(await add({ 'x-api-key': 'k-1', ...ana.cookie })).toBe(201)
  expect(await add({ 'x-api-key': 'k-2', ...ana.cookie })).toBe(403)
  expect(await add({ authorization: 'Basic eA==' })).toBe(403)
  expect(await add(ana.cookie)).toBe(403)

  // In its own shape, not as a problem; and Apple posts to the callback from its own site.
  const out = await app.request('/api/auth/sign-out', post({}, { ...ana.cookie, ...foreign }))
  expect([out.status, await out.json()]).toMatchObject([403, { code: 'INVALID_ORIGIN' }])
  const callback = await app.request('/api/auth/callback/apple', post({}, { ...ana.cookie, ...foreign }))
  expect(((await callback.json().catch(() => ({}))) as { code?: string }).code).not.toBe('cross_site')
})

test('a renewed session does not undo what the handler said of the same cookie', async () => {
  @Controller()
  class Leave {
    private betterAuth = inject(BetterAuth)

    @Post('leave')
    async leave(_input: Input, c: Context) {
      // The answer of better-auth, given on as it is, with the cookies that end the session.
      return this.betterAuth.api.signOut({ headers: c.req.raw.headers, asResponse: true })
    }

    @Post('other')
    other() {
      return new Response('ok', { headers: { 'set-cookie': 'theme=dark' } })
    }

    /** What a server for the edge answers an upgrade with; Node cannot make one. */
    @Get('upgrade')
    upgrade() {
      return Object.defineProperty(new Response(null), 'status', { value: 101 })
    }
  }
  const app = await build({ controllers: [Leave] })
  const ana = await signUp(app, 'ana')
  const due = () => {
    app.get(STORE).session![0]!.expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  }
  const token = (response: Response) =>
    response.headers.getSetCookie().filter((cookie) => cookie.startsWith('better-auth.session_token='))

  due()
  const other = await app.request('/other', post({}, ana.cookie))
  expect(token(other)).toHaveLength(1)
  expect(other.headers.getSetCookie()).toContain('theme=dark')
  due()
  expect((await app.request('/upgrade', { headers: ana.cookie })).status).toBe(101)
  due()
  const left = await app.request('/leave', post({}, ana.cookie))
  expect(left.status).toBe(200)
  expect(token(left)).toHaveLength(1)
  expect(token(left)[0]).toMatch(/Max-Age=0/)
})

test('on an open stream a ban counts, and the session is not renewed where no cookie can be sent', async () => {
  type Can = { report: { actions: 'read' } }
  const { Access, decide } = definePermissions<Can>()
  const store = newStore()
  @Controller()
  class Feed {
    private access = inject(Access)

    @Get('feed')
    @Sse()
    async *feed(_input: Input, c: Context) {
      const now = async () => (await this.access.of(c)).can('report', 'read')
      yield await now()
      const soon = new Date(Date.now() + 60 * 60 * 1000)
      store.session![0]!.expiresAt = soon
      yield await now()
      yield store.session![0]!.expiresAt === soon
      store.session!.length = 0
      yield await now()
    }
  }
  const app = await build(
    { controllers: [Feed] },
    { auth: () => makeAuth(store), permissions: () => () => decide(() => true) },
  )
  const ana = await signUp(app, 'ana')
  const text = await (await app.request('/feed', { headers: ana.cookie })).text()
  expect(text.match(/data: \w+/g)).toEqual(['data: true', 'data: true', 'data: true', 'data: false'])
})

test("the body limit of better-auth's routes: no number stops the boot, and what has no length is counted", async () => {
  expect(() => build({}, { bodyLimit: Number(undefined) })).toThrow(
    /betterAuthPlugin\(\{ bodyLimit \}\).*not NaN/,
  )
  const app = await build({}, { bodyLimit: 200 })
  const send = (size: number, headers: Record<string, string> = {}) => {
    const body = new Blob([JSON.stringify({ email: 'a@example.com', password: 'x'.repeat(size) })]).stream()
    const init = post({}, headers)
    return app.request('/api/auth/sign-in/email', { ...init, body, duplex: 'half' } as RequestInit)
  }
  const large = await send(300)
  expect(large.status).toBe(413)
  expect(await large.json()).toEqual({ message: 'The request body is too large', code: 'PAYLOAD_TOO_LARGE' })
  expect((await send(300, { 'content-length': '-1' })).status).toBe(413)
  expect((await send(20)).status).toBe(401)
})

test('a controller under the base path takes no cookie of another site, whoever reads it', async () => {
  const legacy = {
    has: (c: Context) => c.req.header('cookie')?.includes('legacy=') === true,
    authenticate: () => ({ legacy: 'ada' }),
  }
  const machine = {
    has: (c: Context) => c.req.header('x-api-key') !== undefined,
    crossSiteSafe: () => true,
    authenticate: () => ({ machine: 'printer' }),
  }
  @Controller('api/auth/extra')
  class Extra {
    @Post()
    add() {
      return { ok: true }
    }
  }
  for (const basePath of ['/api/auth', '/']) {
    const app = await build(
      { controllers: [Extra] },
      {
        auth: () => makeAuth(inject(STORE), { basePath }),
        authenticator: (own: Authenticator) => firstOf(machine, legacy, own),
        roles: () => [],
      },
    )
    const base = basePath === '/' ? '' : basePath
    // At the root the controller is not under better-auth's path, and is refused like any other.
    const refused = basePath === '/' ? 403 : 401
    const ana = await signUp(app, 'ana', base)
    const add = async (headers: Record<string, string>) =>
      (await app.request('/api/auth/extra', post({}, headers))).status
    expect(await add({ cookie: 'legacy=1' })).toBe(201)
    expect(await add(ana.cookie)).toBe(201)
    expect(await add({ cookie: 'legacy=1', ...foreign })).toBe(refused)
    expect(await add({ ...ana.cookie, ...foreign })).toBe(refused)
    expect(await add({ 'x-api-key': 'k', cookie: 'legacy=1', ...foreign })).toBe(201)
    expect(await add({ ...ana.bearer, ...foreign })).toBe(201)
    const callback = await app.request(`${base}/callback/apple`, post({}, { ...ana.cookie, ...foreign }))
    expect([401, 403]).not.toContain(callback.status)
  }
})

test('with the cookie cache an open stream reads the session itself, unless the cookie is all there is', async () => {
  type Can = { report: { actions: 'read' } }
  const { Access, decide } = definePermissions<Can>()
  const store = newStore()
  @Controller()
  class Feed {
    private access = inject(Access)

    @Get('feed')
    @Sse()
    async *feed(_input: Input, c: Context) {
      const now = async () => (await this.access.of(c)).can('report', 'read')
      yield await now()
      yield await now()
      store.user![0]!.role = 'banned'
      yield await now()
      store.user![0]!.role = 'user'
      store.session!.length = 0
      yield await now()
    }
  }
  const session = { cookieCache: { enabled: true, maxAge: 300 } }
  const run = async (auth: () => Instance) => {
    const app = await build(
      { controllers: [Feed] },
      {
        auth,
        permissions: () => (caller: { user: { role?: string | null } }) =>
          decide(() => caller.user.role === 'user'),
      },
    )
    const ana = await signUp(app, 'ana')
    expect(ana.cookie.cookie).toContain('session_data')
    const text = await (await app.request('/feed', { headers: ana.cookie })).text()
    return text.match(/data: \w+/g)?.map((line) => line.slice(6))
  }
  expect(await run(() => makeAuth(store, { session } as object))).toEqual(['true', 'true', 'false', 'false'])
  // Without a database the session is in the cookie and nowhere else.
  store.user!.push({ role: 'user' })
  expect(await run(() => makeAuth(store, { database: undefined } as object))).toEqual([
    'true',
    'true',
    'true',
    'true',
  ])
})
