import { isAPIError } from 'better-auth/api'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Plugin } from '../app.js'
import {
  type Authenticator,
  type AuthOptions,
  auth as authPlugin,
  type CallerKey,
  callerKey,
} from '../auth/index.js'
import { inject } from '../di/inject.js'
import { createToken, type Token } from '../di/tokens.js'
import { HttpException } from '../http/exceptions.js'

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
   * The largest body, in bytes, that better-auth's routes read. better-auth has no limit of
   * its own. Default 1 MB; `false` for none.
   */
  bodyLimit?: number | false
}

/** Where the cookies of a renewed session wait for the response, on the request's context. */
const RENEWED = 'hino.better-auth.cookies'

/** Adds the cookies of a renewed session to a response that does not have them yet. */
const sendRenewed: MiddlewareHandler = async (c, next) => {
  await next()
  const cookies = c.get(RENEWED) as string[] | undefined
  if (!cookies) return
  const sent = new Set(c.res.headers.getSetCookie())
  const missing = cookies.filter((cookie) => !sent.has(cookie))
  if (missing.length === 0) return
  // A copy: the headers of a response that came from `fetch` cannot be changed.
  const response = new Response(c.res.body, c.res)
  for (const cookie of missing) response.headers.append('set-cookie', cookie)
  // Hono merges the headers of the response it has into a new one. It is to have these only.
  c.res = undefined
  c.res = response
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
  const { roles = rolesOfUser, bodyLimit: maxBody = 1024 * 1024 } = options

  // The authenticator and the roles rule of hinojs/auth, so `auth()` is not listed beside this.
  const base = authPlugin<T>({
    authenticator: () => {
      const instance = inject(BetterAuth)
      const sessions: Authenticator<SessionOf<A>> = {
        async authenticate(c) {
          // The cookie, or a token in `Authorization` with better-auth's bearer plugin: it
          // reads both from the headers.
          const { headers, response } = (await instance.api.getSession({
            headers: c.req.raw.headers,
            returnHeaders: true,
          })) as { headers: Headers; response: SessionOf<A> | null }
          // better-auth extends a session that is in use and renews its cookie cache, and
          // then it has cookies to send. Without this the browser keeps the old ones.
          const cookies = headers.getSetCookie()
          for (const cookie of cookies) c.header('set-cookie', cookie, { append: true })
          // A response that the handler makes itself, and the answer to an error, do not
          // take the headers of `c`. The plugin's middleware adds the cookies to those.
          if (cookies.length > 0) c.set(RENEWED, cookies)
          return response
        },
      }
      return options.authenticator?.(sessions) ?? (sessions as unknown as Authenticator<T>)
    },
    ...(roles === false ? {} : { roles }),
    ...(options.permissions ? { permissions: options.permissions } : {}),
  })

  return {
    name: 'better-auth',
    providers: [{ provide: BetterAuth, useFactory: options.auth }, ...(base.providers ?? [])],
    middleware: [sendRenewed],
    async setup(app) {
      await base.setup?.(app)
      const instance = app.get(BetterAuth)
      // The instance's own base path. The type knows only what was passed, the value is
      // always there.
      const { basePath = '/api/auth' } = (await instance.$context).options as { basePath?: string }
      const path = `${basePath.replace(/\/+$/, '')}/*`
      // Outside the application's prefix, guards and route table: better-auth's client and
      // its callback URLs are built from this path, and its routes decide access themselves.
      const handlers: MiddlewareHandler[] = app._stepsAt(basePath).map(inItsShape)
      if (maxBody !== false) {
        const limit = bodyLimit({
          maxSize: maxBody,
          // In the shape of better-auth's own errors, which its client reads.
          onError: (c) =>
            c.json({ message: 'The request body is too large', code: 'PAYLOAD_TOO_LARGE' }, 413),
        })
        handlers.push(limit)
      }
      app.hono.on(['GET', 'POST'], path, ...(handlers as [MiddlewareHandler]), (c: Context) =>
        instance.handler(c.req.raw),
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
