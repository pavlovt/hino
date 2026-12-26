import type { Context } from 'hono'
import type { App, Plugin } from '../app.js'
import type { ValueProvider } from '../di/container.js'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import { createToken } from '../di/tokens.js'
import { type ContextKey, createContextKey } from '../http/context-key.js'
import { ROLES_KEY } from '../http/decorators.js'
import { UnauthorizedException } from '../http/exceptions.js'
import { type CanActivate, type ExecutionContext, READS_NO_ROLES } from '../http/guards.js'
import type { RouteInfo } from '../http/router.js'
import { isUpgraded } from '../http/socket.js'
import { PERMISSIONS, type PermissionRule } from './permissions.js'

export { type CallerOf, firstOf, type SelectiveAuthenticator } from './first-of.js'
export {
  type CallerPermissions,
  definePermissions,
  type PermissionChecks,
  type PermissionDecision,
  type PermissionDecorator,
  type PermissionGuard,
  type PermissionKinds,
  type PermissionNeed,
  type PermissionRule,
  type PermissionUse,
} from './permissions.js'

/** The Hono variable that holds the caller. Every key from `callerKey()` reads it. */
const CALLER = 'hino.auth.caller'
/** The Hono variable that holds the pending or finished read, so a request asks once. */
const READ = 'hino.auth.read'

/**
 * Says who sent a request. `hinojs/auth` stores no users and checks no passwords: an
 * authenticator is where a library that does, or a token check of your own, comes in.
 */
export interface Authenticator<T = unknown> {
  /**
   * The caller of this request, or `null` when there is none: no credentials, or credentials
   * that are wrong or expired. Do not throw for those, because a public route asks too, and
   * there a bad token is an anonymous request.
   *
   * It is asked once for a request, and again with each `Access.of(c)` while a WebSocket or an
   * `@Sse()` stream is open. That is with the headers of the request that opened it, for as long as
   * it is open, and a cookie set then goes nowhere. So one that gives a new credential for the old
   * one needs {@link once}, or must not do that there: the client would never get the new one.
   */
  authenticate(c: Context): T | null | undefined | Promise<T | null | undefined>
  /** The `WWW-Authenticate` header of the 401, for example `Bearer`. */
  readonly challenge?: string
  /**
   * Whether the request comes with credentials of this kind, right or wrong: is the header
   * there, or the cookie. Only for {@link firstOf}, which asks it to choose.
   */
  has?(c: Context): boolean
  /**
   * `true` when the credentials of this request are in a header that a browser never adds by
   * itself, such as `x-api-key` or `Authorization: Bearer`; not a cookie, and not Basic, which a
   * browser remembers. Only then may another site have started a request that this authenticator
   * answers, where a plugin checks that: `betterAuthPlugin()`, and `braceAuthPlugin()` with cookie
   * sessions. Without it, no.
   */
  crossSiteSafe?(c: Context): boolean
  /**
   * `true` when the credentials of this request count only once, such as a ticket that is used up:
   * asking again would find nobody. `Access` of {@link definePermissions} asks again who the caller
   * is while a WebSocket or an `@Sse()` stream is open; with this it stays the one who opened it.
   */
  once?(c: Context): boolean
}

/** The application's authenticator. `auth()` provides it, and a test replaces it with `signedInAs()`. */
export const AUTHENTICATOR = createToken<Authenticator>('Authenticator')

type RolesOf<T = any> = (caller: T) => readonly string[]
const ROLES = createToken<RolesOf>('hinojs/auth roles')

/** A typed key for the caller. See {@link callerKey}. */
export interface CallerKey<T> extends ContextKey<T> {
  readonly caller: true
}

/**
 * The typed key that a handler reads the caller with: `export const Caller = callerKey<User>()`,
 * then `Caller.get(c)` on a route that `SignedIn` guards. On a `@Public()` route no guard has
 * run: use `inject(Auth).find(c, Caller)`.
 *
 * `T` is what the application's authenticator returns. Every key reads the same value.
 */
