import { isAPIError } from 'better-auth/api'
import type { Context, MiddlewareHandler, Next } from 'hono'
import type { Plugin } from '../app.js'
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
import type { Middleware } from '../http/middleware.js'
import { livesOn } from '../http/socket.js'

/**
 * What the plugin uses of a better-auth instance. The result of `betterAuth()` fits, with
 * any options and plugins, and so does a stand-in in a test.
 */
export interface BetterAuthInstance {
  /** Answers a request to one of better-auth's own routes. */
  handler: (request: Request) => Promise<Response>
  // `any`, because better-auth's own signature has an overload for each set of options.
  api: { getSession: (context: any) => Promise<any> }
  $context: Promise<{ options: object }>
  /** Types only: `$Infer.Session` is `{ user, session }` with the fields of the instance's plugins. */
  $Infer: { Session: unknown }
}

/** `{ user, session }` of a better-auth instance, with the fields that its plugins add. */
export type SessionOf<A extends BetterAuthInstance> = NonNullable<A['$Infer']['Session']>

/**
 * The application's better-auth instance, made at boot by the `auth` function of
 * `betterAuthPlugin()`. For the instance with its own type, see {@link betterAuthToken}.
 */
export const BetterAuth = createToken<BetterAuthInstance>('BetterAuth')

/**
 * The token of the instance, with the instance's type, for a service that calls
 * `auth.api.*`: `export const BetterAuth = betterAuthToken<ReturnType<typeof makeAuth>>()`,
 * then `inject(BetterAuth).api.banUser(...)`.
 */
export function betterAuthToken<A extends BetterAuthInstance>(): Token<A> {
  return BetterAuth as Token<A>
}

/**
 * The typed key that a handler reads the session with:
 * `export const Session = sessionKey<ReturnType<typeof makeAuth>>()`, then
 * `Session.get(c).user` on a guarded route. It is `callerKey()` of `hinojs/auth` with the
 * session's type, so on a `@Public()` route it is `inject(Auth).find(c, Session)`.
 */
export function sessionKey<A extends BetterAuthInstance>(): CallerKey<SessionOf<A>> {
  return callerKey<SessionOf<A>>()
}

export interface BetterAuthOptions<A extends BetterAuthInstance, T = SessionOf<A>> {
  /**
   * Returns the better-auth instance. Runs once at boot in an injection context, so the
   * database and the secret come from providers: `auth: () => makeAuth(inject(Database).db)`.
   */
  auth: () => A | Promise<A>
  /**
   * More kinds of credentials beside the sessions: gets the plugin's own authenticator and returns
   * the one to use, `(own) => firstOf(jwtAuthenticator<Claims>({ … }), own)`. The caller is then a
   * session or theirs. Runs once at boot in an injection context.
   */
  authenticator?: (own: Authenticator<SessionOf<A>>) => Authenticator<T>
  /**
   * Which roles a session has, for `RolesGuard` and `@Roles()`. The default reads
   * `user.role`, which better-auth's `admin()` plugin keeps as `admin,support`. `false` is
   * for an application that checks `@Roles()` with a guard of its own.
   */
  roles?: ((session: T) => readonly string[]) | false
  /** What a session may do, for `@Permission()`: as in `auth()` of `hinojs/auth`. */
  permissions?: NonNullable<AuthOptions<T>['permissions']>
  /**
   * A request that changes something, that another site started and that has a cookie is answered
   * `403` with the code `cross_site`, for every route of the application; better-auth's own routes
   * check it themselves. The origins that may are better-auth's `trustedOrigins`. `false` leaves
   * the check to you. Default `true`.
   */
  crossSite?: boolean
  /**
   * The largest body, in bytes, that better-auth's routes read. better-auth has no limit of
   * its own. Default 1 MB; `false` for none.
   */
  bodyLimit?: number | false
}

/** Where the cookies of a renewed session wait for the response, on the request's context. */
const RENEWED = 'hino.better-auth.cookies'

const nameOf = (cookie: string): string => cookie.slice(0, cookie.indexOf('=')).trim()

/**
 * Adds the cookies of a renewed session to a response that says nothing of them yet. One that the
 * handler set or cleared itself, as signing out does, stays as the handler had it.
 */
