import type { Context, Handler, MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import { type Container, INJECTABLE } from '../di/container.js'
import { type InjectionToken, Scope } from '../di/tokens.js'
import type { LogFields, Logger } from '../logger.js'
import {
  type AbstractClass,
  type Class,
  classLevels,
  collectClassMeta,
  createMetaKey,
  getClassMeta,
  getMemberMeta,
  getMembersWith,
  getOwnClassMeta,
  memberLevels,
  ownLevel,
} from '../metadata.js'
import { behindLimit, checkBodyLimit, knowing } from './body-limit.js'
import {
  BODY_LIMIT,
  CONTROLLER,
  CUSTOM,
  GUARDS,
  HEADERS,
  HTTP_CODE,
  type HttpMethod,
  IS_PUBLIC_KEY,
  MIDDLEWARE,
  NEEDS_PLUGIN,
  REDIRECT,
  RENDER,
  ROLES_KEY,
  ROUTES,
  type RouteDefinition,
  SOCKET,
  SSE,
  VERSION,
} from './decorators.js'
import { ForbiddenException, InternalServerErrorException } from './exceptions.js'
import {
  assertNotTakenOff,
  type CanActivate,
  ExecutionContext,
  type GuardFunction,
  type GuardLike,
  READS_NO_ROLES,
  SENDER_GUARDS,
  WRITTEN_AS,
} from './guards.js'
import { compileMiddleware, endingRequest, type MiddlewareLike } from './middleware.js'
import { endRequest, fail, scopeFor, settle } from './request-scope.js'
import {
  checkResponse,
  compileInput,
  Reply,
  RouteInput,
  type RouteSchemas,
  type ValidatedInput,
} from './schema.js'
import { compileSse, type Streams, startingStream } from './sse.js'
import { compileView, type ViewRenderer, withHeaders } from './view.js'

/**
 * How a request says which version of the API it wants: in the path (`/v1/users`), in a
 * header, or as a parameter of the `Accept` header (`application/json;v=1`).
 */
export type Versioning = (
  | {
      type: 'path'
      /** What stands before the version in the path. Default `v`. */
      prefix?: string
    }
  | {
      type: 'header'
      /** The header that holds the version, for example `x-api-version`. */
      header: string
    }
  | {
      type: 'media-type'
      /** What stands before the version in the `Accept` header. Default `v=`. */
      key?: string
    }
) & {
  /** The version of controllers and routes that declare none. Without it they have no version. */
  defaultVersion?: string | string[]
}

/** One row of the route table. */
export interface RouteInfo {
  readonly method: HttpMethod
  /** Full path, including the app and controller prefixes. */
  readonly path: string
  readonly controller: Class
  readonly handlerName: string | symbol
  readonly handler: Function
  readonly schemas: RouteSchemas
  /** Guards that run for this route, in order. Empty for public routes. */
  readonly guards: readonly GuardLike[]
  /** Middleware of the controller, then of the route: plain Hono handlers and middleware classes. */
  readonly middleware: readonly MiddlewareLike[]
  /**
   * What the route sends: the handler's result as JSON, a stream of events (`@Sse()`), or a
   * page made from the handler's result (`@Render()`). `socket` is a WebSocket (`@Socket()`).
   */
  readonly kind: 'json' | 'sse' | 'view' | 'socket'
  /** The view of a `@Render()` route. */
  readonly view?: string | undefined
  /**
   * The API version this row answers for. A route with several versions has one row for each.
   * `undefined` for a route without a version: with path versioning it has no version in its
   * path, with the other kinds it answers a request that asks for no version.
   */
  readonly version: string | undefined
  /**
   * The largest request body in bytes, from `@BodyLimit()` or `createApp({ bodyLimit })`.
   * `undefined` for a route without a limit.
   */
  readonly bodyLimit: number | undefined
  /** True when the route is marked `@Public()`. */
  readonly public: boolean
  /** Status of a successful response with content. */
  readonly status: number
  /** Status of a successful response without content. */
  readonly emptyStatus: number
  readonly headers: ReadonlyArray<readonly [name: string, value: string]>
  readonly redirect: { readonly url: string; readonly status: number } | undefined
  /** Values set with `@SetMetadata`; route values override controller values. */
  readonly metadata: ReadonlyMap<unknown, unknown>
  /**
   * Errors that a plugin may answer the route's requests with, by status, each with a
   * description: from {@link RouteSteps}. The OpenAPI document lists them.
   */
  readonly problems?: Readonly<Record<number, string>> | undefined
}

/**
 * What a plugin runs for the requests of one route: what its `route` returns. It is asked at
 * boot, so a route without steps costs nothing.
 */
export interface RouteSteps {
  /**
   * Hono middleware in front of everything the route has: its body limit, its `@Use()`
   * middleware and its guards. It sees every request to the route, also one that a guard refuses.
   */
  before?: MiddlewareHandler
  /**
   * Runs when the guards have let the request pass, before validation and the handler. Throw
   * to refuse the request.
   */
  afterGuards?: (c: Context) => void | Promise<void>
  /**
   * Runs when the validation has let the request pass, right before the handler, with the input
   * that the handler gets. It is the same object and the body is not read again, so do not change
   * it. Throw to refuse the request. Only for a controller's routes, not for a mounted router.
   */
  afterValidation?: (c: Context, input: ValidatedInput) => void | Promise<void>
  /** The errors that these may answer with, by status: `{ 429: 'Too many requests' }`. */
  problems?: Readonly<Record<number, string>>
}

/** @internal A request header as the OpenAPI document describes it. */
export interface RequestHeader {
  readonly description: string
  readonly required: boolean
}

/** @internal What a plugin of Hino's own may run besides: not public, since one plugin needs it. */
export interface InnerSteps extends RouteSteps {
  /**
   * Hono middleware between the guards, with every `afterGuards`, and the validation.
   * Its `next()` runs the validation and the handler. What the handler answered is not always
   * `c.res`: see `ownAnswer()`. It may answer without `next()`. Only for a controller's routes,
   * not for a mounted router.
   */
  aroundHandler?: MiddlewareHandler
  /**
   * Calls the route's handler in place of Hino, after the guards and the validation. What it
   * returns is the handler's result. Only for a controller's routes.
   */
  call?: (c: Context, input: RouteInput, instance: Handlers) => unknown
  /** The request headers that these read, for the OpenAPI document. */
  requestHeaders?: Readonly<Record<string, RequestHeader>>
}

/** @internal A controller, as the router calls it. */
export type Handlers = Record<string | symbol, (input?: unknown, second?: unknown) => unknown>

/** @internal A route with the headers that {@link InnerSteps} read from its requests, by name. */
export interface InnerRoute extends RouteInfo {
  /**
   * The first row of the handler, for a route whose guard has an `around`: a handler with several
   * paths or versions has a row for each, and which of them a request takes is not signed.
   */
  readonly place?: string
  readonly requestHeaders?: Readonly<Record<string, RequestHeader>>
}

/** @internal Which route each handler that Hino registered belongs to. */
export const ROUTE_OF = new WeakMap<Function, RouteInfo>()

/** @internal Records the handlers of a route, so that `routeOf(c)` can name it while one of them runs. */
export function claimHandlers(route: RouteInfo, handlers: readonly Function[]): void {
  for (const handler of handlers) ROUTE_OF.set(handler, route)
}

/**
 * The route that is answering the request: for middleware given to `@Use()`, which has the
 * Hono context and not the `ExecutionContext` of a guard. With it a middleware can read what
 * `@SetMetadata()` put on the route, its path or its handler's name.
 *
 * `undefined` outside a route's own handlers: in the app's `middleware`, which runs before a
 * route is chosen, in a plain Hono route, and when `app.hono` was mounted into another Hono
 * app with `route()`, which wraps the handlers.
 */
export function routeOf(c: Context): RouteInfo | undefined {
  const matched = matchedRoutes(c)[c.req.routeIndex]
  return matched ? ROUTE_OF.get(matched.handler) : undefined
}

/**
 * A row for a place that has guards and no handler of a controller: a path under a
 * controller that has no route, or a mounted router. It is what `ExecutionContext.route` is
 * there, and it is not in `app.routes()`.
 */
export function placeRoute(
  path: string,
  controller: Class,
  guards: readonly GuardLike[],
  handlerName: string,
  metadata: ReadonlyMap<unknown, unknown> = new Map(),
): RouteInfo {
  return {
    method: 'ALL',
    path,
    controller,
    handlerName,
    handler: () => undefined,
    schemas: {},
    guards,
    middleware: [],
    kind: 'json',
    version: undefined,
    bodyLimit: undefined,
    public: guards.length === 0,
    status: 200,
    emptyStatus: 204,
    headers: [],
    redirect: undefined,
    metadata,
  }
}

const RAN = new WeakSet<Context>()

/**
 * @internal Whether the handler of the request's route was called, for `aroundHandler`: an error
 * before that is of the validation, and nothing has been done.
 */
export const handlerRan = (c: Context): boolean => RAN.has(c)

const afterGuardsOf = (steps: readonly RouteSteps[]) => steps.flatMap((step) => step.afterGuards ?? [])

/** The guards of a row as one middleware: a refusal is thrown, as in front of a handler; else the request goes on. */
export function guardsAsMiddleware(
  route: RouteInfo,
  container: Container,
  steps: readonly RouteSteps[] = [],
): MiddlewareHandler {
  const afterGuards = afterGuardsOf(steps)
  const guards = route.guards.map((guard) => compileGuard(guard, container))
  const resolve = (token: InjectionToken, c: Context) => container.resolve(token, undefined, scopeFor(c))
  return async (c, next) => {
    const context = new ExecutionContext(c, route, resolve)
    for (const guard of guards) {
      if (!(await guard(context))) throw new ForbiddenException()
    }
    for (const step of afterGuards) await step(c)
    return next()
  }
}

/**
 * The paths a controller's routes are under, each with the guards every route of it has: the
 * app's and the controller's own. With path versioning there is one for each version.
 */
export function controllerPlaces(
  controller: Class,
  routes: readonly RouteInfo[],
  settings: RouteSettings,
): RouteInfo[] {
  const meta = getClassMeta(controller, CONTROLLER)
  const custom = classCustomOf(controller)
  // A controller at the root has no place of its own: the app's guards cover what is left.
  if (!meta || joinPath(meta.prefix) === '/' || custom.get(IS_PUBLIC_KEY) === true) return []
  const guards = [
    ...settings.guards,
    ...together(collectClassMeta(controller, GUARDS), '@UseGuards', controller.name),
  ]
  if (guards.length === 0) return []
  const { versioning } = settings
  const versions = new Set<string | undefined>(
    versioning?.type === 'path'
      ? routes.filter((route) => route.controller === controller).map((route) => route.version)
      : [undefined],
  )
  return [...versions].map((version) =>
    placeRoute(
      joinPath(
        settings.prefix,
        version !== undefined && versioning?.type === 'path' ? `${versioning.prefix ?? 'v'}${version}` : '',
        meta.prefix,
      ),
      controller,
      guards,
      '(no route)',
      custom,
    ),
  )
}

export function joinPath(...parts: string[]): string {
  const segments = parts.flatMap((part) => part.split('/')).filter((segment) => segment !== '')
  return `/${segments.join('/')}`
}

/**
 * What is in a path that makes middleware on everything below it miss a part, or `undefined`. Hono
 * answers `/auth` too for `/auth/*` and for `/auth/:id?`, but not once another `/*` is behind them, which
 * is where the guards are. And one of its routers cuts a path at each `/`, also at one in a pattern.
 */
export function uncovered(path: string): 'wildcard' | 'optional' | 'slash' | undefined {
  let depth = 0
  let plain = ''
  for (const char of path) {
    if (char === '{') depth++
    if (depth === 0) plain += char
    else if (char === '/') return 'slash'
    if (char === '}' && depth > 0) depth--
  }
  if (plain.includes('*')) return 'wildcard'
  return plain.replace(/\/+$/, '').endsWith('?') ? 'optional' : undefined
}

/**
 * The path in front of a last `*` or parameter that may be left out, which Hono takes as well: `/files`
 * for `/files/*` and for `/files/:id{[0-9]+}?`. `undefined` for any other path.
 */
export function inFrontOf(path: string): string | undefined {
  const front = path.replace(/\/(?:\*|:[^/{}?]+(?:\{(?:[^{}]|\{[^{}]*\})*\})?\?)$/, '')
  return front === path ? undefined : front || '/'
}

/** What {@link uncovered} found, for the error that names the place. */
export const UNCOVERED = {
  wildcard: 'has a `*` in its path',
  optional: 'ends with a parameter that may be left out',
  slash: 'has a pattern with a `/` in it',
} as const

/**
 * Stops the boot for a `@Socket()` route that has something which only an answer has, and for
 * `receive` and `send` on a route that is no socket: neither would do anything.
 */
function checkSocket(
  where: string,
  controller: Class,
  name: string | symbol,
  kind: RouteInfo['kind'],
  definitions: readonly RouteDefinition[],
): void {
  if (kind !== 'socket') {
    const key = (['receive', 'send'] as const).find((part) =>
      definitions.some(({ schemas }) => schemas[part]),
    )
    if (!key) return
    throw new Error(
      `hino: ${where} has a \`${key}\` schema, which is for a route with @Socket() of hinojs/ws.`,
    )
  }
  if (definitions.length !== 1) {
    throw new Error(
      `hino: ${where} has @Socket() and another route decorator. A method answers for one socket route: write a second method.`,
    )
  }
  const decorators = [
    ['@Sse()', SSE],
    ['@Render()', RENDER],
    ['@HttpCode()', HTTP_CODE],
    ['@Redirect()', REDIRECT],
  ] as const
  for (const [decorator, key] of decorators) {
    if (getMemberMeta(controller, name, key as typeof SSE) === undefined) continue
    throw new Error(`hino: ${where} has both @Socket() and ${decorator}. A socket has no response.`)
  }
  for (const key of ['body', 'response', 'responses'] as const) {
    if (!definitions[0]!.schemas[key]) continue
    throw new Error(
      `hino: ${where} has @Socket() and a \`${key}\` schema. The messages of a socket have a schema for each ` +
        'event: `receive` for what the client sends, `send` for what the server sends.',
    )
  }
  const scope = getClassMeta(controller, INJECTABLE)?.scope ?? Scope.DEFAULT
  if (scope !== Scope.DEFAULT) {
    throw new Error(
      `hino: ${where} has @Socket(), and the scope of ${controller.name} is ${scope}. A socket outlives the ` +
        'request that opened it, so its controller must be a singleton. Move the route to a controller without a `scope`.',
    )
  }
}

/**
 * Methods whose requests may carry a body: the ones `createApp({ bodyLimit })` applies to. A route of
 * another method has the limit when it has a `body` schema.
 */
const WITH_BODY = new Set<HttpMethod>(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'ALL'])

