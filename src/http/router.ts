import type { Context, Handler, MiddlewareHandler } from 'hono'
import type { Container, RequestScope } from '../di/container.js'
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
} from './decorators.js'
import { ForbiddenException, InternalServerErrorException } from './exceptions.js'
import { type CanActivate, ExecutionContext, type GuardFunction, type GuardLike } from './guards.js'
import { checkResponse, compileInput, RouteInput, type RouteSchemas } from './schema.js'

/** One row of the route table. */
export interface RouteInfo {
  readonly method: HttpMethod
  /** Full path, including the app and controller prefixes. */
  readonly path: string
  readonly controller: Class
  readonly handlerName: string | symbol
  // biome-ignore lint/complexity/noBannedTypes: any method
  readonly handler: Function
  readonly schemas: RouteSchemas
  /** Guards that run for this route, in order. Empty for public routes. */
  readonly guards: readonly GuardLike[]
  readonly middleware: readonly MiddlewareHandler[]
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
        public: isPublic,
        status: explicitStatus ?? (definition.method === 'POST' ? 201 : 200),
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

const scopes = new WeakMap<Context, RequestScope>()

/** The request scope of a context, created on first use. */
export function scopeFor(c: Context): RequestScope {
  let scope = scopes.get(c)
  if (!scope) {
    scope = { context: c, instances: new Map() }
    scopes.set(c, scope)
  }
  return scope
}

export interface RouterDeps {
  container: Container
  logger: Logger
  validateResponses: boolean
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

function compileResponder(route: RouteInfo, deps: RouterDeps): Respond {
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

  return (c, result) =>
    result instanceof Promise ? result.then((value) => finish(c, value)) : finish(c, result)
}

/** Builds the Hono handlers for one route. Everything that can be decided now is decided now. */
export function buildHandlers(route: RouteInfo, deps: RouterDeps): Handler[] {
  const { container } = deps
  const name = route.handlerName
  const guards = route.guards.map((guard) => compileGuard(guard, container))
  const readInput = compileInput(route.schemas)
  const respond = compileResponder(route, deps)
  const resolve = (token: InjectionToken, c: Context) => container.resolve(token, undefined, scopeFor(c))
  const singleton = container.scopeOf(route.controller) === Scope.DEFAULT

  type Instance = Record<string | symbol, (input?: RouteInput, c?: Context) => unknown>
  let final: Handler

  if (singleton && guards.length === 0 && !readInput) {
    // Fast path: one closure, no promise unless the handler returns one.
    const instance = container.resolve(route.controller) as Instance
    final =
      route.handler.length === 0
        ? (c) => respond(c, instance[name]!())
        : (c) => respond(c, instance[name]!(new RouteInput(c), c))
  } else {
    const fixed = singleton ? (container.resolve(route.controller) as Instance) : undefined
    final = async (c) => {
      if (guards.length > 0) {
        const context = new ExecutionContext(c, route, resolve)
        for (const guard of guards) {
          if (!(await guard(context))) throw new ForbiddenException()
        }
      }
      const input = readInput ? await readInput(c) : new RouteInput(c)
      const instance = fixed ?? (resolve(route.controller, c) as Instance)
      return respond(c, instance[name]!(input, c))
    }
  }

  return [...route.middleware, final]
}
