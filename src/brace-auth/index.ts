import { type Context, Hono, type MiddlewareHandler, type Next } from 'hono'
import { TrieRouter } from 'hono/router/trie-router'
import type { Mount, Plugin } from '../app.js'
import {
  AUTHENTICATOR,
  Auth,
  type Authenticator,
  type AuthOptions,
  auth as authPlugin,
  type CallerKey,
  callerKey,
} from '../auth/index.js'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import { createToken, type Token } from '../di/tokens.js'
import { bodyLimited, checkBodyLimit } from '../http/body-limit.js'
import { ForbiddenException, HttpException } from '../http/exceptions.js'
import { type CanActivate, type ExecutionContext, READS_NO_ROLES } from '../http/guards.js'
import type { Middleware } from '../http/middleware.js'
import { joinPath } from '../http/router.js'

/**
 * What the plugin uses of brace-auth. The result of `createAuth()` of `brace-auth/hono` fits
 * (0.3.0 or later), and so does a stand-in in a test. Hino does not import brace-auth. Since
 * 0.5.0 brace-auth answers with promises, as its database may be Postgres or MySQL; before, it
 * answered at once. Both fit.
 */
export interface BraceAuthInstance<U = unknown> {
  /** The router with the login, setup, invite and two-factor routes. */
  routes: Hono<any, any, any>
  /** The signed-in user of a request, wherever the session keeps its token. */
  userOf(c: Context): U | undefined | Promise<U | undefined>
  /** Two-factor login is required and this user has not set it up. */
  mustSetUpTwoFactor(userId: string): boolean | Promise<boolean>
  /**
   * Of brace-auth 0.5.0 or later: settled when the database has what brace-auth needs, refused
   * otherwise. The plugin waits for it at boot, so the application does not start on a database
   * that is not ready.
   */
  ready?: Promise<unknown>
  /**
   * Of brace-auth 0.4.0 or later: the user an API key belongs to, and the key's record.
   * Nothing for a key that is unknown or has expired, or whose user is banned.
   */
  userForApiKey?(key: unknown): MaybePromise<{ user: U; key: unknown } | undefined>
  /** How the session travels. With cookies it has `refuses`, the check against other sites. */
  session: { refuses?(c: Context): boolean }
}

type MaybePromise<T> = T | Promise<T>

/** The record of an API key of a brace-auth instance: its `id`, `name`, `data` and dates. */
export type ApiKeyOf<A extends BraceAuthInstance> = NonNullable<
  Awaited<ReturnType<NonNullable<A['userForApiKey']>>>
>['key']

/** The user of a brace-auth instance: `{ id, email }` and the columns the application named. */
export type UserOf<A extends BraceAuthInstance> = NonNullable<Awaited<ReturnType<A['userOf']>>>

/**
 * The application's brace-auth instance, made at boot by the `auth` function of
 * `braceAuthPlugin()`. For the instance with its own type, see {@link braceAuthToken}.
 */
export const BraceAuth = createToken<BraceAuthInstance>('BraceAuth')

/**
 * The token of the instance, with the instance's type, for a service that uses it:
 * `export const Accounts = braceAuthToken<ReturnType<typeof makeAuth>>()`, then
 * `inject(Accounts).accountByEmail(...)`.
 */
export function braceAuthToken<A extends BraceAuthInstance>(): Token<A> {
  return BraceAuth as unknown as Token<A>
}

/**
 * The typed key that a handler reads the user with:
 * `export const CurrentUser = userKey<ReturnType<typeof makeAuth>>()`, then
 * `CurrentUser.get(c)` on a guarded route. It is `callerKey()` of `hinojs/auth` with the user's
 * type, so on a `@Public()` route it is `inject(Auth).find(c, CurrentUser)`.
 */
export function userKey<A extends BraceAuthInstance>(): CallerKey<UserOf<A>> {
  return callerKey<UserOf<A>>()
}

/** Where the plugin keeps the record of the API key that a request came with. */
const API_KEY = 'hino.brace-auth.api-key'

/**
 * The record of the API key that signed this request in, for a rule on what a key may do:
 * `apiKeyOf<AuthInstance>(c)?.data`. Nothing for a request with a session, and before a guard
 * has asked who the caller is. Needs `apiKeys` of `braceAuthPlugin()`.
 */