const sendRenewed: MiddlewareHandler = async (c, next) => {
  await next()
  const cookies = c.get(RENEWED) as string[] | undefined
  // An upgrade has a status that no `Response` can be made with, and no cookies.
  if (!cookies || c.res.status < 200) return
  const sent = new Set(c.res.headers.getSetCookie().map(nameOf))
  const missing = cookies.filter((cookie) => !sent.has(nameOf(cookie)))
  if (missing.length === 0) return
  // A copy: the headers of a response that came from `fetch` cannot be changed.
  const response = new Response(c.res.body, c.res)
  for (const cookie of missing) response.headers.append('set-cookie', cookie)
  // Hono merges the headers of the response it has into a new one. It is to have these only.
  c.res = undefined
  c.res = response
}

/** Set for a request that another site may have started: its cookies do not say who sent it. */
const FOREIGN = 'hino.better-auth.foreign'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** What the check reads of better-auth's context: a stand-in in a test need not have it all. */
interface Trust {
  options: { basePath?: string; trustedOrigins?: unknown }
  trustedOrigins?: readonly string[]
  isTrustedOrigin?(this: { trustedOrigins: readonly string[] }, origin: string): boolean
}

/** Whether a browser may have added credentials by itself: cookies, or `Authorization` that is not a bearer's. */
const mayBeAddedByBrowser = (c: Context): boolean =>
  c.req.header('cookie') !== undefined || /^(?!bearer\s)/i.test(c.req.header('authorization') ?? 'bearer ')

/** Whether a page of another origin started the request, by what the browser says; not a browser, no. */
function isForeign(c: Context): boolean {
  const site = c.req.header('sec-fetch-site')
  if (site) return site !== 'same-origin' && site !== 'none'
  const origin = c.req.header('origin')
  if (!origin) return false
  return !isOwnOrigin(origin, c)
}

/**
 * Whether a page of `origin` is one of this host's. A page of `http:` may be anyone's who is in between,
 * so it is none of an app that is reached by `https:`. The other way around it counts: behind a proxy
 * that ends TLS the app sees `http:`. The scheme of the origin says which port is left out of the address.
 */
function isOwnOrigin(origin: string, c: Context): boolean {
  try {
    const { protocol, host } = new URL(origin)
    // Another scheme is an application or an extension.
    if (protocol !== 'https:' && (protocol !== 'http:' || isReachedByTls(c))) return false
    return new URL(`${protocol}//${c.req.header('host') ?? new URL(c.req.url).host}`).host === host
  } catch {
    return false
  }
}

/**
 * By the app's own address, or by what a proxy in front says. The first value is that of the outermost
 * proxy. Whoever sent the header, it can only refuse, and a page cannot add it to a request by itself.
 */
function isReachedByTls(c: Context): boolean {
  const first = (header: string) => c.req.header(header)?.split(',')[0]?.trim() ?? ''
  return (
    new URL(c.req.url).protocol === 'https:' ||
    /^https$/i.test(first('x-forwarded-proto')) ||
    /(^|;)\s*proto="?https"?\s*(;|$)/i.test(first('forwarded'))
  )
}

/** One of better-auth's endpoints, as `auth.api` has them. A stand-in in a test may have none. */
interface Endpoint {
  path?: unknown
  options?: { method?: string | string[] }
}

/**
 * Whether a request is for one of better-auth's endpoints when these are at the root, by the method and
 * the path: `/callback/:id`, and `**` for all the rest of a path.
 */
function endpointsOf(api: object): (method: string, path: string) => boolean {
  const known = (Object.values(api) as (Endpoint | undefined)[]).flatMap((endpoint) => {
    if (typeof endpoint?.path !== 'string') return []
    const parts = endpoint.path.split('/').map((part) => {
      if (part.startsWith('**')) return '.*'
      return part === '*' || part.startsWith(':') ? '[^/]+' : part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
    })
    return { methods: [endpoint.options?.method ?? []].flat(), path: new RegExp(`^${parts.join('/')}$`) }
  })
  return (method, path) => known.some((one) => one.methods.includes(method) && one.path.test(path))
}

/** Refuses a request that another site started, when it counts by what a browser sends by itself. */
@Injectable()
class OwnPagesOnly implements Middleware {
  readonly #instance = inject(BetterAuth)
  readonly #auth = inject(Auth)
  readonly #authenticator = inject(AUTHENTICATOR)
  #isEndpoint: ReturnType<typeof endpointsOf> | undefined

