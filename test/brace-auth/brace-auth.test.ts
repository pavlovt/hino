import type { Context } from 'hono'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { describe, expect, test } from 'vitest'
import { RolesGuard, SignedIn, signedInAs } from '../../src/auth/index.js'
import {
  apiKeyOf,
  type BraceAuthInstance,
  braceAuthPlugin,
  braceAuthToken,
  TwoFactorReady,
  userKey,
} from '../../src/brace-auth/index.js'
import { Controller, createApp, Get, Injectable, type Input, inject, Post, Roles } from '../../src/index.js'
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
