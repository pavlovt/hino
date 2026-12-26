// A request that Hino makes for one route, as a call of a tool does. Which route answers a request
// is otherwise a matter of its path and headers, and both hold what the caller of the tool wrote.
import type { Context } from 'hono'
import { findTargetHandler } from 'hono/utils/handler'
import type { App } from '../app.js'
import { NotFoundException } from './exceptions.js'
import { ROUTE_OF, type RouteInfo } from './router.js'

/** A request on its way to the one route it was made for. */
export interface Pin {
  readonly app: App
  readonly route: RouteInfo
  readonly request: Request
  /** The path of the request, as Hono reads it. */
  readonly path: string
  /** The segments of the route's path that the request has. */
  readonly declared: readonly string[]
  /**
   * `entered`: the route has it, and what its handlers ask of the app is their own business.
   * `over`: it was answered without the route, by a timeout for example.
   */
  state: 'on its way' | 'entered' | 'over'
  /** What else of the app it was sent to on its way. That did not run. */
  refused?: string
}

/** Set by `hinojs/mcp`, which has the async context that the core does without. */
let current: (() => Pin | undefined) | undefined
export function readPinsWith(read: () => Pin | undefined): void {
  current = read
}

// For code in front of the route that has lost the async context.
const byRequest = new WeakMap<Request, Pin>()
export const pinRequest = (pin: Pin): void => void byRequest.set(pin.request, pin)

/** The pin of a request that has not entered its route. Another app in the process has no part in it. */
function pinOf(app: App, request: Request, path: string): Pin | undefined {
  const pin = current && (current() ?? byRequest.get(request))
  if (pin?.app !== app || pin.state === 'entered') return undefined
  // Once it is over, what was left running may ask for anything but the path of the call.
  return pin.state === 'over' && pin.path !== path ? undefined : pin
}

/** The version of a request that has entered its route, for the handlers that come after the first. */
const enteredAs = new WeakMap<Context, RouteInfo>()

/** In front of a route's handlers. A request that was made for another route goes no further. */
export function enter(app: App, route: RouteInfo, c: Context): void {
  if (!current) return
  const pin = pinOf(app, c.req.raw, c.req.path)
  if (!pin) return
  if (pin.state === 'over' || pin.route !== route) {
    pin.refused = `${route.method} ${route.path}`
    throw new NotFoundException()
  }
  pin.state = 'entered'
  enteredAs.set(c, route)
}

/** The version a request asks for: that of its route when it was made for one. */
export const versionOf =
  (app: App, read: (c: Context) => string | undefined) =>
  (c: Context): string | undefined => {
    if (!current) return read(c)
    const route = enteredAs.get(c) ?? pinOf(app, c.req.raw, c.req.path)?.route
    return route ? route.version : read(c)
  }

const GATED = new WeakSet<App>()

/**
 * Has the app refuse a further request that is made in front of the route of a call, by middleware,
 * unless it leads to that route: a plain Hono handler would run, as it has no {@link enter}. Hono
 * reads `fetch` for each request, `app.request()` and `methodOverride()` do too. Only an app with
 * tools gets this.
 */
export function gate(app: App): void {
  if (GATED.has(app)) return
  GATED.add(app)
  const { hono } = app
  const pass = hono.fetch
  hono.fetch = (request, env, ...rest) => {
    const path = hono.getPath(request, { env: env as object })
    const pin = pinOf(app, request, path)
    if (pin && (pin.state === 'over' || pin.request !== request)) {
      const other = pin.state === 'over' ? path : obstacle(app, pin.route, request, pin.declared, env)
      if (other !== undefined) {
        pin.refused = other ?? `${request.method} ${path}`
        const problem = { type: 'about:blank', title: 'Not Found', status: 404 }
        return Response.json(problem, {
          status: 404,
          headers: { 'content-type': 'application/problem+json' },
        })
      }
    }
    return pass(request, env, ...rest)
  }
}

/** The parts of a path as it was declared, each with its `/`. A pattern in braces may have one too. */
export const segmentsOf = (path: string): string[] =>
  path.match(/\/(?:\{(?:[^{}]|\{[^{}]*\})*\}|[^/{])*/g) ?? []

/**
 * Whether `pattern` has a text where the route has a parameter, so that it was the argument which
 * brought the request there: `/users/export` or `/users/internal/*` for `/users/:id`.
 */
const namesArgument = (pattern: string, route: readonly string[]): boolean =>
  segmentsOf(pattern).some(
    (part, index) => part !== '/*' && !part.startsWith('/:') && route[index]?.startsWith('/:'),
  )

const SAFE = new Set(['GET', 'HEAD', 'QUERY'])

/**
 * Looks at what the app has in front of the route, before anything of it runs. `declared` are the
 * segments of the route's path that the request has. Returns `undefined` when the way is free,
 * the path of what is in it, or `null` when the arguments do not make a path of the route.
 *
 * Another route is in the way, and a plain Hono handler that takes the context alone. A function
 * that takes `next` too may be middleware or answer by itself, which Hono does not tell. It runs,
 * and an answer of its own does not count. Except where an argument has led to a path of its own
 * and the method is one that changes something: what that does could not be undone.
 */
export function obstacle(
  app: App,
  route: RouteInfo,
  request: Request,
  declared: readonly string[],
  env: unknown,
): string | null | undefined {
  const { hono, versioning } = app
  const path = hono.getPath(request, { env: env as object })
  // As Hono does it: a HEAD is answered by the route of GET.
  const [matched] = hono.router.match(request.method === 'HEAD' ? 'GET' : request.method, path)
  for (const [[handler, registered]] of matched) {
    const target = findTargetHandler(handler) as Function
    const it = registered.method === 'ALL' ? registered.path : `${registered.method} ${registered.path}`
    const owner = ROUTE_OF.get(target)
    if (owner === route) return undefined
    if (owner) {
      // A route of another version lets the request pass: see `versionOf`.
      const passes =
        versioning !== undefined &&
        versioning.type !== 'path' &&
        owner.version !== undefined &&
        owner.version !== route.version &&
        app.routes().includes(owner)
      if (passes) continue
      return it
    }
    // One without any parameter may be `(...args) => …` around middleware when it stands for
    // every method.
    if (target.length === 1 || (target.length === 0 && registered.method !== 'ALL')) return it
    if (!SAFE.has(request.method) && namesArgument(registered.path, declared)) return it
  }
  return null
}