export interface RouteSettings {
  prefix: string
  guards: readonly GuardLike[]
  bodyLimit?: number | false | undefined
  versioning?: Versioning | undefined
}

const nameOf = (entry: unknown): string =>
  (typeof entry === 'function' ? entry.name : (entry as object).constructor.name) ||
  '(a function without a name)'

/** An entry as the application wrote it: `@Permission('order', 'read')`, or `@UseGuards(AuthGuard)`. */
const written = (decorator: '@UseGuards' | '@Use', entry: unknown): string =>
  WRITTEN_AS.get(entry as GuardLike) ?? `${decorator}(${nameOf(entry)})`

/**
 * Lists of a class or a member and of its bases as one, the base's first. What a subclass lists
 * again runs once, where the subclass has it: it may have put something in front of it. When that
 * would put one entry of the bases behind another of theirs, the boot stops: the second may need
 * what the first does, and the subclass did not say that it means it.
 */
function together<T>(lists: readonly (readonly T[])[], decorator: '@UseGuards' | '@Use', where: string): T[] {
  return lists.reduce<T[]>((bases, own) => {
    const moved = bases.findIndex((entry) => own.includes(entry))
    const passed = moved < 0 ? undefined : bases.slice(moved).find((entry) => !own.includes(entry))
    if (passed !== undefined) {
      const [first, second] = [written(decorator, bases[moved]), written(decorator, passed)]
      throw new Error(
        `hino: ${where}: ${first} is there again, and would now run after ${second}; in the base class it runs ` +
          'before it. Write both in the order you want, or leave the first out: it is inherited.',
      )
    }
    return [...bases.filter((entry) => !own.includes(entry)), ...own]
  }, [])
}

