import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { sign } from 'hono/jwt'
import { describe, expect, test } from 'vitest'
import {
  type Authenticator,
  definePermissions,
  firstOf,
  RolesGuard,
  type SelectiveAuthenticator,
  SignedIn,
  signedInAs,
} from '../../src/auth/index.js'
import { jwtAuthenticator } from '../../src/auth/jwt.js'
import {
  apiKeyOf,
  type BraceAuthInstance,
  braceAuthPlugin,
  braceAuthToken,
  TwoFactorReady,
  userKey,
} from '../../src/brace-auth/index.js'
import {
  type App,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  Roles,
} from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

interface User {
  id: string
  email: string
  role: string
}

@Injectable()
class Database {
  readonly users = new Map<string, User>([
    ['t-ada', { id: '1', email: 'ada@example.com', role: 'admin' }],
    ['t-bob', { id: '2', email: 'bob@example.com', role: 'member' }],
  ])
}

/**
 * brace-auth as the plugin sees it: a router, who a request is from, and the two questions.
 * The session is a cookie, as `cookieSession()` keeps it, or a bearer token.
 */
const makeAuth = (db: Database, options: { cookies?: boolean; twoFactor?: boolean } = {}) => {
  const tokenOf = (c: Context) =>
    c.req.header('authorization')?.replace(/^Bearer /, '') ??
    (options.cookies ? getCookie(c, 'session') : undefined)
  const userOf = (c: Context) => db.users.get(tokenOf(c) ?? '')
  const refuses = (c: Context) =>
    c.req.method !== 'GET' &&
    !c.req.header('authorization') &&
    c.req.header('sec-fetch-site') === 'cross-site'
  const routes = new Hono()
    .post('/login', async (c) => {
      const body = (await c.req.json().catch(() => ({}))) as { token?: string }
      if (!db.users.has(body.token ?? '')) return c.json({ error: 'invalid_credentials' }, 401)
      if (options.cookies) setCookie(c, 'session', body.token!)
      return c.json({ user: db.users.get(body.token!) })
    })
    .post('/slow', (c) => {
      c.header('retry-after', '60')
      return c.json({ error: 'too_many_attempts', retryAfter: 60 }, 429)
    })
    .get('/me', (c) => {
      const user = userOf(c)
      return user ? c.json({ user }) : c.json({ error: 'unauthorized' }, 401)
    })
  return {
    routes,
    userOf,
    mustSetUpTwoFactor: (id: string) => options.twoFactor === true && id === '2',
    session: options.cookies ? { refuses } : {},
    accountByEmail: (email: string) => [...db.users.values()].find((user) => user.email === email),
  } satisfies BraceAuthInstance<User> & Record<string, unknown>
}
type AuthInstance = ReturnType<typeof makeAuth>
const CurrentUser = userKey<AuthInstance>()
const Accounts = braceAuthToken<AuthInstance>()

@Controller('notes')
class Notes {
  private accounts = inject(Accounts)

  @Get()
  list(_input: Input, c: Context) {
    return { for: CurrentUser.get(c).email }
  }

  @Post()
  add() {
    return { ok: true }
  }

  @Roles('admin')
  @Get('audit')
  audit() {
    return { admin: this.accounts.accountByEmail('ada@example.com')?.id }
  }
}

const post = (body?: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body ?? {}),
})
const as = (token: string) => ({ authorization: `Bearer ${token}` })

interface Machine {
  machine: string
  id: string
}
/** Another authenticator, whose caller has an `id` that brace-auth may know as somebody else's. */
const machines: SelectiveAuthenticator<Machine> = {
  has: (c) => c.req.header('x-machine') !== undefined,
  crossSiteSafe: () => true,
  authenticate: (c) =>
    c.req.header('x-machine') === 'printer'
      ? { machine: 'printer', id: c.req.header('x-id') ?? 'm-1' }
      : null,
}

const options = (auth: Parameters<typeof makeAuth>[1] = {}, more: object = {}) => ({
  controllers: [Notes],
  providers: [Database],
  prefix: 'api',
  plugins: [
    braceAuthPlugin({
      auth: () => makeAuth(inject(Database), auth),
      roles: (user) => [user.role],
      ...more,
    }),
  ],
  guards: [SignedIn, RolesGuard],
  requireGuards: true,
  guardUnknownPaths: true,
  logger: false as const,
})

