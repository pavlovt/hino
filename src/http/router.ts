import type { Context, Handler } from 'hono'
import type { Container } from '../di/container.js'
import { type InjectionToken, Scope } from '../di/tokens.js'
import type { Logger } from '../logger.js'
import { type Class, getClassMeta, getMemberMeta, getMembersWith } from '../metadata.js'
import {
  CONTROLLER,
  CUSTOM,
  GUARDS,
  HEADERS,
  HTTP_CODE,
  type HttpMethod,
  IS_PUBLIC_KEY,
  MIDDLEWARE,
  REDIRECT,
  ROUTES,
  SSE,
} from './decorators.js'
import { ForbiddenException, InternalServerErrorException } from './exceptions.js'
import { type CanActivate, ExecutionContext, type GuardFunction, type GuardLike } from './guards.js'
import { compileMiddleware, endingRequest, type MiddlewareLike } from './middleware.js'
import { endRequest, fail, scopeFor, settle } from './request-scope.js'
import { checkResponse, compileInput, RouteInput, type RouteSchemas } from './schema.js'
import { compileSse, type Streams } from './sse.js'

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
  /** What the route sends: the handler's result as JSON, or a stream of events (`@Sse()`). */
  readonly kind: 'json' | 'sse'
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
}

export function joinPath(...parts: string[]): string {
  const segments = parts.flatMap((part) => part.split('/')).filter((segment) => segment !== '')
  return `/${segments.join('/')}`
}

/** Reads a controller's decorators into route table rows. Creates no instances. */
export function collectRoutes(
  controller: Class,
  settings: { prefix: string; guards: readonly GuardLike[] },
): RouteInfo[] {
  const meta = getClassMeta(controller, CONTROLLER)
  if (!meta) {
    throw new Error(
      `hino: ${controller.name} is listed in \`controllers\` but has no @Controller() decorator.`,
    )
  }
  const classGuards = getClassMeta(controller, GUARDS) ?? []
  const classMiddleware = getClassMeta(controller, MIDDLEWARE) ?? []
  const classCustom = getClassMeta(controller, CUSTOM)
  const routes: RouteInfo[] = []

  for (const [name, definitions] of getMembersWith(controller, ROUTES)) {
    const handler = controller.prototype[name]
    const metadata = new Map([...(classCustom ?? []), ...(getMemberMeta(controller, name, CUSTOM) ?? [])])
    const isPublic = metadata.get(IS_PUBLIC_KEY) === true
    const explicitStatus = getMemberMeta(controller, name, HTTP_CODE)
    const kind = getMemberMeta(controller, name, SSE) ? 'sse' : 'json'
    const guards = isPublic
      ? []
      : [...settings.guards, ...classGuards, ...(getMemberMeta(controller, name, GUARDS) ?? [])]

    for (const definition of definitions) {
      routes.push({
        method: definition.method,
        path: joinPath(settings.prefix, meta.prefix, definition.path),
        controller,
        handlerName: name,
        handler,
        schemas: definition.schemas,
        guards,
        middleware: [...classMiddleware, ...(getMemberMeta(controller, name, MIDDLEWARE) ?? [])],
        kind,
        public: isPublic,
        // A stream has begun by the time its status is sent, so a POST that streams is a 200.
        status: kind === 'sse' ? 200 : (explicitStatus ?? (definition.method === 'POST' ? 201 : 200)),
        emptyStatus: explicitStatus ?? 204,
        headers: getMemberMeta(controller, name, HEADERS) ?? [],
        redirect: getMemberMeta(controller, name, REDIRECT),
        metadata,
      })
    }
  }
  return routes
}

const describe = (route: RouteInfo) =>
  `${route.method} ${route.path} (${route.controller.name}.${String(route.handlerName)})`