/** The headers of a method and of the base methods it replaces. The last of one name is what is sent. */
const headersOf = (levels: readonly ReadonlyMap<symbol, unknown>[]): Array<[name: string, value: string]> =>
  levels.flatMap((level) => (level.get(HEADERS) as Array<[name: string, value: string]> | undefined) ?? [])

/** What `hinojs/graphql` puts on a method that answers a field. By its name: the core does not import its plugins. */
const GRAPHQL_FIELD = createMetaKey<unknown>('graphqlField')

/**
 * Whether a method's own decorators decide who gets in, so that a base method's `@Public()` is not
 * theirs: a guard, metadata, or a route or a field, which is another door than the one that was opened.
 */
const saysAccess = (member: ReadonlyMap<symbol, unknown> | undefined): boolean =>
  member !== undefined &&
  (member.has(CUSTOM) || member.has(GUARDS) || member.has(ROUTES) || member.has(GRAPHQL_FIELD))

/**
 * Stops the boot for `@Public()` on a method or a class where `@Roles()` was said for the same place
 * or for a part of it: nobody would be asked for the role. A method's `@Public()` in a controller
 * with `@Roles()` is not one of these: it opens one door of a closed house, and is written there.
 */
function assertRolesNotTakenOff(
  custom: ReadonlyMap<unknown, unknown>,
  controller: Class,
  method: string | symbol,
): void {
  const roles = custom.get(ROLES_KEY) as readonly string[] | undefined
  if (roles === undefined) return
  const [name, where] = [String(method), `${controller.name}.${String(method)}`]
  const list = Array.isArray(roles) ? roles.map((role) => `'${role}'`).join(', ') : '…'
  const saysRoles = (level: ReadonlyMap<symbol, unknown> | undefined) =>
    (level?.get(CUSTOM) as Map<unknown, unknown> | undefined)?.has(ROLES_KEY) === true
  // Whose they are: the method's or the class's, and if they are inherited, of which base class.
  const classes: Class[] = []
  for (let one = controller; one?.prototype; one = Object.getPrototypeOf(one)) classes.push(one)
  const byMethod = classes.find((one) => saysRoles(ownLevel(one)?.members.get(method)))
  const base = byMethod ?? classes.find((one) => saysRoles(ownLevel(one)?.own))
  if (!byMethod && base && base !== controller) {
    throw new Error(
      `hino: ${where}: @Public() on the class takes off @Roles(${list}) of its base class ${base.name}: every ` +
        'route would be open to everybody. Take @Public() off the class, and open only the methods that ' +
        `everybody may call: \`@Public() override ${name}(…) { return super.${name}(…) }\`.`,
    )
  }
  const whose = base && base !== controller ? ` of ${base.name}.${name}` : ''
  throw new Error(
    `hino: ${where}: @Public() takes off @Roles(${list})${whose}: the route would be open to everybody. Remove ` +
      '@Public() if only these roles may call it, or @Roles() if everybody may.',
  )
}

/**
 * Stops the boot for a method that a base class made `@Public()`, in a subclass that has guards or
 * roles of its own for the whole class: whoever wrote those means every route, and does not see
 * that one of them is open.
 */