export function apiKeyOf<A extends BraceAuthInstance>(c: Context): ApiKeyOf<A> | undefined {
  return c.get(API_KEY) as ApiKeyOf<A> | undefined
}

export interface BraceAuthOptions<A extends BraceAuthInstance, T = UserOf<A>> {
  /**
   * Returns the brace-auth instance. Runs once at boot in an injection context, so the
   * database comes from a provider: `auth: () => makeAuth(inject(Database).sql)`.
   */
  auth: () => A | Promise<A>
  /** Where the routes go, under the app's `prefix`. Default `auth`. */
  path?: string
  /**
   * More routers for the same path, made from the instance: the `routes` of `createOAuth()`
   * and of `createPasskeys()`. Runs at boot in an injection context.
   */
  routers?: (auth: A) => ReadonlyArray<Hono<any, any, any>>
  /**
   * More kinds of credentials beside the sessions: gets the plugin's own authenticator and returns
   * the one to use, `(own) => firstOf(jwtAuthenticator<Claims>({ … }), own)`. The caller is then a
   * user or theirs. Runs once at boot in an injection context.
   */
  authenticator?: (own: Authenticator<UserOf<A>>) => Authenticator<T>
  /** Which roles a user has, for `RolesGuard` and `@Roles()`: `(user) => [user.role]`. */
  roles?: (user: T) => readonly string[]
  /**
   * What a user may do, for `@Permission()`: as in `auth()` of `hinojs/auth`. With
   * `apiKeys`, `apiKeyOf(c)` is the key the request came with, for one that may do less.
   */
  permissions?: NonNullable<AuthOptions<T>['permissions']>
  /**
   * Take brace-auth's API keys (0.4.0 or later) beside its sessions, from the header
   * `x-api-key` or the one named here. A request with the header is its key's and nothing else:
   * a key that is not valid is not signed in, whatever session comes with it. brace-auth's own
   * routes never take a key. Default `false`.
   */
  apiKeys?: boolean | { header: string }
  /**
   * With cookie sessions, a request that changes something and that another site started is
   * answered `403` with the code `cross_site`, for every route of the application. `false`
   * leaves the check to brace-auth's own routes and to you. Default `true`.
   */
  crossSite?: boolean
  /**
   * Answer what brace-auth refuses as the application answers its own errors: a problem
   * document with the `code`, through `renderProblem`. Default `false`: brace-auth's own
   * `{ "error": "…" }`.
   */
  problems?: boolean
  /** The largest body, in bytes, that the routes read. Default 100 kB; `false` for none. */
  bodyLimit?: number | false
}

const CROSS_SITE = { detail: 'This request was started by another site', code: 'cross_site' }

/** What a refusal of brace-auth says, for the `detail` of the problem document. */
const details = new Map(
  Object.entries({
    already_enabled: 'Two-factor login is already on',
    banned: 'This account is shut out',
    cross_site: CROSS_SITE.detail,
    email_taken: 'There is an account with this email already',
    invalid: 'The email or the password is not valid',
    invalid_code: 'The code is not right',
    impersonating: 'Only the user themself may do this',
    invalid_credentials: 'The email or the password is not right',
    last_sign_in: 'This is the only way left to sign in to the account',
    login_expired: 'The login took too long: start again',
    no_account: 'There is no account for this sign-in',
    no_setup: 'Two-factor login has not been set up',
    not_enabled: 'Two-factor login is not on',
    not_found: 'Not found, or the link is used or expired',
    oauth_failed: 'Signing in with the provider did not work',
    oauth_unavailable: 'The provider cannot be reached: try again later',
    password_login_off: 'Logging in with a password is turned off',
    passkey_failed: 'The passkey was not accepted',
    refused: 'This account may not be made',
    setup_done: 'The first account exists already',
    setup_required: 'The first account has to be made first',
    sign_in_again: 'Sign in again first',
    too_large: 'The request body is too large',
    too_many_attempts: 'Too many attempts: wait and try again',
    unauthorized: 'Sign in first',
  }),
)