export function callerKey<T>(): CallerKey<T> {
  return { ...createContextKey<T>(CALLER), caller: true }
}

const NO_AUTHENTICATOR =
  'hinojs/auth: there is no authenticator. Add `auth({ authenticator })` from hinojs/auth, or ' +
  '`jwtAuth()` from hinojs/auth/jwt, to `plugins`.'

/** The cookies that an answer was sent with, for those that live on. */
const COOKIES = new WeakMap<Context, readonly string[]>()

/** Asks the authenticator who the caller is: once for a request, and only when something asks. */
@Injectable()
export class Auth {
  readonly #authenticator: Authenticator

  constructor() {
    const authenticator = inject(AUTHENTICATOR, { optional: true })
    if (!authenticator) throw new Error(NO_AUTHENTICATOR)
    this.#authenticator = authenticator
  }

  /** The caller of this request, or `null`. The guards call this; so can a `@Public()` route. */
  caller(c: Context): Promise<unknown> {
    let read = c.get(READ) as Promise<unknown> | undefined
    if (!read) {
      read = this.#ask(c)
      c.set(READ, read)
    }
    return read
  }

  /** The caller with the key's type, or `undefined`: `await this.auth.find(c, Caller)`. */
  async find<T>(c: Context, key: CallerKey<T>): Promise<T | undefined> {
    // Not the variable alone: with nobody signed in, what it holds is not from here.
    return (await this.caller(c)) === null ? undefined : key.find(c)
  }

  /** The caller, or a 401 with the authenticator's challenge. */
  async require(c: Context): Promise<unknown> {
    const caller = await this.caller(c)
    if (caller !== null) return caller
    throw this._refusal()
  }

  /**
   * @internal Who sends now, for a request that lives on as a socket or a stream: the session may
   * have ended since, or the user has another role. `caller()` and the key stay as they were.
   */
  async _callerNow(c: Context): Promise<unknown> {
    if (this.#authenticator.once?.(c) === true) return this.caller(c)
    // The headers of the answer have gone. A cookie that is set now is not sent, only kept: one more
    // with each question, for as long as the stream is open.
    const sent = isUpgraded(c) || c.res.bodyUsed
    if (sent && !COOKIES.has(c)) COOKIES.set(c, c.res.headers.getSetCookie())
    try {
      return (await this.#authenticator.authenticate(c)) ?? null
    } finally {
      const cookies = COOKIES.get(c)
      const { headers } = c.res
      if (cookies && headers.getSetCookie().length > cookies.length) {
        headers.delete('set-cookie')
        for (const cookie of cookies) headers.append('set-cookie', cookie)
      }
    }
  }

  /** @internal The 401 for a request without a caller. */
  _refusal(): UnauthorizedException {
    const { challenge } = this.#authenticator
    return new UnauthorizedException(
      'Sign in first',
      challenge ? { headers: { 'www-authenticate': challenge } } : {},
    )
  }

  async #ask(c: Context): Promise<unknown> {
    const caller = (await this.#authenticator.authenticate(c)) ?? null
    if (caller !== null) c.set(CALLER, caller)
    return caller
  }
}

/**
 * A guard that passes a request with a caller and answers `401` without one. List it in the
 * app's `guards`, or in `@UseGuards()`.
 */
@Injectable()
export class SignedIn implements CanActivate {
  readonly #auth = inject(Auth)

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.#auth.require(context.c)
    return true
  }
}

READS_NO_ROLES.add(SignedIn)

/**
 * A guard that checks `@Roles()`: the caller needs one of the route's roles. A route without
 * `@Roles()` passes. No caller is a `401`, a caller without the role a `403`. Which roles a
 * caller has is the `roles` option of `auth()`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  readonly #auth = inject(Auth)
  readonly #roles = inject(ROLES, { optional: true })

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const needed = context.getMetadata<readonly string[]>(ROLES_KEY)
    if (!needed) return true
    const caller = await this.#auth.require(context.c)
    if (!this.#roles) throw new Error(NO_ROLES)
    const has: unknown = this.#roles(caller)
    // The types cannot know what a token holds, and a text would match any part of itself.
    if (!Array.isArray(has)) throw new Error(ROLES_NO_LIST)
    return needed.some((role) => has.includes(role))
  }
}

const NO_ROLES =
  'hinojs/auth: RolesGuard is used, but nothing says which roles a caller has. Give `roles` to ' +
  'auth() or jwtAuth(), for example `roles: (caller) => caller.roles`.'

const ROLES_NO_LIST =
  'hinojs/auth: `roles` has to return an array of the names of roles, and returned something else. A claim ' +
  'that is one text needs a list around it, `roles: (claims) => [claims.role]`, and one with several names ' +
  "in a text has to be split, `claims.scope.split(' ')`."

export interface AuthOptions<T> {
  /**
   * Returns the authenticator. Runs once at boot in an injection context, so it can
   * `inject()` a service or the checked configuration.
   */
  authenticator: () => Authenticator<T> | Promise<Authenticator<T>>
  /**
   * Which roles a caller has, for `RolesGuard` and `@Roles()`. Leave it out when the
   * application has no roles, or checks them with a guard of its own.
   *
   * Roles are a part of the caller, so this is the rule itself and answers at once.
   */
  roles?: (caller: T) => readonly string[]
  /**
   * What a caller may do, for `@Permission()` and `Access` of {@link definePermissions}. Three
   * functions in each other: the first runs once at boot and can `inject()`; the second is asked
   * once for a request, only when something needs a permission, and may be async; the last decides:
   * `() => (user) => decide((need) => user.role === 'admin' || need.action === 'read')`.
   */
  permissions?: () => PermissionRule<T>
}