function assertOpenOnPurpose(controller: Class, name: string | symbol): void {
  const levels = classLevels(controller)
  const said = levels.findLastIndex(({ members }) => saysAccess(members.get(name)))
  const guardsOf = (some: typeof levels) => some.flatMap(({ own }) => (own.get(GUARDS) as GuardLike[]) ?? [])
  const known = guardsOf(levels.slice(0, said + 1))
  const later = levels.slice(said + 1)
  const guard = guardsOf(later).find((entry) => !SENDER_GUARDS.has(entry) && !known.includes(entry))
  const roles = later.some(({ own }) =>
    (own.get(CUSTOM) as Map<unknown, unknown> | undefined)?.has(ROLES_KEY),
  )
  if (!guard && !roles) return
  throw new Error(
    `hino: ${controller.name}.${String(name)} is @Public() in a base class, so ${guard ? `the guard ${nameOf(guard)}` : '@Roles()'} ` +
      `of the subclass would not run for it. If it is to be open, say so there: ` +
      `\`@Public() override ${String(name)}(…) { return super.${String(name)}(…) }\`. If not, give that method a guard in the ` +
      'place of @Public().',
  )
}

/**
 * What `@SetMetadata()` and its like put on a controller and on its base classes: a subclass's
 * value wins, key by key. `@Public()` counts only on the class itself: a subclass that is open
 * says so itself.
 */
function classCustomOf(controller: Class): Map<unknown, unknown> {
  const custom = new Map(collectClassMeta(controller, CUSTOM).flatMap((map) => [...map]))
  if (getOwnClassMeta(controller, CUSTOM)?.get(IS_PUBLIC_KEY) !== true) custom.delete(IS_PUBLIC_KEY)
  return custom
}

/**
 * The same for a method, which a subclass may replace. One that is replaced without a decorator
 * is as open as it was; one that gets a route, a guard or metadata of its own says `@Public()` itself.
 */
function memberCustomOf(levels: readonly ReadonlyMap<symbol, unknown>[]): Map<unknown, unknown> {
  const mapOf = (level: ReadonlyMap<symbol, unknown> | undefined) =>
    level?.get(CUSTOM) as Map<unknown, unknown> | undefined
  const custom = new Map(levels.flatMap((level) => [...(mapOf(level) ?? [])]))
  const last = levels.findLast(saysAccess)
  if (mapOf(last)?.get(IS_PUBLIC_KEY) !== true) custom.delete(IS_PUBLIC_KEY)
  return custom
}

/** @internal The guards and the metadata of a class, for all of its methods. */
export const classAccess = (cls: Class) => ({
  guards: together(collectClassMeta(cls, GUARDS), '@UseGuards', cls.name),
  custom: classCustomOf(cls),
})

/** @internal Who may call a method by a request: what a class, its bases and the method itself say. */
export interface Access {
  /** The guards of the class, then of the method. Of a public one only those that prove who sent the request. */
  readonly guards: GuardLike[]
  readonly metadata: ReadonlyMap<unknown, unknown>
  readonly public: boolean
}

/** @internal The same for a route and for a field of `hinojs/graphql`. */
export function accessOf(cls: Class, name: string | symbol, whole = classAccess(cls)): Access {
  const levels = memberLevels(cls, name)
  const where = `${cls.name}.${String(name)}`
  const memberCustom = memberCustomOf(levels)
  const metadata = new Map([...whole.custom, ...memberCustom])
  const memberGuards = together(
    levels.map((level) => (level.get(GUARDS) as GuardLike[] | undefined) ?? []),
    '@UseGuards',
    where,
  )
  const own = [...whole.guards, ...memberGuards]
  if (metadata.get(IS_PUBLIC_KEY) !== true) return { guards: own, metadata, public: false }
  // A member's `@Public()` takes off the class's guards, as it is meant to; not its own.
  const wholeClass = whole.custom.get(IS_PUBLIC_KEY) === true
  assertNotTakenOff(wholeClass ? own : memberGuards, '@Public()', where)
  assertRolesNotTakenOff(wholeClass ? metadata : memberCustom, cls, name)
  if (!wholeClass) assertOpenOnPurpose(cls, name)
  return { guards: own.filter((guard) => SENDER_GUARDS.has(guard)), metadata, public: true }
}