/** A refusal of brace-auth's router, thrown as an error of the application. */
const asProblems: MiddlewareHandler = async (c, next) => {
  await next()
  if (c.res.status < 400 || !c.res.headers.get('content-type')?.includes('application/json')) return
  const body = (await c.res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null
  if (typeof body?.error !== 'string') return
  const { error: code, ...rest } = body as { error: string }
  const retry = c.res.headers.get('retry-after')
  throw new HttpException(
    { detail: details.get(code) ?? code.replaceAll('_', ' '), ...rest, code },
    c.res.status,
    retry ? { headers: { 'retry-after': retry } } : {},
  )
}

const NO_API_KEYS =
  'hinojs/brace-auth: `apiKeys` is on, but the brace-auth instance has no `userForApiKey`. ' +
  'It needs brace-auth 0.4.0 or later.'

/**
 * The user that brace-auth found for the request: `null` when it found nobody, so that a caller is
 * another authenticator's, and `undefined` when it was not asked, as with `signedInAs()`.
 */
const OWN = 'hino.brace-auth.user'
/** Set when that user was found by an API key, which no browser sends by itself, and not by a session. */
const BY_KEY = 'hino.brace-auth.by-key'

/**
 * The routes of the plugin's own router that end in `/callback`: `found` when the router is made, and
 * `known`, with their full paths, once it is mounted.
 */
interface Callbacks {
  found: ReadonlyArray<{ method: string; path: string }>
  known: TrieRouter<true>
}
const CALLBACKS = createToken<Callbacks>('hinojs/brace-auth callbacks')

/** Whether brace-auth found the caller by a session. Also when it was not asked: then nobody knows. */
const bySession = (c: Context): boolean => c.get(OWN) !== null && c.get(BY_KEY) !== true

/** Refuses a request that another site started, when the session is one a browser sends by itself. */
@Injectable()
class OwnPagesOnly implements Middleware {
  readonly #instance = inject(BraceAuth)
  readonly #auth = inject(Auth)
  readonly #authenticator = inject(AUTHENTICATOR)
  readonly #callbacks = inject(CALLBACKS)

  async use(c: Context, next: Next) {
    // A provider's answer comes from the provider's site, as Apple's does, and `createOAuth()` checks
    // it by the state that it gave out. It leaves out the same paths of its own check. Asked of a
    // router of our own: the app's may be of another copy of Hono, or a part of another app.
    if (this.#callbacks.known.match(c.req.method, c.req.path)[0].length > 0) return next()
    // The check is about credentials that a browser sends by itself, whoever reads them. Only a
    // request whose authenticator says that its own came in another way, and are right, goes on.
    if (this.#instance.session.refuses?.(c)) {
      const safe = this.#authenticator.crossSiteSafe?.(c) === true
      if (!safe || (await this.#auth.caller(c)) === null || bySession(c)) {
        throw new ForbiddenException(CROSS_SITE)
      }
    }
    return next()
  }
}

/**
 * A guard for an application that requires two-factor login: a signed-in user who has not
 * set it up yet is answered `403` with the code `two_factor_setup`. Nobody signed in passes,
 * since that is `SignedIn`'s to refuse, and so does the caller of another authenticator, who has no
 * account here. brace-auth's own routes stay open, so the user can set it up.
 */
@Injectable()
export class TwoFactorReady implements CanActivate {
  readonly #auth = inject(Auth)
  readonly #instance = inject(BraceAuth)

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const caller = await this.#auth.caller(context.c)
    // brace-auth's user, also when the application made another caller of it. A caller of another
    // authenticator has no two-factor login here: brace-auth knows nobody of that id.
    const own = context.c.get(OWN) as unknown
    const user = (caller === null || own === undefined ? caller : own) as { id?: unknown } | null
    if (user && typeof user.id === 'string' && (await this.#instance.mustSetUpTwoFactor(user.id))) {
      throw new ForbiddenException({ detail: 'Set up two-factor login first', code: 'two_factor_setup' })
    }
    return true
  }
}

READS_NO_ROLES.add(TwoFactorReady)

/**
 * brace-auth in a Hino application. The plugin makes the instance from the application's
 * providers, mounts its routes under the app's prefix, where `app.mounts()` lists them, and
 * is the authenticator of `hinojs/auth`, so `SignedIn`, `RolesGuard`, `@Public()`, `@Roles()`
 * and `signedInAs()` work with brace-auth's sessions.
 *
 * `createApp({ plugins: [braceAuthPlugin({ auth: () => makeAuth(inject(Database).sql) })],
 * guards: [SignedIn] })`
 */
export function braceAuthPlugin<A extends BraceAuthInstance, T = UserOf<A>>(
  options: BraceAuthOptions<A, T>,
): Plugin {
  const { path = 'auth', crossSite = true, problems = false, bodyLimit: maxBody = 100 * 1024 } = options

  const { apiKeys = false } = options
  const keyHeader = apiKeys === false ? undefined : apiKeys === true ? 'x-api-key' : apiKeys.header
  // An empty name reads every header at once, and none is not what `{ header }` says.
  if (typeof apiKeys === 'object' && !/^[\w!#$%&'*+.^`|~-]+$/.test(keyHeader ?? '')) {
    throw new Error(
      `hinojs/brace-auth: \`apiKeys: { header }\` is the name of a header, not ${JSON.stringify(keyHeader)}.`,
    )
  }
  checkBodyLimit(maxBody, 'braceAuthPlugin({ bodyLimit })')

  const base = authPlugin<T>({
    authenticator: () => {
      const instance = inject(BraceAuth)
      if (keyHeader !== undefined && !instance.userForApiKey) throw new Error(NO_API_KEYS)
      const accounts: Authenticator<UserOf<A>> = {
        authenticate: async (c) => {
          const key = keyHeader === undefined ? undefined : c.req.header(keyHeader)
          if (key === undefined) {
            const user = ((await instance.userOf(c)) as UserOf<A> | undefined) ?? null
            c.set(OWN, user)
            return user
          }
          const found = await instance.userForApiKey?.(key)
          if (!found) return null
          c.set(API_KEY, found.key)
          c.set(OWN, found.user)
          c.set(BY_KEY, true)
          return found.user as UserOf<A>
        },
        // With the header there the session is not asked, so a cookie beside the key is nothing.
        crossSiteSafe: (c) => keyHeader !== undefined && c.req.header(keyHeader) !== undefined,
      }
      if (!options.authenticator) return accounts as unknown as Authenticator<T>
      const chosen = options.authenticator(accounts)
      return {
        ...(chosen.challenge === undefined ? {} : { challenge: chosen.challenge }),
        crossSiteSafe: (c) => chosen.crossSiteSafe?.(c) === true,
        once: (c) => chosen.once?.(c) === true,
        authenticate: (c) => {
          // Until brace-auth finds somebody, whoever comes is not its user.
          c.set(OWN, null)
          return chosen.authenticate(c)
        },
      }
    },
    ...(options.roles ? { roles: options.roles } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
  })

  /** The instance, once its database is known to be ready. */
  const instanceAtBoot = async (): Promise<A> => {
    const instance = await options.auth()
    await instance.ready
    return instance
  }

  // None, and a list of its own: by it the plugin finds its router in `app.mounts()`.
  const guards: NonNullable<Mount['guards']> = []
  const mount: Mount = {
    path,
    // brace-auth's routes decide access themselves: the login has to be open
    public: true,
    guards,
    router: () => {
      const instance = inject(BraceAuth) as A
      const router = new Hono()
      if (problems) router.use(asProblems)
      if (maxBody !== false) {
        router.use(bodyLimited(maxBody, (c) => c.json({ error: 'too_large' }, 413)))
      }
      router.route('/', instance.routes)
      for (const more of options.routers?.(instance) ?? []) router.route('/', more)
      inject(CALLBACKS).found = router.routes.filter((route) => route.path.endsWith('/callback'))
      return router
    },
  }

  return {
    name: 'brace-auth',
    providers: [
      { provide: BraceAuth, useFactory: instanceAtBoot },
      { provide: CALLBACKS, useFactory: () => ({ found: [], known: new TrieRouter() }) },
      ...(base.providers ?? []),
    ],
    ...(crossSite ? { middleware: [OwnPagesOnly] } : {}),
    mount: [mount],
    setup(app) {
      const { found, known } = app.get(CALLBACKS)
      const own = app.mounts().find((one) => one.guards === guards)
      if (own) for (const { method, path } of found) known.add(method, joinPath(own.path, path), true)
      return base.setup?.(app)
    },
  }
}