  async use(c: Context, next: Next) {
    if (SAFE_METHODS.has(c.req.method) || !mayBeAddedByBrowser(c) || !isForeign(c)) return next()
    const trust = (await this.#instance.$context) as Trust
    if (await isTrusted(trust, c)) return next()
    // From here on better-auth is asked without the cookies, so whoever it finds came in a header.
    c.set(FOREIGN, true)
    // Its own routes check the origin, and some have to answer another site: Apple posts to the callback.
    if (this.#isTheirs(trust, c)) return next()
    const safe = this.#authenticator.crossSiteSafe?.(c) === true
    if (!safe || (await this.#auth.caller(c)) === null) {
      throw new ForbiddenException({
        detail: 'This request was started by another site',
        code: 'cross_site',
      })
    }
    return next()
  }

  /** At the root every path is below the base path, the application's too: there the endpoints say it. */
  #isTheirs(trust: Trust, c: Context): boolean {
    const base = baseOf(trust)
    if (base !== '') return c.req.path.startsWith(`${base}/`)
    this.#isEndpoint ??= endpointsOf(this.#instance.api)
    return this.#isEndpoint(c.req.method, c.req.path)
  }
}

/** The instance's own base path. The type knows only what was passed, the value is always there. */
const baseOf = ({ options: { basePath = '/api/auth' } }: Trust): string => basePath.replace(/\/+$/, '')

/** As better-auth decides it for its own routes: its base URL and its `trustedOrigins`, a list or a function. */
async function isTrusted(trust: Trust, c: Context): Promise<boolean> {
  const origin = c.req.header('origin')
  if (!origin || !trust.isTrustedOrigin) return false
  const { trustedOrigins: asked } = trust.options
  const more = typeof asked === 'function' ? ((await asked(c.req.raw)) as (string | null | undefined)[]) : []
  const trustedOrigins = [
    ...(trust.trustedOrigins ?? []),
    ...(more ?? []).filter((one) => typeof one === 'string'),
  ]
  return trust.isTrustedOrigin.call({ trustedOrigins }, origin)
}

/** Reads the session where it is kept. An instance without a database keeps it in the cookie alone. */
async function asItIsNow(instance: BetterAuthInstance): Promise<object> {
  const options = (await instance.$context).options as { database?: unknown; secondaryStorage?: unknown }
  const kept = Boolean(options.database || options.secondaryStorage)
  return { disableRefresh: true, ...(kept ? { disableCookieCache: true } : {}) }
}

/** The headers without the cookies. */
function withoutCookies(headers: Headers): Headers {
  const rest = new Headers(headers)
  rest.delete('cookie')
  return rest
}

/** Answers what another plugin refuses here, such as a rate limit, as better-auth does its own errors. */
const inItsShape =
  (step: MiddlewareHandler): MiddlewareHandler =>
  async (c, next) => {
    try {
      return await step(c, next)
    } catch (error) {
      if (!(error instanceof HttpException)) throw error
      const { title, detail } = error.getResponse()
      const code = title.toUpperCase().replaceAll(' ', '_')
      return c.json({ message: detail ?? title, code }, error.status as 429, error.headers)
    }
  }

/** `user.role` as better-auth's admin plugin stores it: one role, or several with commas. */
function rolesOfUser(session: unknown): readonly string[] {
  const role = (session as { user?: { role?: unknown } }).user?.role
  if (Array.isArray(role)) return role.filter((entry) => typeof entry === 'string')
  if (typeof role !== 'string') return []
  return role
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/**
 * better-auth in a Hino application. The plugin makes the instance from the application's
 * providers, serves better-auth's own routes under its base path, is the authenticator of
 * `hinojs/auth`, so `SignedIn`, `RolesGuard`, `@Public()` and `@Roles()` work, and answers an
 * `APIError` of an `auth.api.*` call with its status.
 *
 * `createApp({ plugins: [betterAuthPlugin({ auth: () => makeAuth(inject(Database).db) })],
 * guards: [SignedIn, RolesGuard] })`
 */
export function betterAuthPlugin<A extends BetterAuthInstance, T = SessionOf<A>>(
  options: BetterAuthOptions<A, T>,
): Plugin {
  const { roles = rolesOfUser, crossSite = true, bodyLimit: maxBody = 1024 * 1024 } = options
  checkBodyLimit(maxBody, 'betterAuthPlugin({ bodyLimit })')

  // The authenticator and the roles rule of hinojs/auth, so `auth()` is not listed beside this.
  const base = authPlugin<T>({
    authenticator: () => {
      const instance = inject(BetterAuth)
      const sessions: Authenticator<SessionOf<A>> = {
        async authenticate(c) {
          // The cookie, or a token in `Authorization` with better-auth's bearer plugin: it
          // reads both from the headers.
          const sent = c.req.raw.headers
          // An answer that has begun takes no cookies: there the session is read and not renewed, and
          // the copy in the cookie of the first request is not asked.
          const begun = livesOn(c)
          const { headers, response } = (await instance.api.getSession({
            headers: c.get(FOREIGN) === true ? withoutCookies(sent) : sent,
            ...(begun ? { query: await asItIsNow(instance) } : {}),
            returnHeaders: true,
          })) as { headers: Headers; response: SessionOf<A> | null }
          // better-auth extends a session that is in use and renews its cookie cache, and
          // then it has cookies to send. Without this the browser keeps the old ones.
          const cookies = begun ? [] : headers.getSetCookie()
          for (const cookie of cookies) c.header('set-cookie', cookie, { append: true })
          // A response that the handler makes itself, and the answer to an error, do not
          // take the headers of `c`. The plugin's middleware adds the cookies to those.
          if (cookies.length > 0) c.set(RENEWED, cookies)
          return response
        },
        // Only where the cookies are left out, so that a session is one that a header named.
        crossSiteSafe: (c) => c.get(FOREIGN) === true,
      }
      const chosen = options.authenticator?.(sessions) ?? (sessions as unknown as Authenticator<T>)
      const safe = (c: Context) => chosen.crossSiteSafe?.(c) === true
      return {
        ...(chosen.challenge === undefined ? {} : { challenge: chosen.challenge }),
        crossSiteSafe: safe,
        once: (c) => chosen.once?.(c) === true,
        // Also where the request itself is let through: a controller may be under better-auth's path.
        authenticate: (c) => (c.get(FOREIGN) === true && !safe(c) ? null : chosen.authenticate(c)),
      }
    },
    ...(roles === false ? {} : { roles }),
    ...(options.permissions ? { permissions: options.permissions } : {}),
  })

  return {
    name: 'better-auth',
    providers: [{ provide: BetterAuth, useFactory: options.auth }, ...(base.providers ?? [])],
    middleware: [sendRenewed, ...(crossSite ? [OwnPagesOnly] : [])],
    async setup(app) {
      await base.setup?.(app)
      const instance = app.get(BetterAuth)
      const place = baseOf((await instance.$context) as Trust)
      const path = `${place}/*`
      // Outside the application's prefix, guards and route table: better-auth's client and
      // its callback URLs are built from this path, and its routes decide access themselves.
      const handlers: MiddlewareHandler[] = app._stepsAt(place).map(inItsShape)
      if (maxBody !== false) {
        // In the shape of better-auth's own errors, which its client reads.
        const answer = { message: 'The request body is too large', code: 'PAYLOAD_TOO_LARGE' }
        handlers.push(bodyLimited(maxBody, (c) => c.json(answer, 413)))
      }
      // Plugins of Better Auth have endpoints of the other methods too, as SCIM does.
      app.hono.on(
        ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        path,
        ...(handlers as [MiddlewareHandler]),
        (c: Context) => instance.handler(c.req.raw),
      )
      app.logger.info('better-auth routes', { path })
    },
    // A service calls `auth.api.banUser()` and writes no `try`: what better-auth refuses is
    // answered with its status and message, and its code as a field of the problem.
    mapError(error) {
      // What better-auth could not do is not the client's to read: a 5xx is left to the
      // application, which logs it and answers a 500 without the message.
      if (!isAPIError(error) || error.statusCode < 400 || error.statusCode >= 500) return undefined
      const code = (error.body as { code?: string } | undefined)?.code
      return new HttpException({ detail: error.message, ...(code ? { code } : {}) }, error.statusCode)
    },
  }
}