/**
 * Registers the application's authenticator: `createApp({ plugins: [auth({ authenticator })],
 * guards: [SignedIn] })`. The guards are listed by the application, in `guards` or
 * `@UseGuards()`.
 */
export function auth<T>(options: AuthOptions<T>): Plugin {
  return {
    name: 'auth',
    providers: [
      { provide: AUTHENTICATOR, useFactory: options.authenticator },
      ...(options.roles ? [{ provide: ROLES, useValue: options.roles }] : []),
      ...(options.permissions ? [{ provide: PERMISSIONS, useFactory: options.permissions }] : []),
    ],
    setup: (app) => checkRoles(app, options.roles !== undefined),
  }
}

const describe = (route: RouteInfo) =>
  `  ${route.method} ${route.path} (${route.controller.name}.${String(route.handlerName)})`

/** `@Roles()` must never be ignored without a word: both ways of getting that stop the boot. */
function checkRoles(app: App, hasRoles: boolean): void {
  const routes = app.routes()
  if (!hasRoles) {
    if (routes.some((route) => route.guards.includes(RolesGuard))) throw new Error(NO_ROLES)
    return
  }
  const unchecked = routes.filter(
    (route) => !route.public && route.metadata.has(ROLES_KEY) && !route.guards.includes(RolesGuard),
  )
  if (unchecked.length) {
    throw new Error(
      'hinojs/auth: these routes have @Roles(), but RolesGuard does not guard them, so their roles ' +
        `would not be checked:\n${unchecked.map(describe).join('\n')}\n` +
        'Add RolesGuard to the `guards` of createApp, or to @UseGuards() of the controller or the route.',
    )
  }
}

/**
 * For a test: the override that puts a caller in the place of the authenticator, so no token
 * is signed and no database is asked. `createTestApp({ ...options, overrides: [signedInAs(ada)] })`.
 * Pass `null` for nobody, or a function of the request for a test with several callers. The
 * application's `roles` and `permissions` stay.
 */
export function signedInAs<T>(
  caller: T | null | ((c: Context) => T | null | Promise<T | null>),
): ValueProvider<Authenticator> {
  const authenticate =
    typeof caller === 'function' ? (caller as (c: Context) => T | null | Promise<T | null>) : () => caller
  return { provide: AUTHENTICATOR, useValue: { authenticate } }
}