/** Reads a controller's decorators into route table rows. Creates no instances. */
export function collectRoutes(controller: Class, settings: RouteSettings): RouteInfo[] {
  const meta = getClassMeta(controller, CONTROLLER)
  if (!meta) {
    throw new Error(
      `hino: ${controller.name} is listed in \`controllers\` but has no @Controller() decorator.`,
    )
  }
  const whole = classAccess(controller)
  const classMiddleware = together(collectClassMeta(controller, MIDDLEWARE), '@Use', controller.name)
  const classLimit = getClassMeta(controller, BODY_LIMIT)
  const { versioning } = settings
  const routes: RouteInfo[] = []

  for (const [name, definitions] of getMembersWith(controller, ROUTES)) {
    const handler = controller.prototype[name]
    const levels = memberLevels(controller, name)
    const explicitStatus = getMemberMeta(controller, name, HTTP_CODE)
    const view = getMemberMeta(controller, name, RENDER)
    const stream = getMemberMeta(controller, name, SSE)
    if (view !== undefined && stream) {
      throw new Error(
        `hino: ${controller.name}.${String(name)} has both @Render() and @Sse(). A route sends a page or a stream.`,
      )
    }
    const socket = getMemberMeta(controller, name, SOCKET)
    const kind = socket ? 'socket' : stream ? 'sse' : view !== undefined ? 'view' : 'json'
    checkSocket(`${controller.name}.${String(name)}`, controller, name, kind, definitions)
    const access = accessOf(controller, name, whole)
    const guards = access.public ? access.guards : [...settings.guards, ...access.guards]
    const senders = guards.flatMap((guard) => SENDER_GUARDS.get(guard) ?? [])
    const described: Pick<InnerRoute, 'problems' | 'requestHeaders'> =
      senders.length === 0
        ? {}
        : {
            problems: Object.assign({}, ...senders.map((sender) => sender.problems)),
            requestHeaders: Object.assign({}, ...senders.map((sender) => sender.requestHeaders)),
          }
    const once = new Set(guards.filter((guard) => SENDER_GUARDS.get(guard)?.around)).size
    if (once > 1) {
      throw new Error(
        `hino: ${controller.name}.${String(name)} has several webhookSignature() with \`once\`, and each would take ` +
          'the delivery from the other. Leave `once` out of all but one.',
      )
    }
    if (once > 0 && (kind === 'sse' || kind === 'socket')) {
      throw new Error(
        `hino: ${controller.name}.${String(name)} has ${kind === 'sse' ? '@Sse()' : '@Socket()'} and a webhookSignature() ` +
          'with `once`, which would take the delivery for done before the work is. Answer without a stream.',
      )
    }
    const memberMiddleware = () =>
      together(
        levels.map((level) => (level.get(MIDDLEWARE) as MiddlewareLike[] | undefined) ?? []),
        '@Use',
        `${controller.name}.${String(name)}`,
      )
    let place: string | undefined
    const routeLimit = getMemberMeta(controller, name, BODY_LIMIT) ?? classLimit
    checkBodyLimit(routeLimit, `@BodyLimit() on ${controller.name}.${String(name)}`)

    const declared = getMemberMeta(controller, name, VERSION) ?? meta.version
    if (declared !== undefined && !versioning) {
      throw new Error(
        `hino: ${controller.name}.${String(name)} has a version, but the app has no versioning. ` +
          "Add `versioning: { type: 'path' }` to createApp, or type 'header' or 'media-type'.",
      )
    }
    const version = declared ?? versioning?.defaultVersion
    const versions: Array<string | undefined> =
      version === undefined ? [undefined] : Array.isArray(version) ? version : [version]

    for (const definition of definitions) {
      const takesBody = WITH_BODY.has(definition.method) || definition.schemas.body !== undefined
      const limit = routeLimit ?? (takesBody ? settings.bodyLimit : undefined)
      if (definition.schemas.response && definition.schemas.responses) {
        throw new Error(
          `hino: ${controller.name}.${String(name)} has both \`response\` and \`responses\`. Use one: ` +
            '`response` for a route with one status, `responses` with `reply()` for several.',
        )
      }
      if (kind === 'view' && (definition.schemas.response || definition.schemas.responses)) {
        throw new Error(
          `hino: ${controller.name}.${String(name)} has @Render() and a \`response\` schema. ` +
            "A page has no response schema: the handler's result is the view's data.",
        )
      }
      for (const version of versions) {
        const inPath =
          version !== undefined && versioning?.type === 'path' ? `${versioning.prefix ?? 'v'}${version}` : ''
        const path = joinPath(settings.prefix, inPath, meta.prefix, definition.path)
        if (once > 0) place ??= JSON.stringify([definition.method, path, version ?? null])
        routes.push({
          method: definition.method,
          path,
          controller,
          handlerName: name,
          handler,
          schemas: definition.schemas,
          guards,
          middleware: [...classMiddleware, ...memberMiddleware()],
          kind,
          view,
          version,
          bodyLimit: limit === false ? undefined : limit,
          public: access.public,
          // A stream has begun by the time its status is sent, so a POST that streams is a 200.
          // A page is a 200 unless `@HttpCode()` says otherwise, also after a POST.
          status:
            kind === 'sse'
              ? 200
              : (explicitStatus ?? (kind === 'json' && definition.method === 'POST' ? 201 : 200)),
          emptyStatus: explicitStatus ?? 204,
          headers: headersOf(levels),
          redirect: getMemberMeta(controller, name, REDIRECT),
          metadata: access.metadata,
          ...described,
          ...(place === undefined ? {} : { place }),
        } satisfies InnerRoute)
      }
    }
  }
  return routes
}

const describe = (route: RouteInfo) =>
  `${route.method} ${route.path} (${route.controller.name}.${String(route.handlerName)}${
    route.version === undefined ? '' : `, version ${route.version}`
  })`

/**
 * For header and media-type versioning: the function that reads the version a request asks
 * for. `undefined` for path versioning, where the path itself tells the versions apart.
 */
export function versionReader(versioning: Versioning): ((c: Context) => string | undefined) | undefined {
  if (versioning.type === 'header') {
    const { header } = versioning
    return (c) => c.req.header(header)?.trim() || undefined
  }
  if (versioning.type === 'media-type') {
    const key = (versioning.key ?? 'v=').toLowerCase()
    return (c) => {
      const accept = c.req.header('accept')
      if (!accept) return undefined
      for (const part of accept.split(/[;,]/)) {
        const text = part.trim()
        // RFC 9110: the name of a parameter is in any case, and a value in quotes is the value.
        if (text.slice(0, key.length).toLowerCase() === key) {
          const value = text.slice(key.length).trim()
          return value.replace(/^"(.*)"$/, '$1') || undefined
        }
      }
      return undefined
    }
  }
  return undefined
}

/**
 * Makes a route's handlers run only for requests that ask for its version. For any other
 * request each of them passes on, so the next route registered for the path gets its turn.
 */
export function onlyForVersion(
  handlers: Handler[],
  version: string,
  read: (c: Context) => string | undefined,
): Handler[] {
  return handlers.map(
    (handler): Handler =>
      (c, next) =>
        read(c) === version ? handler(c, next) : (next() as unknown as Response),
  )
}

/**
 * The requests that a route matches. The name of a parameter does not tell two routes apart:
 * `/users/:id` and `/users/:userId` match the same ones. Its pattern does.
 *
 * A name is one where a segment begins. Inside of one, as in `/items:batchGet`, the `:` may be a letter of
 * the path, and `/items:batchDelete` is then another one.
 */
export const matchKey = (route: { method: string; path: string }): string =>
  `${route.method} ${route.path.replace(/\/:[\w-]+/g, '/:')}`

/**
 * With the version in a header, several routes share one path, and one without a version answers what
 * is left: it goes right behind the last one with a version that may take the same request.
 */
export function versionsFirst(routes: readonly RouteInfo[]): RouteInfo[] {
  const last = new Map<string, number>()
  for (const [index, route] of routes.entries()) {
    if (route.version === undefined) continue
    last.set(matchKey(route), index)
    last.set(matchKey({ method: 'any', path: route.path }), index)
  }
  const place = (route: RouteInfo, index: number): number => {
    if (route.version !== undefined) return index
    const keys = route.method === 'ALL' ? ['any'] : [route.method, 'ALL']
    const behind = keys.map((method) => (last.get(matchKey({ method, path: route.path })) ?? -1) + 0.5)
    return Math.max(index, ...behind)
  }
  return routes
    .map((route, index) => ({ route, at: place(route, index) }))
    .sort((a, b) => a.at - b.at)
    .map(({ route }) => route)
}

/**
 * How much a segment leaves open: a text nothing, then a pattern, then a parameter, `*` and `{.+}`. In
 * front of the rest of a place, `*` and `{.+}` match one segment too.
 */
function openness(segment: string): number {
  if (segment.includes('{') && !/\{\.[*+]\}/.test(segment)) return 1
  return segment.startsWith(':') || segment.startsWith('*') ? 2 : 0
}

/** The segments of a path. A slash inside of a pattern, as in `:file{[a-z]+/[a-z]+}`, is none between two. */
const segmentsOf = (path: string): string[] => path.match(/(?:\{(?:[^{}]|\{[^{}]*\})*\}|[^/])+/g) ?? []