export function assertUniqueRoutes(routes: readonly RouteInfo[]): void {
  const seen = new Map<string, RouteInfo>()
  for (const route of routes) {
    const key = `${route.method} ${route.path}`
    const first = seen.get(key)
    if (first) throw new Error(`hino: duplicate route ${describe(first)} and ${describe(route)}.`)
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

export interface RouterDeps {
  container: Container
  logger: Logger
  validateResponses: boolean
  /** True when app middleware ends the request scope, so no route has to. */
  endsOutside: boolean
  streams: Streams
  /** The app's error renderer. */
  renderError: (error: unknown, c: Context) => Response
}

function compileGuard(guard: GuardLike, container: Container): GuardFunction {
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

/** The last step of a JSON route: turns the handler's result into a response. */
function compileJson(route: RouteInfo, deps: RouterDeps): Respond {
  const { status, emptyStatus, headers, redirect } = route
  const schema = deps.validateResponses ? route.schemas.response : undefined

  const send = (c: Context, value: unknown): Response => {
    if (value === undefined || value === null) return c.body(null, emptyStatus as 204)
    if (typeof value === 'string') return c.text(value, status as 200)
    return c.json(value as object, status as 200)
  }

  const checked = (c: Context, result: { value?: unknown; issues?: ReadonlyArray<{ message: string }> }) => {
    if (result.issues) {
      deps.logger.error('Response does not match the route schema', {
        route: describe(route),
        issues: result.issues.map((issue) => issue.message),
      })
      throw new InternalServerErrorException()
    }
    return send(c, result.value)
  }

  const finish = (c: Context, value: unknown): Response | Promise<Response> => {
    if (value instanceof Response) return value
    for (const [name, headerValue] of headers) c.header(name, headerValue)
    if (redirect) return c.redirect(redirect.url, redirect.status as 302)
    if (schema && value !== undefined && value !== null) {
      const result = checkResponse(schema, value)
      return result instanceof Promise ? result.then((resolved) => checked(c, resolved)) : checked(c, result)
    }
    return send(c, value)
  }
  return finish
}

/** Waits for the handler's result, then runs the route's last step. */
function compileResponder(route: RouteInfo, deps: RouterDeps, endsHere: boolean): Respond {
  const finish = route.kind === 'sse' ? compileSse(route, deps, describe(route)) : compileJson(route, deps)

  if (!endsHere) {
    return (c, result) =>
      result instanceof Promise ? result.then((value) => finish(c, value)) : finish(c, result)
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
  return (c, result) =>
    result instanceof Promise
      ? result.then(
          (value) => built(c, finish(c, value)),
          (error) => fail(c, error, logger),
        )
      : built(c, finish(c, result))
}

/** Builds the Hono handlers for one route. Everything that can be decided now is decided now. */
export function buildHandlers(route: RouteInfo, deps: RouterDeps): Handler[] {
  const { container, logger } = deps
  const name = route.handlerName
  const middleware = route.middleware.map((entry) => compileMiddleware(entry, container))
  // The request scope ends at the outermost place that hino controls: app middleware, else
  // this route's first middleware, else the handler itself.
  const endsHere = !deps.endsOutside && middleware.length === 0
  if (!deps.endsOutside && middleware.length > 0) middleware[0] = endingRequest(middleware[0]!, logger)

  const guards = route.guards.map((guard) => compileGuard(guard, container))
  const readInput = compileInput(route.schemas)
  const respond = compileResponder(route, deps, endsHere)
  const resolve = (token: InjectionToken, c: Context) => container.resolve(token, undefined, scopeFor(c))
  const singleton = container.scopeOf(route.controller) === Scope.DEFAULT
  // A stream needs its abort signal before the handler runs, because the handler may read it.
  const prepare = route.kind === 'sse' ? (c: Context) => deps.streams.prepare(c) : undefined

  type Instance = Record<string | symbol, (input?: RouteInput, c?: Context) => unknown>
  let final: Handler

  if (singleton && guards.length === 0 && !readInput) {
    // Fast path: one closure, no promise unless the handler returns one.
    const instance = container.resolve(route.controller) as Instance
    const invoke: (c: Context) => unknown =
      route.handler.length === 0 ? () => instance[name]!() : (c) => instance[name]!(new RouteInput(c), c)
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
    const fixed = singleton ? (container.resolve(route.controller) as Instance) : undefined
    final = async (c) => {
      let result: unknown
      try {
        if (guards.length > 0) {
          const context = new ExecutionContext(c, route, resolve)
          for (const guard of guards) {
            if (!(await guard(context))) throw new ForbiddenException()
          }
        }
        const input = readInput ? await readInput(c) : new RouteInput(c)
        const instance = fixed ?? (resolve(route.controller, c) as Instance)
        prepare?.(c)
        result = instance[name]!(input, c)
      } catch (error) {
        // A guard, the validation or the handler threw before `respond` could end the request.
        const ending = endsHere ? endRequest(c, error, logger) : undefined
        if (ending) await ending
        throw error
      }
      return respond(c, result)
    }
  }

  return [...middleware, final]
}