describe('braceAuthPlugin', () => {
  test('mounts the routes under the prefix, open and listed, and is the authenticator', async () => {
    const app = await createApp(options())
    expect(app.mounts()).toEqual([
      {
        path: '/api/auth',
        public: true,
        guards: [],
        routes: [
          { method: 'POST', path: '/api/auth/login' },
          { method: 'POST', path: '/api/auth/slow' },
          { method: 'GET', path: '/api/auth/me' },
        ],
      },
    ])
    // the login is open although every route of the app needs a caller
    expect((await app.request('/api/auth/login', post({ token: 't-ada' }))).status).toBe(200)
    // brace-auth's own answers, as they are
    const refused = await app.request('/api/auth/login', post({ token: 'nope' }))
    expect(refused.status).toBe(401)
    expect(await refused.json()).toEqual({ error: 'invalid_credentials' })

    expect((await app.request('/api/notes')).status).toBe(401)
    expect(await (await app.request('/api/notes', { headers: as('t-bob') })).json()).toEqual({
      for: 'bob@example.com',
    })
    expect((await app.request('/api/notes/audit', { headers: as('t-bob') })).status).toBe(403)
    expect(await (await app.request('/api/notes/audit', { headers: as('t-ada') })).json()).toEqual({
      admin: '1',
    })
    // a path with no route tells a stranger nothing
    expect((await app.request('/api/nope')).status).toBe(401)
    await app.close()
  })

  test('refuses what another site started, for every route, when the session is a cookie', async () => {
    const app = await createApp(options({ cookies: true }))
    const cookie = { cookie: 'session=t-ada' }
    expect((await app.request('/api/notes', { headers: cookie })).status).toBe(200)
    expect((await app.request('/api/notes', post({}, cookie))).status).toBe(201)
    const refused = await app.request('/api/notes', post({}, { ...cookie, 'sec-fetch-site': 'cross-site' }))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ status: 403, code: 'cross_site' })
    // a token in a header is not something a browser sends by itself
    expect(
      (await app.request('/api/notes', post({}, { ...as('t-ada'), 'sec-fetch-site': 'cross-site' }))).status,
    ).toBe(201)
    await app.close()

    const open = await createApp(options({ cookies: true }, { crossSite: false }))
    expect(
      (await open.request('/api/notes', post({}, { ...cookie, 'sec-fetch-site': 'cross-site' }))).status,
    ).toBe(201)
    await open.close()
  })

  test('with `problems`, a refusal is a problem document with its code', async () => {
    const app = await createApp(options({}, { problems: true }))
    const refused = await app.request('/api/auth/login', post({ token: 'nope' }))
    expect(refused.status).toBe(401)
    expect(refused.headers.get('content-type')).toContain('application/problem+json')
    expect(await refused.json()).toMatchObject({
      status: 401,
      detail: 'The email or the password is not right',
      code: 'invalid_credentials',
    })
    const slow = await app.request('/api/auth/slow', post())
    expect(slow.status).toBe(429)
    expect(slow.headers.get('retry-after')).toBe('60')
    expect(await slow.json()).toMatchObject({ code: 'too_many_attempts', retryAfter: 60 })
    // what is not a refusal is left alone
    expect(await (await app.request('/api/auth/login', post({ token: 't-ada' }))).json()).toEqual({
      user: { id: '1', email: 'ada@example.com', role: 'admin' },
    })
    await app.close()
  })

  test('limits the body of the routes', async () => {
    const app = await createApp(options({}, { bodyLimit: 20 }))
    const large = await app.request('/api/auth/login', post({ token: 'x'.repeat(100) }))
    expect(large.status).toBe(413)
    expect(await large.json()).toEqual({ error: 'too_large' })
    await app.close()
  })

  test('more routers go under the same path, and the path can be another', async () => {
    const app = await createApp(
      options({}, { path: 'session', routers: () => [new Hono().get('/passkeys', (c) => c.json([]))] }),
    )
    expect((await app.request('/api/session/passkeys')).status).toBe(200)
    expect((await app.request('/api/session/me', { headers: as('t-ada') })).status).toBe(200)
    expect((await app.request('/api/auth/me', { headers: as('t-ada') })).status).toBe(404)
    await app.close()
  })

  test('takes API keys beside the sessions, when asked to', async () => {
    const keyed = () => {
      const instance = makeAuth(new Database(), { cookies: true })
      const keys = new Map([
        [
          'bk_bob',
          {
            user: { id: '2', email: 'bob@example.com', role: 'member' },
            key: { data: { scopes: ['read'] } },
          },
        ],
      ])
      return { ...instance, userForApiKey: async (key: unknown) => keys.get(String(key)) }
    }
    @Controller('whoami')
    class WhoAmI {
      @Get()
      get(_input: Input, c: Context) {
        const key = apiKeyOf<ReturnType<typeof keyed>>(c)
        return { email: CurrentUser.get(c).email, scopes: key?.data.scopes ?? null }
      }
    }
    const make = (more: object) =>
      createApp({
        controllers: [WhoAmI],
        plugins: [braceAuthPlugin({ auth: keyed, ...more })],
        guards: [SignedIn],
      })
    const ask = async (app: Awaited<ReturnType<typeof make>>, headers: Record<string, string>) => {
      const res = await app.request('/whoami', { headers })
      return res.status === 200 ? await res.json() : res.status
    }

    const app = await make({ apiKeys: true })
    expect(await ask(app, { 'x-api-key': 'bk_bob' })).toEqual({ email: 'bob@example.com', scopes: ['read'] })
    expect(await ask(app, { cookie: 'session=t-ada' })).toEqual({ email: 'ada@example.com', scopes: null })
    // a key that is not valid is refused, also beside a session that is
    expect(await ask(app, { 'x-api-key': 'bk_no', cookie: 'session=t-ada' })).toBe(401)
    expect(await ask(app, { 'x-api-key': '', cookie: 'session=t-ada' })).toBe(401)
    // brace-auth's own routes take no key
    expect((await app.request('/auth/me', { headers: { 'x-api-key': 'bk_bob' } })).status).toBe(401)

    const named = await make({ apiKeys: { header: 'x-token' } })
    expect(await ask(named, { 'x-token': 'bk_bob' })).toMatchObject({ email: 'bob@example.com' })
    expect(await ask(named, { 'x-api-key': 'bk_bob' })).toBe(401)
    expect(await ask(await make({}), { 'x-api-key': 'bk_bob' })).toBe(401)
  })

  test('permissions, for a user, for an API key that may do less, and for other credentials', async () => {
    type Can = { book: { actions: 'write' } }
    const { Permission, decide } = definePermissions<Can>()
    @Controller('books')
    class Books {
      @Permission('book', 'write')
      @Get()
      books() {
        return { ok: true }
      }
    }
    const app = await createTestApp({
      controllers: [Books],
      plugins: [
        braceAuthPlugin({
          auth: () => ({
            ...makeAuth(inject(Database)),
            userForApiKey: (key: unknown) =>
              key === 'k-all' || key === 'k-none'
                ? { user: { id: '1', email: 'a@example.com', role: 'admin' }, key: { data: key } }
                : undefined,
          }),
          apiKeys: true,
          authenticator: (own) => firstOf(machines, own),
          permissions: () => (caller, c) => {
            const key = c.get('hino.brace-auth.api-key') as { data: string } | undefined
            return decide(
              (need) =>
                need.action === 'write' &&
                ('machine' in caller || (key?.data !== 'k-none' && caller.role === 'admin')),
            )
          },
        }),
      ],
    })
    const status = async (headers: Record<string, string>) =>
      (await app.request('/books', { headers })).status
    expect(await status({})).toBe(401)
    expect(await status(as('t-ada'))).toBe(200)
    expect(await status(as('t-bob'))).toBe(403)
    expect(await status({ 'x-api-key': 'k-all' })).toBe(200)
    expect(await status({ 'x-api-key': 'k-none' })).toBe(403)
    expect(await status({ 'x-machine': 'printer' })).toBe(200)
    expect(await status({ 'x-machine': 'forged', ...as('t-ada') })).toBe(401)
  })

  test('`apiKeys` with a brace-auth that has none stops the boot', async () => {
    await expect(createApp(options({}, { apiKeys: true }))).rejects.toThrow(/userForApiKey/)
  })

  test('TwoFactorReady holds back a user who still has to set it up', async () => {
    const base = options({ twoFactor: true })
    const app = await createApp({ ...base, guards: [SignedIn, TwoFactorReady, RolesGuard] })
    expect((await app.request('/api/notes', { headers: as('t-ada') })).status).toBe(200)
    const held = await app.request('/api/notes', { headers: as('t-bob') })
    expect(held.status).toBe(403)
    expect(await held.json()).toMatchObject({ code: 'two_factor_setup' })
    // the routes that set it up stay open to them
    expect((await app.request('/api/auth/me', { headers: as('t-bob') })).status).toBe(200)
    expect((await app.request('/api/notes')).status).toBe(401)
    await app.close()
  })

  test("what brace-auth checks of its users says nothing of another authenticator's caller", async () => {
    // As brace-auth has it with two-factor login required: whoever has not set it up must, and it
    // knows nothing of an id that is not one of its users.
    const required = () => {
      const auth = makeAuth(inject(Database), { cookies: true })
      return { ...auth, mustSetUpTwoFactor: (id: string) => id !== '1' }
    }
    const base = options()
    const build = (authenticator: (own: Authenticator<User>) => Authenticator<unknown>, more: object = {}) =>
      createTestApp({
        ...base,
        plugins: [braceAuthPlugin({ auth: required, roles: () => ['member'], authenticator })],
        guards: [SignedIn, TwoFactorReady, RolesGuard],
        ...more,
      })
    const app = await build((own) => firstOf(machines, own))
    const get = async (headers: Record<string, string>, on = app) =>
      (await on.request('/api/notes', { headers })).status
    expect(await get(as('t-ada'))).toBe(200)
    expect(await get(as('t-bob'))).toBe(403)
    expect(await get({ 'x-machine': 'printer' })).toBe(200)
    expect(await get({ 'x-machine': 'printer', 'x-id': '2' })).toBe(200)

    // A caller that the application made of brace-auth's user is still its user.
    const changed = await build((own) => ({
      authenticate: async (c) => {
        const user = await own.authenticate(c)
        return user ? { name: user.email } : null
      },
    }))
    expect(await get(as('t-bob'), changed)).toBe(403)
    // In a test the caller stands for a user of brace-auth.
    const bob = { id: '2', email: 'bob@example.com', role: 'member' }
    expect(await get({}, await build((own) => own, { overrides: [signedInAs(bob)] }))).toBe(403)

    // From another site: the cookie comes along by itself, another authenticator's header does not.
    const change = async (headers: Record<string, string>, on = app) =>
      (await on.request('/api/notes', post({}, { 'sec-fetch-site': 'cross-site', ...headers }))).status
    const cookie = { cookie: 'session=t-ada' }
    expect(await change({ 'x-machine': 'printer' })).toBe(201)
    expect(await change({ 'x-machine': 'printer', ...cookie })).toBe(201)
    expect(await change(cookie)).toBe(403)
    expect(await change({ 'x-machine': 'forged', ...cookie })).toBe(403)
    expect(await change({})).toBe(403)
    expect(await change({}, await build((own) => own, { overrides: [signedInAs(bob)] }))).toBe(403)
  })

  test('from another site, only a header that no browser sends by itself signs a request in', async () => {
    const secret = 'a-secret-for-tests-only-0123456789'
    const build = (authenticator: (own: Authenticator<User>) => Authenticator<unknown>) =>
      createTestApp({
        ...options(),
        plugins: [
          braceAuthPlugin({
            auth: () => {
              const auth = makeAuth(inject(Database), { cookies: true })
              // As brace-auth's `cookieSession({ header: false })`: a bearer token is nothing to it.
              const refuses = (c: Context) =>
                c.req.method !== 'GET' && c.req.header('sec-fetch-site') === 'cross-site'
              return { ...auth, session: { refuses } }
            },
            roles: () => ['member'],
            authenticator,
          }),
        ],
      })
    const change = async (app: App, headers: Record<string, string>) =>
      (await app.request('/api/notes', post({}, { 'sec-fetch-site': 'cross-site', ...headers }))).status
    const here = async (app: App, headers: Record<string, string>) =>
      (await app.request('/api/notes', post({}, headers))).status

    const jwt = await sign({ sub: 'ada' }, secret, 'HS256')
    const tokens = () => jwtAuthenticator<{ sub: string }>({ secret, alg: 'HS256', cookie: 'jwt' })
    const app = await build((own) => firstOf(tokens(), own))
    expect(await here(app, { cookie: `jwt=${jwt}` })).toBe(201)
    expect(await change(app, { cookie: `jwt=${jwt}` })).toBe(403)
    expect(await change(app, { authorization: `Bearer ${jwt}` })).toBe(201)
    expect(await change(app, { authorization: `Bearer ${jwt}`, cookie: 'jwt=x' })).toBe(201)
    // A header that is no token beside a cookie that is one: the cookie is what counts.
    expect(await change(app, { authorization: 'Basic eA==', cookie: `jwt=${jwt}` })).toBe(403)
    expect(await change(app, { authorization: 'Bearer', cookie: `jwt=${jwt}` })).toBe(403)

    // One that says nothing, as for Basic, which a browser remembers; and a promise is no answer.
    const basic: SelectiveAuthenticator<{ name: string }> = {
      has: (c) => c.req.header('authorization')?.startsWith('Basic ') === true,
      authenticate: () => ({ name: 'ada' }),
    }
    const wrong = { ...basic, crossSiteSafe: async () => false } as unknown as typeof basic
    for (const one of [basic, wrong]) {
      const silent = await build((own) => firstOf(one, own))
      expect(await here(silent, { authorization: 'Basic eA==' })).toBe(201)
      expect(await change(silent, { authorization: 'Basic eA==' })).toBe(403)
    }
    // An authenticator around another, which does not pass it on.
    const around = await build((own) => {
      const both = firstOf(tokens(), own)
      return { authenticate: (c) => both.authenticate(c) }
    })
    expect(await change(around, { authorization: `Bearer ${jwt}` })).toBe(403)
    // One that says it of brace-auth's own cookie is wrong, and changes nothing.
    const careless = await build((own) => ({ authenticate: own.authenticate, crossSiteSafe: () => true }))
    expect(await here(careless, { cookie: 'session=t-ada' })).toBe(201)
    expect(await change(careless, { cookie: 'session=t-ada' })).toBe(403)
  })

  test('from another site, an API key signs a request in and a cookie beside it does not', async () => {
    const user = { id: '2', email: 'bob@example.com', role: 'member' }
    const keyed = () => ({
      ...makeAuth(inject(Database), { cookies: true }),
      userForApiKey: async (key: unknown) => (key === 'k-bob' ? { user, key: {} } : undefined),
    })
    @Controller('notes')
    class Who {
      @Post()
      who(_input: Input, c: Context) {
        return { email: CurrentUser.get(c).email }
      }
    }
    const build = (more: object) =>
      createTestApp({
        ...options(),
        controllers: [Who],
        plugins: [braceAuthPlugin({ auth: keyed, roles: () => ['member'], ...more })],
      })
    const change = async (app: App, headers: Record<string, string>) => {
      const answer = await app.request('/api/notes', post({}, { 'sec-fetch-site': 'cross-site', ...headers }))
      return answer.status === 201 ? ((await answer.json()) as { email: string }).email : answer.status
    }
    const cookie = { cookie: 'session=t-ada' }
    const both = (own: Authenticator<User>) => firstOf(machines, own)
    for (const more of [{ apiKeys: true }, { apiKeys: true, authenticator: both }]) {
      const app = await build(more)
      expect(await change(app, { 'x-api-key': 'k-bob' })).toBe('bob@example.com')
      expect(await change(app, { 'x-api-key': 'k-bob', ...cookie })).toBe('bob@example.com')
      expect(await change(app, { 'x-api-key': 'wrong', ...cookie })).toBe(403)
      expect(await change(app, { 'x-api-key': '', ...cookie })).toBe(403)
      expect(await change(app, cookie)).toBe(403)
    }
    // Without the option the header is nothing, and the cookie is what counts.
    expect(await change(await build({}), { 'x-api-key': 'k-bob', ...cookie })).toBe(403)
    for (const header of ['', 'x token', undefined]) {
      expect(() => build({ apiKeys: { header } })).toThrow(/apiKeys: \{ header \}/)
    }
  })

  test("a provider's own callback comes from another site, and brace-auth decides about it", async () => {
    const routers = () => [
      new Hono()
        .post('/oauth/:provider/callback', (c) => c.json({ ok: true }))
        .post('/oauth/:provider/link', (c) => c.json({ ok: true })),
    ]
    const app = await createTestApp(options({ cookies: true }, { routers }))
    const change = async (path: string) =>
      (await app.request(path, post({}, { 'sec-fetch-site': 'cross-site' }))).status
    expect(await change('/api/auth/oauth/apple/callback')).toBe(200)
    expect(await change('/api/auth/oauth/apple/link')).toBe(403)
    expect(await change('/api/notes/callback')).toBe(403)
  })

  test("the callback that is let through is a route of the plugin's routers, wherever they are", async () => {
    const routers = () => [new Hono().post('/oauth/:provider/callback', (c) => c.json({ ok: true }))]
    @Controller('auth/hooks')
    class Hooks {
      @Post('callback')
      callback() {
        return { ok: true }
      }
    }
    @Controller('things')
    class Things {
      @Post(':id/callback')
      callback() {
        return { ok: true }
      }
    }
    // Another public router whose path ends the same.
    const other = {
      path: 'admin/auth',
      public: true as const,
      router: new Hono().post('/oauth/:provider/callback', (c) => c.json({ ok: true })),
    }
    for (const [path, at] of [
      ['auth', '/api/auth'],
      ['/', '/api'],
    ] as const) {
      for (const mount of [[], [other]]) {
        const app = await createTestApp({
          ...options({ cookies: true }, { path, routers }),
          controllers: [Hooks, Things],
          guards: [],
          requireGuards: false,
          mount,
        })
        const change = async (to: string) =>
          (await app.request(to, post({}, { 'sec-fetch-site': 'cross-site' }))).status
        expect(await change(`${at}/oauth/apple/callback`), path).toBe(200)
        expect(await change('/api/auth/hooks/callback'), path).toBe(403)
        expect(await change('/api/things/1/callback'), path).toBe(403)
        expect(await change('/api/admin/auth/oauth/apple/callback'), path).toBe(403)
        expect(await change(`${at}/no/route/callback`), path).toBe(403)
      }
    }
  })

  test('the callback is known on a Hono of another copy, and in an app that is a part of another', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'hino-hono-'))
    try {
      cpSync(fileURLToPath(new URL('../../node_modules/hono/dist', import.meta.url)), folder, {
        recursive: true,
      })
      writeFileSync(join(folder, 'package.json'), '{ "type": "module" }')
      const other = (await import(pathToFileURL(join(folder, 'index.js')).href)) as { Hono: typeof Hono }
      expect(other.Hono).not.toBe(Hono)
      const routers = () => [new Hono().post('/oauth/:provider/callback', (c) => c.json({ ok: true }))]
      const twin = {
        path: 'admin/auth',
        public: true as const,
        router: new Hono().post('/oauth/:provider/callback', (c) => c.json({ ok: true })),
      }
      const make = (hono: Hono, cookies: boolean) =>
        createTestApp({ ...options({ cookies }, { routers }), hono, mount: [twin] })
      const whole = await make(new Hono(), true)
      const copied = await make(new other.Hono(), true)
      const places = {
        'another copy': copied.hono,
        'a part of another': new Hono().route('/', whole.hono),
        'a part of another copy': new other.Hono().route('/', whole.hono),
      }
      for (const [name, hono] of Object.entries(places)) {
        const status = async (path: string, headers: Record<string, string> = {}) =>
          (await hono.request(path, post({}, { 'sec-fetch-site': 'cross-site', ...headers }))).status
        expect(await status('/api/auth/oauth/apple/callback'), name).toBe(200)
        expect(await status('/api/admin/auth/oauth/apple/callback'), name).toBe(403)
        expect(await status('/api/auth/no/route/callback'), name).toBe(403)
        expect(await status('/api/notes', { cookie: 'session=t-ada' }), name).toBe(403)
        expect(await status('/api/notes', as('t-ada')), name).toBe(201)
      }
      // Bearer sessions have nothing to check.
      const bearer = await make(new other.Hono(), false)
      expect((await bearer.request('/api/notes', { headers: as('t-ada') })).status).toBe(200)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('the path of the plugin is its own, also where a shorter one ends the same', async () => {
    const callback = () => new Hono().post('/oauth/:provider/callback', (c) => c.json({ ok: true }))
    const app = await createTestApp({
      ...options({ cookies: true }, { routers: () => [callback()] }),
      prefix: 'x/auth',
      mount: [{ path: '/', public: true, router: callback() }],
    })
    const status = async (path: string) =>
      (await app.request(path, post({}, { 'sec-fetch-site': 'cross-site' }))).status
    expect(await status('/x/auth/auth/oauth/apple/callback')).toBe(200)
    expect(await status('/x/auth/oauth/apple/callback')).toBe(403)
  })

  test('a body limit that is no number stops the boot, and a body without a length is counted', async () => {
    expect(() => options({}, { bodyLimit: Number(undefined) })).toThrow(
      /braceAuthPlugin\(\{ bodyLimit \}\).*not NaN/,
    )
    for (const problems of [false, true]) {
      const app = await createTestApp(options({}, { bodyLimit: 20, problems }))
      const body = new Blob([JSON.stringify({ token: 'x'.repeat(100) })]).stream()
      const answer = await app.request('/api/auth/login', { ...post(), body, duplex: 'half' } as RequestInit)
      expect(answer.status).toBe(413)
      expect(await answer.json()).toMatchObject(problems ? { code: 'too_large' } : { error: 'too_large' })
    }
  })

  test('an instance that answers with promises fits, as brace-auth 0.5 does', async () => {
    let ready = false
    const later = (db: Database) => {
      const now = makeAuth(db, { twoFactor: true })
      return {
        ...now,
        userOf: async (c: Context) => now.userOf(c),
        mustSetUpTwoFactor: async (id: string) => now.mustSetUpTwoFactor(id),
        accountByEmail: async (email: string) => now.accountByEmail(email),
        ready: Promise.resolve().then(() => {
          ready = true
        }),
      } satisfies BraceAuthInstance<User> & Record<string, unknown>
    }
    const LaterUser = userKey<ReturnType<typeof later>>()

    @Controller('later')
    class Later {
      @Get()
      who(_input: Input, c: Context) {
        // typed as the user, not as a promise of one
        return { for: LaterUser.get(c).email }
      }
    }

    const app = await createApp({
      controllers: [Later],
      providers: [Database],
      plugins: [braceAuthPlugin({ auth: () => later(inject(Database)), roles: (user) => [user.role] })],
      guards: [SignedIn, TwoFactorReady, RolesGuard],
      logger: false,
    })
    // the plugin waited for the database at boot
    expect(ready).toBe(true)
    expect((await app.request('/later')).status).toBe(401)
    expect(await (await app.request('/later', { headers: as('t-ada') })).json()).toEqual({
      for: 'ada@example.com',
    })
    expect(await (await app.request('/later', { headers: as('t-bob') })).json()).toMatchObject({
      code: 'two_factor_setup',
    })
    await app.close()

    // a database that is not ready stops the application at boot
    const broken = (db: Database) => ({
      ...makeAuth(db),
      ready: Promise.reject(new Error('the database lacks users.banned_at')),
    })
    await expect(
      createApp({
        providers: [Database],
        plugins: [braceAuthPlugin({ auth: () => broken(inject(Database)) })],
        logger: false,
      }),
    ).rejects.toThrow(/banned_at/)
  })

  test('signedInAs() takes the place of the session in a test', async () => {
    const app = await createTestApp({
      ...options(),
      overrides: [signedInAs<User>({ id: '9', email: 'eve@example.com', role: 'admin' })],
    })
    expect(await (await app.request('/api/notes')).json()).toEqual({ for: 'eve@example.com' })
    expect((await app.request('/api/notes/audit')).status).toBe(200)
    await app.close()
  })
})