/**
 * Orders the places that may match one request, the most specific first. The deeper place comes
 * first, as it says more of the path: `/:tenant/admin` before `/acme`, and both before `/`. Of two of
 * one depth it is the one that leaves less open, from the left: `/users/admin` before `/users/:id`.
 */
export function bySpecificity(a: string, b: string): number {
  const [left, right] = [segmentsOf(a), segmentsOf(b)]
  if (left.length !== right.length) return right.length - left.length
  for (const [i, segment] of left.entries()) {
    const more = openness(segment) - openness(right[i]!)
    if (more !== 0) return more
  }
  return b.length - a.length
}

export function assertUniqueRoutes(routes: readonly RouteInfo[]): void {
  const seen = new Map<string, RouteInfo>()
  for (const route of routes) {
    // Of two that match the same requests, the second would never answer.
    const key = `${matchKey(route)} ${route.version ?? ''}`
    const first = seen.get(key)
    if (first) throw new Error(`hino: duplicate route ${describe(first)} and ${describe(route)}.`)
    // The route in front answers with its own guards, which may be fewer.
    const all = seen.get(`${matchKey({ ...route, method: 'ALL' })} ${route.version ?? ''}`)
    if (all) {
      throw new Error(
        `hino: ${describe(route)} would never answer: ${describe(all)} comes before it and takes every ` +
          'method. Declare the @All() after it.',
      )
    }
    seen.set(key, route)
  }
}

export function assertGuarded(routes: readonly RouteInfo[]): void {
  const open = routes.filter((route) => !route.public && route.guards.length === 0)
  if (open.length > 0) {
    throw new Error(
      'hino: `requireGuards` is on, and these routes have neither a guard nor @Public():\n' +
        open.map((route) => `  ${describe(route)}`).join('\n'),
    )
  }
}

/**
 * Stops the boot for a route with `@Roles()` that nothing checks: it has no guard, or only guards
 * that are known not to read them. A guard of the application's own may be the one that does.
 */
export function assertRolesRead(routes: readonly RouteInfo[]): void {
  const unread = routes.filter(
    (route) =>
      !route.public &&
      route.metadata.has(ROLES_KEY) &&
      route.guards.every((guard) => SENDER_GUARDS.has(guard) || READS_NO_ROLES.has(guard)),
  )
  if (unread.length > 0) {
    throw new Error(
      'hino: these routes have @Roles(), but RolesGuard does not guard them and neither does a guard of ' +
        `your own, so their roles would not be checked:\n${unread.map((route) => `  ${describe(route)}`).join('\n')}\n` +
        'Add RolesGuard of hinojs/auth, or your own guard that reads ROLES_KEY, to the `guards` of createApp ' +
        "or to @UseGuards(). In a test, give createTestApp the app's `guards` too. When middleware or a handler " +
        'reads the roles, use a decorator of your own in the place of @Roles(): ' +
        '`const NeedsRole = createDecorator<string[]>()`.',
    )
  }
}

/** The decorators that say something about a request to a route, and nothing anywhere else. */
const ABOUT_ROUTES: ReadonlyArray<(level: ReadonlyMap<symbol, unknown>) => string | undefined> = [
  (level) => {
    const [guard] = (level.get(GUARDS) as GuardLike[] | undefined) ?? []
    return guard && written('@UseGuards', guard)
  },
  (level) => {
    const [middleware] = (level.get(MIDDLEWARE) as unknown[] | undefined) ?? []
    return middleware === undefined ? undefined : written('@Use', middleware)
  },
  (level) =>
    (level.get(CUSTOM) as Map<unknown, unknown> | undefined)?.has(IS_PUBLIC_KEY) ? '@Public()' : undefined,
  (level) =>
    (level.get(CUSTOM) as Map<unknown, unknown> | undefined)?.has(ROLES_KEY) ? '@Roles()' : undefined,
  (level) => (level.has(BODY_LIMIT) ? '@BodyLimit()' : undefined),
  // By their names: the core does not import its plugins.
  (level) => (level.has(createMetaKey('rateLimit')) ? '@RateLimit()' : undefined),
  (level) => (level.has(createMetaKey('idempotent')) ? '@Idempotent()' : undefined),
]
/** @internal The first of these decorators that a class or a method has, as it is written. */
export const aboutRoutes = (level: ReadonlyMap<symbol, unknown>): string | undefined => {
  for (const find of ABOUT_ROUTES) {
    const found = find(level)
    if (found) return found
  }
  return undefined
}

/** What a class of `hinojs/graphql` needs, behind each message of {@link offRoute}. */
const FOR_A_FIELD =
  ' For a GraphQL field: `@Resolver()` on the class, `@Query()`, `@Mutation()` or `@ResolveField()` on the ' +
  'method, and the class in `resolvers` of graphql().'

/**
 * What is wrong when a class has a guard, or another decorator for routes, where no request comes
 * by: on a method that is no route and no GraphQL field, or in a class that is no controller and not
 * in `resolvers`. Whoever wrote it believes
 * that a call of the method is checked. What a base class has is left to it, since each subclass
 * chooses which of its methods are routes.
 */
export function offRoute(
  cls: AbstractClass,
  controllers: readonly Class[],
  resolvers: readonly Class[] = [],
): string | undefined {
  const level = ownLevel(cls)
  if (!level) return undefined
  // The controllers and the resolvers that it is, or is a base class of.
  const heirsIn = (list: readonly Class[]) => list.filter((one) => classLevels(one).includes(level))
  const [routed, answering] = [heirsIn(controllers), heirsIn(resolvers)]
  if (routed.length + answering.length === 0) {
    const places = [[cls.name, level.own] as const].concat(
      [...level.members].map(([name, member]) => [`${cls.name}.${String(name)}`, member] as const),
    )
    for (const [where, place] of places) {
      const decorator = aboutRoutes(place)
      if (!decorator) continue
      return (
        `${where} has ${decorator}, but ${cls.name} is no controller of this app, so it would do nothing: ` +
        'only a request to a route is checked, and not a call of a method. Put it on the route, or list the ' +
        `class in \`controllers\`.${FOR_A_FIELD}`
      )
    }
    return undefined
  }
  for (const [name, member] of level.members) {
    const decorator = aboutRoutes(member)
    if (!decorator) continue
    if (routed.some((heir) => getMemberMeta(heir, name, ROUTES))) continue
    if (answering.some((heir) => getMemberMeta(heir, name, GRAPHQL_FIELD))) continue
    return (
      `${cls.name}.${String(name)} has ${decorator}, but it is no route, so it would do nothing: only a request ` +
      'to a route is checked, and not a call of the method. Add the decorator of a route, such as @Get(), or ' +
      `remove ${decorator}.${FOR_A_FIELD}`
    )
  }
  return undefined
}

export function assertOnRoutes(
  classes: Iterable<AbstractClass>,
  controllers: readonly Class[],
  resolvers: readonly Class[] = [],
): void {
  for (const cls of classes) {
    const wrong = offRoute(cls, controllers, resolvers)
    if (wrong) throw new Error(`hino: ${wrong}`)
  }
}

/** Stops the boot when a controller has a decorator whose plugin the app does not have. */
export function assertPlugins(controllers: readonly Class[], plugins: ReadonlySet<string>): void {
  for (const controller of controllers) {
    const places: Array<[where: string, needs: ReadonlyMap<string, string | false> | undefined]> = [
      [controller.name, new Map(collectClassMeta(controller, NEEDS_PLUGIN).flatMap((needs) => [...needs]))],
      ...getMembersWith(controller, NEEDS_PLUGIN).map(([name]): [string, Map<string, string | false>] => [
        `${controller.name}.${String(name)}`,
        new Map(
          memberLevels(controller, name).flatMap((level) => [
            ...((level.get(NEEDS_PLUGIN) as ReadonlyMap<string, string | false> | undefined) ?? []),
          ]),
        ),
      ]),
    ]
    for (const [where, needs] of places) {
      for (const [plugin, why] of needs ?? []) {
        if (why === false || plugins.has(plugin)) continue
        throw new Error(
          `hino: ${where}: ${why} in the \`plugins\` of the app. In a test, give createTestApp the app's ` +
            '`plugins` too.',
        )
      }
    }
  }
}

export interface RouterDeps {
  container: Container
  logger: Logger
  validateResponses: boolean
  /** True when app middleware ends the request scope, so no route has to. */
  endsOutside: boolean
  streams: Streams
  /** The app's error renderer. */
  renderError: (error: unknown, c: Context) => Response
  /** The app's view renderer, when it has one. */
  views: ViewRenderer | undefined
  /** Has the app wait for something before it stops. */
  beforeStop: (drain: () => Promise<void>) => void
}

/** @internal */
export function compileGuard(guard: GuardLike, container: Container): GuardFunction {
  const boot = SENDER_GUARDS.get(guard)?.boot
  if (boot) return boot(container)
  if (typeof guard !== 'function') return (context) => guard.canActivate(context)
  if (typeof guard.prototype?.canActivate !== 'function') return guard as GuardFunction
  const cls = guard as Class<CanActivate>
  container.ensure(cls)
  if (container.scopeOf(cls) === Scope.DEFAULT) {
    const instance = container.resolve(cls)
    return (context) => instance.canActivate(context)
  }
  return (context) => context.get(cls).canActivate(context)
}

type Respond = (c: Context, result: unknown) => Response | Promise<Response>

/** The statuses of a response that has no body. */
const BODILESS = new Set([101, 204, 205, 304])

/** The last step of a JSON route: turns the handler's result into a response. */
function compileJson(route: RouteInfo, deps: RouterDeps): Respond {
  const { status, emptyStatus, headers, redirect } = route
  const { response, responses } = route.schemas
  const validate = deps.validateResponses
  type Schema = NonNullable<RouteSchemas['response']>

  // `c.text()` and `c.json()` set a type of their own over one that `c.header()` has set.
  const ownType = headers.findLast(([name]) => name.toLowerCase() === 'content-type')?.[1]
  const type = ownType === undefined ? undefined : { 'Content-Type': ownType }
  const send = (c: Context, value: unknown, code: number, emptyCode: number): Response => {
    if (value === undefined || value === null) return c.body(null, emptyCode as 204)
    // A status that cannot have a body: `@HttpCode(204)` on a handler that returns what its
    // service returned. A `Response` with a body and such a status cannot be made.
    if (BODILESS.has(code)) return c.body(null, code as 204)
    if (typeof value === 'string') return c.text(value, code as 200, type)
    return c.json(value as object, code as 200, type)
  }

  const refuse = (c: Context, message: string, fields: LogFields = {}): never => {
    deps.logger.forRequest(c).error(message, { route: describe(route), ...fields })
    throw new InternalServerErrorException()
  }

  const checked = (
    c: Context,
    result: { value?: unknown; issues?: ReadonlyArray<{ message: string }> },
    code: number,
    emptyCode: number,
  ) => {
    if (result.issues) {
      refuse(c, 'Response does not match the route schema', {
        status: code,
        issues: result.issues.map((issue) => issue.message),
      })
    }
    return send(c, result.value, code, emptyCode)
  }

  /** Passes the value through the schema, when there is one and a value, and sends it. */
  const through = (
    c: Context,
    schema: Schema | undefined,
    value: unknown,
    code: number,
    emptyCode: number,
  ): Response | Promise<Response> => {
    if (validate && schema && value !== undefined && value !== null) {
      const result = checkResponse(schema, value)
      return result instanceof Promise
        ? result.then((resolved) => checked(c, resolved, code, emptyCode))
        : checked(c, result, code, emptyCode)
    }
    return send(c, value, code, emptyCode)
  }

  const finish = (c: Context, value: unknown): Response | Promise<Response> => {
    if (value instanceof Response) return withHeaders(value, headers)
    for (const [name, headerValue] of headers) c.header(name, headerValue)
    if (redirect) return c.redirect(redirect.url, redirect.status as 302)
    if (value instanceof Reply) {
      if (!responses) return through(c, response, value.value, value.status, value.status)
      const schema = responses[value.status]
      const filled = value.value !== undefined && value.value !== null
      if (validate && schema === undefined) {
        refuse(c, `reply(${value.status}): the route's \`responses\` does not declare that status`)
      }
      if (validate && schema === null && filled) {
        refuse(c, `reply(${value.status}) has a value, but \`responses\` declares that status without a body`)
      }
      return through(c, schema ?? undefined, value.value, value.status, value.status)
    }
    if (responses) {
      // A plain value on a route with `responses` has the route's default status.
      const schema = responses[status]
      if (validate && !schema && value !== undefined && value !== null) {
        refuse(
          c,
          `The handler returned a value without reply(), and \`responses\` has no schema for ${status}`,
        )
      }
      return through(c, schema ?? undefined, value, status, emptyStatus)
    }
    return through(c, response, value, status, emptyStatus)
  }
  return finish
}

/**
 * The handler's result as a promise, when it has to be waited for. A thenable that is not a
 * promise counts: a query of Drizzle or Knex is one, and a handler that returns it means its
 * rows, as an `async` handler would get them.
 */
function pendingOf(result: unknown): Promise<unknown> | undefined {
  if (result instanceof Promise) return result
  return typeof result === 'object' &&
    result !== null &&
    typeof (result as { then?: unknown }).then === 'function'
    ? Promise.resolve(result)
    : undefined
}

/** Waits for the handler's result, then runs the route's last step. */
function compileResponder(route: RouteInfo, deps: RouterDeps, endsHere: boolean): Respond {
  const finish =
    route.kind === 'sse'
      ? compileSse(route, deps, describe(route))
      : route.kind === 'view'
        ? compileView(route, deps.views!, deps.logger)
        : compileJson(route, deps)

  if (!endsHere) {
    return (c, result) => {
      const pending = pendingOf(result)
      return pending ? pending.then((value) => finish(c, value)) : finish(c, result)
    }
  }

  // Same, and the request scope ends once the response is built. It costs a lookup per request.
  const { logger } = deps
  const built = (c: Context, response: Response | Promise<Response>): Response | Promise<Response> =>
    response instanceof Promise
      ? response.then(
          (resolved) => settle(c, resolved, undefined, logger),
          (error) => fail(c, error, logger),
        )
      : settle(c, response, undefined, logger)
  // The last step may throw before it returns anything: a result that does not match the
  // response schema, a view that cannot be rendered. The request ends then too.
  const finished = (c: Context, value: unknown): Response | Promise<Response> => {
    let response: Response | Promise<Response>
    try {
      response = finish(c, value)
    } catch (error) {
      return fail(c, error, logger)
    }
    return built(c, response)
  }
  return (c, result) => {
    const pending = pendingOf(result)
    return pending
      ? pending.then(
          (value) => finished(c, value),
          (error) => fail(c, error, logger),
        )
      : finished(c, result)
  }
}

/** Builds the Hono handlers for one route. Everything that can be decided now is decided now. */
export function buildHandlers(
  route: RouteInfo,
  deps: RouterDeps,
  steps: readonly InnerSteps[] = [],
): Handler[] {
  const { container, logger } = deps
  const name = route.handlerName
  // A plain function may be in front of many routes, and of the app. One of this route's own
  // calls it, so that `routeOf(c)` can tell which route it runs for.
  const before = steps.flatMap((step) => step.before ?? [])
  // Something runs between the guards and the handler, so the guards are middleware of their own.
  const around = [
    ...steps.flatMap((step) => step.aroundHandler ?? []),
    // One guard may be on the class and on the method.
    ...[...new Set(route.guards)].flatMap(
      (guard) => SENDER_GUARDS.get(guard)?.around?.(container, route, deps.beforeStop) ?? [],
    ),
  ]
  const apart = around.length > 0
  const inner = apart ? [guardsAsMiddleware(route, container, steps), ...around] : []
  const middleware = [...before, ...route.middleware, ...inner].map((entry) => {
    const compiled = compileMiddleware(entry, container)
    return compiled === entry ? (((c, next) => compiled(c, next)) as MiddlewareHandler) : compiled
  })
  // The request scope ends at the outermost place that hino controls: app middleware, else
  // this route's first middleware, else the handler itself.
  const endsHere = !deps.endsOutside && middleware.length === 0
  if (!deps.endsOutside && middleware.length > 0) middleware[0] = endingRequest(middleware[0]!, logger)

  const guards = apart ? [] : route.guards.map((guard) => compileGuard(guard, container))
  const afterGuards = apart ? [] : afterGuardsOf(steps)
  const afterValidation = steps.flatMap((step) => step.afterValidation ?? [])
  const readInput = compileInput(route.schemas)
  const respond = compileResponder(route, deps, endsHere)
  const resolve = (token: InjectionToken, c: Context) => container.resolve(token, undefined, scopeFor(c))
  const singleton = container.scopeOf(route.controller) === Scope.DEFAULT
  // A stream needs its abort signal before the handler runs, because the handler may read it.
  const open = route.kind === 'sse' ? (c: Context) => deps.streams.prepare(c) : undefined
  const prepare = apart
    ? (c: Context) => {
        open?.(c)
        RAN.add(c)
      }
    : open

  const instead = steps.find((step) => step.call)?.call
  let final: Handler

  const direct = guards.length === 0 && afterGuards.length === 0 && afterValidation.length === 0
  if (singleton && direct && !readInput && !instead) {
    // Fast path: one closure, no promise unless the handler returns one.
    const instance = container.resolve(route.controller) as Handlers
    // The input is always passed. The number of parameters a handler declares does not say
    // whether it reads them: a method that a decorator wrapped, `(...args) => method.apply(this, args)`,
    // declares none. The input reads the request only when a part of it is asked for.
    const invoke = (c: Context): unknown => instance[name]!(new RouteInput(c), c)
    const call = prepare
      ? (c: Context) => {
          prepare(c)
          return invoke(c)
        }
      : invoke
    final = endsHere
      ? (c) => {
          let result: unknown
          try {
            result = call(c)
          } catch (error) {
            return fail(c, error, logger)
          }
          return respond(c, result)
        }
      : (c) => respond(c, call(c))
  } else {
    const fixed = singleton ? (container.resolve(route.controller) as Handlers) : undefined
    final = async (c) => {
      let result: unknown
      try {
        if (guards.length > 0) {
          const context = new ExecutionContext(c, route, resolve)
          for (const guard of guards) {
            if (!(await guard(context))) throw new ForbiddenException()
          }
        }
        for (const step of afterGuards) await step(c)
        const input = readInput ? await readInput(c) : new RouteInput(c)
        for (const step of afterValidation) await step(c, input)
        const instance = fixed ?? (resolve(route.controller, c) as Handlers)
        prepare?.(c)
        result = instead ? await instead(c, input, instance) : instance[name]!(input, c)
      } catch (error) {
        // A guard, the validation or the handler threw before `respond` could end the request.
        const ending = endsHere ? endRequest(c, error, logger) : undefined
        if (ending) await ending
        throw error
      }
      return respond(c, result)
    }
  }

  if (route.kind === 'sse') final = startingStream(deps.streams, final)

  const handlers: Handler[] = [...middleware, final]
  if (route.bodyLimit !== undefined) {
    // In front of the route's own middleware, which may read the body, and after what plugins
    // run first, such as a rate limit. A part of that handler, not a handler more. And behind each
    // middleware of the route: one that unpacks the body puts a longer one in its place.
    const own = route.middleware.length
    for (let index = 0; index <= own; index++) {
      const at = before.length + index
      const place = own === 0 ? 'only' : index === 0 ? 'first' : 'again'
      handlers[at] = behindLimit(route.bodyLimit, handlers[at]!, place)
    }
    // What the plugins run is in front of the limit, and may put a longer body there too.
    if (before.length > 0) handlers[0] = knowing(handlers[0]!)
  }
  return handlers
}
