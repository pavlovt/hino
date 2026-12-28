import { type Context, Hono, type MiddlewareHandler, type Next } from 'hono'
import { matchedRoutes } from 'hono/route'
import { invocation, onePerInvocation } from './background.js'
import type { Backlog } from './backlog.js'
import { Container, type Provider } from './di/container.js'
import { type InjectionToken, Scope } from './di/tokens.js'
import { forLog } from './error-for-log.js'
import { checkBodyLimit, DEFAULT_BODY_LIMIT, knowing, knowRequest, overLimit } from './http/body-limit.js'
import { arrive, compileTrust, type TrustProxy } from './http/client-address.js'
import { CONTROLLER } from './http/decorators.js'
import {
  type ErrorMapper,
  type ProblemDetails,
  type ProblemRenderer,
  renderError,
  resolveError,
  sendProblem,
} from './http/exceptions.js'
import type { GuardLike } from './http/guards.js'
import { assertNotTakenOff, SENDER_GUARDS } from './http/guards.js'
import { compileMiddleware, endingRequest, type MiddlewareLike } from './http/middleware.js'
import { enter, versionOf } from './http/pinned.js'
import { fail, renderFailure, scopeFor, settle, whenRequestEnds } from './http/request-scope.js'
import {
  assertGuarded,
  assertOnRoutes,
  assertPlugins,
  assertRolesRead,
  assertUniqueRoutes,
  buildHandlers,
  bySpecificity,
  claimHandlers,
  collectRoutes,
  controllerPlaces,
  guardsAsMiddleware,
  type InnerRoute,
  type InnerSteps,
  inFrontOf,
  joinPath,
  matchKey,
  offRoute,
  onlyForVersion,
  placeRoute,
  ROUTE_OF,
  type RouteInfo,
  type RouteSteps,
  UNCOVERED,
  uncovered,
  type Versioning,
  versionReader,
  versionsFirst,
} from './http/router.js'
import { type SocketsHost, sentStatus } from './http/socket.js'
import { Streams } from './http/sse.js'
import { checkViews, renderErrorView, VIEW_RENDERER } from './http/view.js'
import {
  ConsoleLogger,
  type LogFields,
  Logger,
  type LoggerLike,
  SilentLogger,
  toLogger,
  withFields,
} from './logger.js'
import { type Class, getClassMeta } from './metadata.js'
import { type Platform, startOnDemand } from './on-demand.js'
import { type AroundWork, runInside } from './work.js'

/** Implement on a provider to run code once the whole application is built. */
export interface OnApplicationBootstrap {
  onApplicationBootstrap(): void | Promise<void>
}

/** Implement on a provider to release resources. Called in reverse creation order. */
export interface OnApplicationShutdown {
  onApplicationShutdown(signal?: string): void | Promise<void>
}

/**
 * Implement on a provider to take part in the health endpoint. Throw or return `false` when
 * unhealthy. What it throws is logged and not sent; an object it returns is sent as `detail`.
 */
export interface HealthIndicator {
  checkHealth(): unknown | Promise<unknown>
}

/** Extends an application: schedules, queues, OpenAPI. The core does not import plugins. */
export interface Plugin {
  name: string
  /**
   * Providers the plugin adds. The app's own `providers` can override them. Two plugins that
   * provide the same token stop the boot, unless both add to a list with `multi: true`.
   */
  providers?: Provider[]
  /**
   * Controllers the plugin adds. They are part of the app like its own: they get the prefix,
   * the app's guards and versioning, and they are in `app.routes()`.
   */
  controllers?: Class[]
  /**
   * Middleware the plugin needs for every request: Hono middleware, or classes with
   * `use(c, next)`. It runs after the app's own `middleware`, in the order of `plugins`, and
   * before a route's `@Use()` middleware and its guards. An entry that the app lists in its
   * own `middleware` runs where the app put it, and only once.
   */
  middleware?: MiddlewareLike[]
  /**
   * Plain Hono routers the plugin brings, mounted like the app's own `mount`, after them:
   * under the app's prefix, behind guards or `public`, and in `app.mounts()`.
   */
  mount?: Mount[]
  /**
   * Turns the errors the plugin knows into HTTP errors. Asked after the app's own `mapError`,
   * in the order of `plugins`.
   */
  mapError?: ErrorMapper | ErrorMapper[]
  /**
   * Asked once for each route at boot, before anything is created: what the plugin runs for the
   * route's requests, in front of its middleware and guards or behind its guards. Return
   * nothing for a route the plugin leaves alone. It is asked for a mounted router too, and with
   * `guardUnknownPaths` for each place whose guards are asked there: such a row has the method
   * `ALL` and a `handlerName` in parentheses, `(mounted router)` or `(no route)`.
   */
  route?(route: RouteInfo, app: App): RouteSteps | undefined
  /**
   * The plugin calls `clientAddress()`: the app then notes the other end of the connection when
   * a request arrives, since a client that has gone has no address any more.
   */
  readsAddress?: boolean
  /**
   * Runs around every request, outside the access log and all middleware, the app's own too.
   * Call `next()` once. Everything Hino does for the request is inside, `onRequestEnd` included,
   * but for an `@Sse()` stream, which goes on after `next()`: {@link App.whenRequestEnds} says
   * when that is over. It watches and does not answer: when it fails, or does not call `next()`,
   * that is logged and the request goes on without it. What answers belongs in `middleware`.
   */
  aroundRequest?(c: Context, next: Next, app: App): void | Promise<void>
  /**
   * Runs around each piece of work outside a request: storing a job, a consumer, a scheduled
   * job, a listener. See {@link Work}.
   */
  aroundWork?: AroundWork
  /**
   * Asked for each line that the app's logger writes, when it is written: fields to add to it.
   * Fields given with the line win. `inject(Logger)` is then a `Logger` around the app's own.
   */
  logFields?(): LogFields | undefined
  /** Runs once all singletons exist and routes are registered, before bootstrap hooks. */
  setup?(app: App): void | Promise<void>
  /** Runs after bootstrap hooks: start timers and consumers here. Not called with `serve: false`. */
  start?(app: App): void | Promise<void>
  /**
   * Runs in the place of `start` with `serve: 'on-demand'`, where no timer outlives the request that
   * set it and no consumer waits. Throw when the app counts on one, and warn with `app.logger` of what works
   * less well. A plugin that has a `start` and not this is named in a warning.
   */
  startOnDemand?(app: App): void | Promise<void>
  /**
   * Runs when the app closes, once its open streams and sockets have ended and before the shutdown hooks:
   * stop taking new work here. Also called when the boot failed, whether or not `setup` and
   * `start` ran.
   */
  stop?(app: App): void | Promise<void>
}

export interface AppOptions {
  controllers?: Class[]
  /** Values, factories, replacements, and classes that must exist even if nothing injects them. */
  providers?: Provider[]
  /** Guards for every route that is not `@Public()`. */
  guards?: GuardLike[]
  /** Middleware for every request: Hono middleware, or classes with `use(c, next)`. */
  middleware?: MiddlewareLike[]
  /**
   * Turns errors of your own into HTTP errors, in one place. See {@link ErrorMapper}. With an
   * array, each is asked in turn and the first that returns something wins; the plugins'
   * mappers are asked after these.
   */
  mapError?: ErrorMapper | ErrorMapper[]
  /**
   * Gives the errors Hino answers the application's own shape in place of
   * `application/problem+json`. See {@link ProblemRenderer}.
   */
  renderProblem?: ProblemRenderer
  plugins?: Plugin[]
  /**
   * `false` for a process that does not serve the app, such as a task or a script: the plugins'
   * `start` is not called, so no job is consumed, no schedule runs, the outbox does not send and
   * nothing is heard from other instances. Adding jobs, `emit`, `broadcast` and writing to the
   * outbox work. `listen()` refuses such an app. `runTask()` of `hinojs/tasks` sets it.
   *
   * `'on-demand'` for a platform that runs the app only while it calls it, with a request or an event:
   * `createWorker()` of `hinojs/cloudflare` sets it. The plugins' `startOnDemand` is called in the
   * place of `start`: what needs a process that stays, such as `@Interval()`, stops the boot.
   */
  serve?: boolean | 'on-demand'
  /** Path prefix for all controller routes. */
  prefix?: string
  /**
   * Register onto an existing Hono instance instead of a new one. Its `onError` and `notFound` are
   * replaced by Hino's: to change an answer, use `mapError` or `renderProblem`.
   */
  hono?: Hono<any, any, any>
  /**
   * Defaults to a JSON console logger. `false` turns logging off. Any object with `debug`,
   * `info`, `warn` and `error` works; `inject(Logger)` then returns a `Logger` around it.
   */
  logger?: LoggerLike | false
  /**
   * Fail at boot when a route has neither a guard nor `@Public()`. The same holds for a
   * router in `mount`: it needs `guards`, the app's `guards`, or `public: true`. And for a field of a
   * `@Resolver()` class, where the endpoint of `hinojs/graphql` is `public: true`.
   */
  requireGuards?: boolean
  /**
   * Plain Hono routers that Hino mounts, each under its path and behind guards: for routes
   * that are not controllers, such as the handler of an auth library. See {@link Mount}.
   */
  mount?: Mount[]
  /**
   * Asks the guards before a path that has no route is answered with `404`: under a
   * controller's prefix its guards and the app's, anywhere else under the app's `prefix` the
   * app's `guards`. So a caller who may not use a part of the API gets `401` or `403` for
   * every path under it, and does not learn from the answers which routes exist.
   */
  guardUnknownPaths?: boolean
  /**
   * The proxies in front of the app, for {@link clientAddress}: how many there are, or a list
   * of their addresses and CIDR ranges. `X-Forwarded-For` is read only past these. Default:
   * none, and the header is ignored, because anyone can send it. An instance given in `hono`
   * must not have routes or middleware yet: they would run before the proxies are known.
   */
  trustProxy?: TrustProxy
  /** Pass results through the route's `response` schema. Default `true`. */
  validateResponses?: boolean
  /**
   * The largest request body in bytes for routes that take one (`POST`, `PUT`, `PATCH`,
   * `DELETE`, `OPTIONS`, `@All`, and any with a `body` schema). A larger body is answered with `413`. `@BodyLimit()` on a controller
   * or a route wins. Default 1 MiB; `false` for none. It covers the routes of controllers, not
   * the routers in `mount` or plain Hono routes, which have limits of their own.
   */
  bodyLimit?: number | false
  /**
   * Turns API versions on: `@Controller({ path, version })` and `@Version()` say which version
   * a route is, and this says where a request names the one it wants.
   */
  versioning?: Versioning
  /**
   * Adds a health endpoint that asks every provider with `checkHealth()`. `true` uses
   * `/health`, `{ path }` another path. `{ live, ready }` adds two endpoints in its place: see
   * {@link HealthOptions}.
   */
  health?: boolean | HealthOptions
  /**
   * Logs one line for each request when it has been answered: method, path, status and
   * duration in milliseconds, with the request id when `requestId()` of `hono/request-id` is
   * in the app's middleware. `skip` leaves requests out, for example health probes.
   */
  accessLog?: boolean | { skip?: (c: Context) => boolean }
  /**
   * Milliseconds an open `@Sse()` stream gets to finish once the app starts to close, before
   * it is ended, and a WebSocket to answer the close. Also how long the end of a request waits for the
   * handler of a stream that was cut, for example because its client left. Default 2000.
   */
  streamGrace?: number
}

/** A plain Hono router for {@link AppOptions.mount}. */
export interface Mount {
  /** Where its routes go, under the app's `prefix`. */
  path: string
  /**
   * The router, or a function that returns it. The function runs once at boot, when the
   * singletons exist, and can `inject()`: for a router that is made from a provider, such as
   * the database.
   */
  router: Hono<any, any, any> | (() => Hono<any, any, any> | Promise<Hono<any, any, any>>)
  /** Guards in front of every route of the router, after the app's `guards`. */
  guards?: GuardLike[]
  /** The router is open, or checks access itself: no guard runs, the app's included. */
  public?: boolean
}

/** @internal What a plugin of Hino's own may mount besides: not public, since one plugin needs each. */
export interface InnerMount extends Mount {
  /**
   * The router answers a `GET` of `path` and nothing below it, and `path` is not under the app's prefix.
   * The guards run in front of that one path, and of `files`: what the page there loads from the app.
   * Another route serves those, so they are not in `app.mounts()`.
   */
  readonly exact?: { readonly files: readonly string[] }
  /**
   * The router answers `path` and nothing below it, so what is in front of it runs at that one path, for
   * every method. `before` is the first of that, ahead of what the plugins run there and of the guards.
   */
  readonly endpoint?: { readonly before: MiddlewareHandler }
}

/** A mounted router as `app.mounts()` lists it. */
export interface MountInfo {
  /** Full path, with the app's prefix. The document and the page of `hinojs/openapi` have none. */
  readonly path: string
  readonly public: boolean
  /** The guards that run in front of it, the app's first. Empty when it is public. */
  readonly guards: readonly GuardLike[]
  /** Its routes, with their full paths. Its own middleware is left out. */
  readonly routes: ReadonlyArray<{ readonly method: string; readonly path: string }>
}

/** What `ExecutionContext.getClass()` is for a guard in front of a mounted router or of no controller. */
class NoController {}

export interface HealthOptions {
  /** Path of the single endpoint that runs every check. Default `health`. */
  path?: string
  /**
   * Liveness: answers `200` while the process can answer at all, and runs no check. `true`
   * uses `/health/live`. An orchestrator restarts the process when this fails.
   */
  live?: string | boolean
  /**
   * Readiness: runs every `checkHealth()`, and answers `503` when one fails and from the
   * moment the app starts to close. `true` uses `/health/ready`. A load balancer stops
   * sending requests when this fails.
   */
  ready?: string | boolean
  /**
   * Milliseconds a `checkHealth()` may take. One that takes longer is down, so that a store
   * that does not answer cannot keep the endpoint from answering. Default 5000.
   */
  timeout?: number
}

/** The `aroundWork` of every plugin as one, the first plugin outermost. */
function combineAround(plugins: readonly Plugin[], logger: Logger): AroundWork | undefined {
  const around = plugins.filter((plugin) => plugin.aroundWork)
  if (around.length === 0) return undefined
  return (work, run) =>
    around.reduceRight(
      (inner, plugin) => () =>
        runInside(
          `Plugin ${plugin.name}: aroundWork`,
          logger,
          (once) => plugin.aroundWork!(work, once),
          inner,
        ),
      run,
    )()
}

type Hooks = Partial<OnApplicationBootstrap & OnApplicationShutdown & HealthIndicator>

function nameOf(instance: object): string {
  return instance.constructor?.name || 'anonymous'
}

/** For so many milliseconds the result of the health checks is given again on Cloudflare Workers. */
const HEALTH_KEPT = 1_000

export class App {
  /** The underlying Hono application. Mount it, export it, or add plain Hono routes to it. */
  readonly hono: Hono<any, any, any>
  readonly container: Container
  readonly logger: Logger
  readonly #plugins: readonly Plugin[]
  /** @internal The open streams of the app: `hinojs/graphql` adds its subscriptions. */
  readonly _streams: Streams
  readonly #streamGrace: number
  /** The app's `versioning` option: where a request names the API version it wants. */
  readonly versioning: Versioning | undefined
  /** @internal What the plugins run around work outside a request, or `undefined` when none does. */
  readonly _aroundWork: AroundWork | undefined
  /** @internal What waits outside of the process, while the app serves. Only `otel()` reads it. */
  readonly _backlogs = new Set<Backlog>()
  /** @internal Set by `createApp` before any plugin runs. */
  _serving = true
  /** @internal Set by `createApp` before any plugin runs. */
  _onDemand = false
  /** @internal The app's `requireGuards` option. Set by `createApp` before any plugin runs. */
  _requireGuards = false
  /** @internal The `@Resolver()` classes: `hinojs/graphql` adds them while its router is made. */
  readonly _fieldClasses = new Set<Class>()
  /** @internal What the platform of an on-demand app can do. Set by its plugin in `setup`. */
  _platform: Platform | undefined
  /**
   * @internal The `@Cron()` jobs: set by the `schedule()` plugin in `setup`. Here, so that the entry for
   * Cloudflare does not import the scheduler, which a Worker without jobs would carry too.
   */
  _crons: (() => Array<{ name: string; expression: string; timezone: string | undefined }>) | undefined
  /** @internal A drain, a plugin's `stop` or a shutdown hook failed. `close()` only logs it. */
  _closeFailed = false
  /** @internal The sockets of the app: set by the `sockets()` plugin when a route has one. */
  _sockets: SocketsHost | undefined
  /** @internal The paths under which `guardUnknownPaths` asks guards, before a plugin's `setup` runs. */
  _guardedPlaces: ReadonlyArray<readonly [place: string, pattern: string]> = []
  /** @internal The mounted routers whose guards cover their own path and nothing below it. */
  readonly _exactMounts = new WeakSet<MountInfo>()
  /** @internal The app's `validateResponses` option. */
  _validateResponses = true
  /** @internal What an error comes to, with the app's `mapError`. Set before the routes are registered. */
  _resolveError: (error: unknown, c: Context, logger: Logger) => ReturnType<typeof resolveError>
  readonly #readVersion: ((c: Context) => string | undefined) | undefined
  #routes: readonly RouteInfo[] = []
  #mounts: readonly MountInfo[] = []
  readonly #own = new WeakSet<object>()
  #closing: Promise<void> | undefined
  readonly #drains: Array<() => Promise<void>> = []
  #shuttingDown = false
  #healthTimeout = 5_000
  /** For each invocation its own: one that is ended in the middle would leave the others waiting for ever. */
  readonly #checks = onePerInvocation<{ running?: ReturnType<App['health']> | undefined }>(() => ({}))
  /** The last result, where each invocation has its own checks. */
  #checked: { at: number; result: Awaited<ReturnType<App['health']>> } | undefined
  #stepsAt: (path: string) => MiddlewareHandler[] = () => []
  readonly #claims: Array<(cls: Class) => string | undefined> = []

  /** @internal Use {@link createApp}. */
  constructor(
    hono: Hono<any, any, any>,
    container: Container,
    logger: Logger,
    plugins: readonly Plugin[],
    streams: Streams,
    streamGrace: number,
    versioning?: Versioning,
  ) {
    this.versioning = versioning
    this.#readVersion = versioning && versionReader(versioning)
    this._aroundWork = combineAround(plugins, logger)
    this._resolveError = (error, c, log) => resolveError(error, c, log)
    this.hono = hono
    this.container = container
    this.logger = logger
    this.#plugins = plugins
    this._streams = streams
    this.#streamGrace = streamGrace
  }

  /** Same as `app.hono.fetch`; bound, so it can be passed around. */
  readonly fetch = (request: Request, env?: unknown, executionCtx?: unknown): Response | Promise<Response> =>
    this.hono.fetch(request, env as never, executionCtx as never)

  /** Same as `app.hono.request`: sends a request without a server. Handy in tests. */
  request(input: string | Request | URL, init?: RequestInit, env?: unknown): Response | Promise<Response> {
    return this.hono.request(input, init, env as never)
  }

  /** The route table. */
  routes(): readonly RouteInfo[] {
    return this.#routes
  }

  /** The routers of the `mount` option, with the guards in front of each. */
  mounts(): readonly MountInfo[] {
    return this.#mounts
  }

  /**
   * What is on `app.hono` and not Hino's: routes and middleware added to the Hono instance by
   * hand or by a plugin, before or after `createApp`. `requireGuards` does not see them and no
   * guard runs for them, so they answer for their own access. Middleware is listed with the
   * method `ALL`. For a test that lists what is allowed to be there.
   */
  plainRoutes(): ReadonlyArray<{ readonly method: string; readonly path: string }> {
    const seen = new Set<string>()
    const plain: Array<{ method: string; path: string }> = []
    for (const route of this.hono.routes) {
      const key = `${route.method} ${route.path}`
      if (this.#own.has(route) || seen.has(key)) continue
      seen.add(key)
      plain.push({ method: route.method, path: route.path })
    }
    return plain
  }

  /**
   * The pattern of the route that a request is for, such as `/users/:id`, or `undefined` when
   * it has none. Unlike `routeOf(c)` it can be asked anywhere, also before the route is
   * reached, and it knows plain Hono routes and mounted routers. A plain route whose path has a
   * `*`, such as one for static files, counts only when nothing else matches, and one for every
   * method not at all: Hono does not tell it from middleware.
   */
  routePattern(c: Context): string | undefined {
    let wildcard: string | undefined
    for (const { handler, method, path } of matchedRoutes(c)) {
      const route = ROUTE_OF.get(handler)
      if (route ? this.#asksFor(route, c) : !path.includes('*')) return path
      // Of several the longest, which is the most specific.
      if (!route && method !== 'ALL' && path.length > (wildcard?.length ?? 0)) wildcard = path
    }
    return wildcard
  }

  /**
   * Calls `done` when the request is over: at once, or for an `@Sse()` route when its stream has
   * ended. `error` is what made the stream fail. Call it once `next()` has resolved: until then
   * nobody knows whether the route answers with a stream. What `done` throws is logged.
   */
  whenRequestEnds(c: Context, done: (error?: unknown) => void | Promise<void>): void {
    whenRequestEnds(c, done, this.logger)
  }

  /** With a version in a header, several routes match one path, and each answers for its own. */
  #asksFor({ version }: RouteInfo, c: Context): boolean {
    return !this.#readVersion || version === undefined || version === this.#readVersion(c)
  }

  /** False when the app was made with `serve: false`: nothing of it starts by itself. */
  get serving(): boolean {
    return this._serving
  }

  /**
   * True when the app was made with `serve: 'on-demand'`: it serves, and runs only while the platform calls
   * it, so no timer and no consumer of its own does anything in between.
   */
  get onDemand(): boolean {
    return this._onDemand
  }

  /** Returns a singleton or transient provider. */
  get<T>(token: InjectionToken<T>): T {
    return this.container.resolve(token)
  }

  /** What every `multi: true` provider of a token gives, in registration order. */
  getAll<T>(token: InjectionToken<T>): T[] {
    return this.container.resolveAll(token)
  }

  /** Returns a provider for one request; this is how request-scoped providers are reached from a handler. */
  resolve<T>(token: InjectionToken<T>, c: Context): T {
    return this.container.resolve(token, undefined, scopeFor(c))
  }

  /** Singleton instances in creation order. */
  instances(): readonly unknown[] {
    return this.container.instances()
  }

  /**
   * Ends open `@Sse()` streams: their `input.signal` aborts at once, and a stream that is still
   * open after `streamGrace` is closed. New streams are refused with a 503. `close()` and
   * `listen()` call it; call it yourself when you serve the app another way and stop the server
   * before you close the app.
   */
  endStreams(): Promise<void> {
    return this._streams.end()
  }

  /**
   * Ends open WebSockets: each is closed with 1001, and one that is still open after
   * `streamGrace` is cut. New ones are refused with a 503. `close()` and `listen()` call it, as
   * they do {@link endStreams}. Without the `sockets()` plugin of `hinojs/ws` it does nothing.
   */
  endSockets(): Promise<void> {
    return this._sockets?.end(this.#streamGrace) ?? Promise.resolve()
  }

  /** Whether the app has started to close. */
  get closing(): boolean {
    return this.#shuttingDown
  }

  /**
   * Says that the app is about to close, without closing anything: from now on the readiness
   * endpoint answers `503`. `close()` and `listen()` call it; call it yourself when you serve
   * the app another way and want the load balancer to stop sending requests before you stop
   * the server.
   */
  beginShutdown(): void {
    this.#shuttingDown = true
  }

  /**
   * Ends open streams and sockets, waits up to five seconds for `@Idempotent()` requests, webhooks
   * with `once` and
   * handlers of socket messages that still run and for messages of the outbox that are on their
   * way, stops plugins, then calls `onApplicationShutdown`
   * in reverse creation order. Safe to call twice.
   */
  close(signal?: string): Promise<void> {
    this.#closing ??= this.#close(signal)
    return this.#closing
  }

  async #close(signal?: string): Promise<void> {
    this.#shuttingDown = true
    // At once, for all have a time of their own, and the app has one for everything.
    const waits = [...this.#drains, () => this.endStreams(), () => this.endSockets()]
    const waited = waits.map(async (drain) => {
      try {
        await drain()
      } catch (error) {
        this._closeFailed = true
        this.logger.error('Waiting for running requests failed', { error: forLog(error) })
      }
    })
    await Promise.all(waited)
    for (const plugin of [...this.#plugins].reverse()) {
      try {
        await plugin.stop?.(this)
      } catch (error) {
        this._closeFailed = true
        this.logger.error(`Plugin ${plugin.name} failed to stop`, { error: forLog(error) })
      }
    }
    for (const instance of [...this.container.instances()].reverse()) {
      if (instance === this) continue
      try {
        await (instance as Hooks).onApplicationShutdown?.(signal)
      } catch (error) {
        this._closeFailed = true
        this.logger.error(`${nameOf(instance as object)}.onApplicationShutdown failed`, {
          error: forLog(error),
        })
      }
    }
  }

  /**
   * @internal Work that has to end before any plugin stops, so that what it uses is still open,
   * whatever the order of the plugins. `drain` ends by itself.
   */
  _beforeStop(drain: () => Promise<void>): void {
    this.#drains.push(drain)
  }

  /** @internal */
  _setRoutes(routes: readonly RouteInfo[]): void {
    this.#routes = routes
  }

  /** @internal */
  _setMounts(mounts: readonly MountInfo[]): void {
    this.#mounts = mounts
  }

  /** @internal Runs a registration, and marks what it added to the Hono instance as Hino's. */
  _owning<T>(register: () => T): T {
    const before = this.hono.routes.length
    const result = register()
    for (const route of this.hono.routes.slice(before)) this.#own.add(route)
    return result
  }

  /** @internal */
  _setStepsAt(stepsAt: (path: string) => MiddlewareHandler[]): void {
    this.#stepsAt = stepsAt
  }

  /**
   * @internal What the plugins run in front of a mounted router at `path`, for a plugin that
   * adds such routes to `app.hono` itself, in `setup`.
   */
  _stepsAt(path: string): MiddlewareHandler[] {
    return this.#stepsAt(path)
  }

  /** @internal */
  _setHealthTimeout(ms: number): void {
    this.#healthTimeout = ms
  }

  /**
   * For a plugin that collects decorated methods from the singletons in `setup`: `claim`
   * returns what the plugin would collect from a class, in words, or `undefined`. The app
   * uses it to say so when a class has such methods and they cannot be collected: the class
   * is not a singleton, which stops the boot, or it is first created after the boot, which
   * is a warning.
   */
  collects(claim: (cls: Class) => string | undefined): void {
    this.#claims.push(claim)
  }

  /** @internal What the plugins would have collected from the class. */
  _claimed(cls: Class): string[] {
    return this.#claims.flatMap((claim) => claim(cls) ?? [])
  }

  /**
   * Runs every `checkHealth()`. Calls that come while the checks run share their result: the
   * endpoint is open, and must not become a query of the database for each request. On Cloudflare
   * Workers no request waits for the checks of another, which may be ended in the middle: there a result is
   * given again for a second.
   */
  health(): Promise<{
    status: 'ok' | 'error'
    checks: Record<string, { status: 'up' | 'down'; detail?: unknown }>
  }> {
    const last = this.#checked
    if (last && performance.now() - last.at < HEALTH_KEPT) return Promise.resolve(last.result)
    const checks = this.#checks.get()
    checks.running ??= this.#health()
      .then((result) => {
        if (invocation()) this.#checked = { at: performance.now(), result }
        return result
      })
      .finally(() => {
        checks.running = undefined
      })
    return checks.running
  }

  async #health(): ReturnType<App['health']> {
    const indicators = this.container
      .instances()
      .filter(
        (instance) => instance !== this && typeof (instance as Hooks).checkHealth === 'function',
      ) as Array<HealthIndicator & object>
    const limit = this.#healthTimeout
    const results = await Promise.all(
      indicators.map(async (indicator) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const detail = await Promise.race([
            indicator.checkHealth(),
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => reject(new Error(`The check did not answer in ${limit} ms`)), limit)
            }),
          ])
          if (detail === false) return { status: 'down' as const }
          return detail === undefined || detail === true
            ? { status: 'up' as const }
            : { status: 'up' as const, detail }
        } catch (error) {
          // The endpoint is open to whoever can reach it, and a driver's message names hosts,
          // ports and users. The log gets the error; the answer says only that the check is down.
          this.logger.warn('Health check failed', { check: nameOf(indicator), error: forLog(error) })
          return { status: 'down' as const }
        } finally {
          clearTimeout(timer)
        }
      }),
    )
    // Two indicators may have one class name: the second is `Name#2`, so that none hides another.
    const checks: Record<string, { status: 'up' | 'down'; detail?: unknown }> = {}
    indicators.forEach((indicator, index) => {
      const name = nameOf(indicator)
      let key = name
      for (let n = 2; key in checks; n++) key = `${name}#${n}`
      checks[key] = results[index]!
    })
    return { status: results.every((result) => result.status === 'up') ? 'ok' : 'error', checks }
  }
}

/** One mapper for the app's and the plugins': the first that returns something wins. */
function combineMappers(sources: Array<ErrorMapper | ErrorMapper[] | undefined>): ErrorMapper | undefined {
  const mappers = sources.flatMap((source) => source ?? [])
  // With one mapper, which is the usual case, nothing stands between it and the error.
  if (mappers.length <= 1) return mappers[0]
  return (error, c) => {
    for (const mapper of mappers) {
      const mapped = mapper(error, c)
      if (mapped !== undefined && mapped !== null) return mapped
    }
    return undefined
  }
}

/** The longest time of a timer: a longer one, and one that is no number, ends at once. */
const LONGEST = 2_147_483_647

function checkTime(value: number | undefined, name: string, least: number): void {
  if (value === undefined || (typeof value === 'number' && value >= least && value <= LONGEST)) return
  throw new Error(
    `hino: createApp({ ${name} }) is ${String(value)}. It is a number of milliseconds, from ${least} to ${LONGEST}.`,
  )
}

/** What the headers of an answer say about its body alone. */
const OF_THE_BODY = [
  'content-disposition',
  'content-encoding',
  'content-length',
  'content-range',
  'etag',
  'last-modified',
  'transfer-encoding',
]
/** What they say about keeping it. */
const OF_CACHES = ['cache-control', 'cdn-cache-control', 'surrogate-control', 'expires']

/** A time of 0 is there too: without it a cache may keep a `404` for as long as it likes. */
const FORBIDS = /\b(?:no-store|no-cache|private|must-revalidate|(?:s-maxage|max-age)=0+(?=\s*(?:,|$)))/g

/** What is left of such a header for an error: what forbids, and nothing that allows to keep it. */
function forbidding(name: string, value: string): string | undefined {
  // `Expires: 0` forbids too.
  if (name === 'expires') return Date.parse(value) > Date.now() ? undefined : value
  const found = value.toLowerCase().match(FORBIDS)
  return found ? [...new Set(found)].join(', ') : undefined
}

/**
 * For an error that was thrown after an answer was made, or its headers were set: Hono sends them with
 * the answer for the error. A `content-length` would cut it, and a `cache-control` keep it for a year.
 * The others stay, such as cookies, and so does a `no-store` of the app's middleware.
 */
function forgetBody(c: Context): void {
  // Before there is an answer, not through `c.res`: once that was read, Hono sends every header that
  // was set. A response that is made here gets them too, and changes nothing.
  const headers = new Headers(c.finalized ? c.res.headers : c.newResponse(null, 200).headers)
  let changed = false
  const put = (name: string, value: string | undefined) => {
    if (headers.get(name) === (value ?? null)) return
    changed = true
    if (value === undefined) headers.delete(name)
    else headers.set(name, value)
    if (!c.finalized) c.header(name, value)
  }
  for (const name of OF_THE_BODY) put(name, undefined)
  for (const name of OF_CACHES) {
    const value = headers.get(name)
    if (value !== null) put(name, forbidding(name, value))
  }
  if (!c.finalized || !changed) return
  // A new one: the headers of a response of `fetch()` cannot be changed.
  c.res = undefined
  c.res = new Response(null, { headers })
}

/** Builds the application: creates every singleton, registers the routes, runs bootstrap hooks. */
export async function createApp(options: AppOptions = {}): Promise<App> {
  const plugins = options.plugins ?? []
  checkTime(options.streamGrace, 'streamGrace', 0)
  if (typeof options.health === 'object') checkTime(options.health.timeout, 'health: { timeout }', 1)
  const logger =
    options.logger === false
      ? new SilentLogger()
      : withFields(options.logger ? toLogger(options.logger) : new ConsoleLogger(), plugins)
  // A plugin's controllers are the app's: one route table for all of them.
  const controllers = [
    ...new Set([...(options.controllers ?? []), ...plugins.flatMap((plugin) => plugin.controllers ?? [])]),
  ]
  const container = new Container()
  const hono = options.hono ?? new Hono()
  const streamGrace = options.streamGrace ?? 2_000
  const streams = new Streams(streamGrace)
  const { versioning } = options
  const app = new App(hono, container, logger, plugins, streams, streamGrace, versioning)
  app._serving = options.serve !== false
  app._onDemand = options.serve === 'on-demand'
  app._requireGuards = options.requireGuards === true

  container.register({ provide: Logger, useValue: logger })
  container.register({ provide: App, useValue: app })
  // Registration replaces, so a second plugin with the same token would silently take the
  // place of the first: `events()` listed twice would give two buses, one of them unused.
  const providedBy = new Map<InjectionToken, string>()
  for (const plugin of plugins) {
    for (const provider of plugin.providers ?? []) {
      const multi = typeof provider === 'object' && provider.multi === true
      const token = typeof provider === 'function' ? provider : provider.provide
      const first = providedBy.get(token)
      if (first !== undefined && !multi) {
        const name = typeof token === 'function' ? token.name : String(token)
        throw new Error(
          first === plugin.name
            ? `hino: the plugin "${first}" is in \`plugins\` twice, and both provide ${name}. List it once.`
            : `hino: the plugins "${first}" and "${plugin.name}" both provide ${name}. Remove one of them, ` +
                'or give your own provider for it in `providers`, which replaces both.',
        )
      }
      if (!multi) providedBy.set(token, plugin.name)
      container.register(provider)
    }
  }
  for (const provider of options.providers ?? []) container.register(provider)

  // The route table needs no instances, so configuration mistakes surface before anything is created.
  for (const provider of options.providers ?? []) {
    const cls =
      typeof provider === 'function' ? provider : 'useClass' in provider ? provider.useClass : undefined
    if (cls && getClassMeta(cls, CONTROLLER) && !controllers.includes(cls)) {
      throw new Error(
        `hino: ${cls.name} has @Controller() but is listed in \`providers\`. List it in \`controllers\`: ` +
          'that is what registers its routes. There are no modules.',
      )
    }
  }
  const settings = {
    prefix: options.prefix ?? '',
    guards: options.guards ?? [],
    bodyLimit: options.bodyLimit ?? DEFAULT_BODY_LIMIT,
    versioning,
  }
  checkBodyLimit(options.bodyLimit, 'createApp({ bodyLimit })')
  const trust = compileTrust(options.trustProxy)
  const foreign = hono.routes.length > 0
  // What is on the instance already runs in front of everything Hino adds, and would take the
  // proxy for the client.
  if (trust && foreign) {
    throw new Error(
      'hino: `trustProxy` is set, and the Hono instance in `hono` already has routes or middleware ' +
        `(${hono.routes[0]!.method} ${hono.routes[0]!.path}). They would run before the app, where clientAddress() is the ` +
        "proxy's address. Add them to `app.hono` after createApp, or give them in `middleware` and `mount`.",
    )
  }
  assertPlugins(controllers, new Set(plugins.map((plugin) => plugin.name)))
  // What the plugins run for a route, asked now, so that a route without any is built as if
  // there were no plugins.
  const stepsOf = (route: RouteInfo): InnerSteps[] =>
    plugins.flatMap((plugin) => plugin.route?.(route, app) ?? [])
  const routeSteps = new Map<RouteInfo, InnerSteps[]>()
  const routes = controllers
    .flatMap((controller) => collectRoutes(controller, settings))
    .map((collected) => {
      const steps = stepsOf(collected)
      if (steps.length === 0) return collected
      const route: InnerRoute = {
        ...collected,
        problems: Object.assign({}, collected.problems, ...steps.map((step) => step.problems)),
        requestHeaders: Object.assign(
          {},
          (collected as InnerRoute).requestHeaders,
          ...steps.map((step) => step.requestHeaders),
        ),
      }
      routeSteps.set(route, steps)
      return route
    })
  assertUniqueRoutes(routes)
  if (options.requireGuards) assertGuarded(routes)
  assertRolesRead(routes)
  assertOnRoutes(controllers, controllers)
  app._setRoutes(routes)
  if (settings.guards.some((guard) => SENDER_GUARDS.has(guard))) {
    throw new Error(
      'hino: createApp({ guards }) has a webhookSignature(), which every route of the app would ask for. ' +
        'Give it to @UseGuards() of the route or controller that receives the webhooks.',
    )
  }
  const mounts = [...(options.mount ?? []), ...plugins.flatMap((plugin) => plugin.mount ?? [])].map(
    (mount: InnerMount) => {
      const { exact, endpoint } = mount
      const path = exact ? mount.path : joinPath(settings.prefix, mount.path)
      const [prefix, own] = [joinPath(settings.prefix), joinPath(mount.path)]
      if (endpoint && prefix !== '/' && `${own}/`.startsWith(`${prefix}/`)) {
        throw new Error(
          `hino: the path \`${own}\` of a plugin such as mcp() begins with the app's prefix, which is put in ` +
            `front of it: the endpoint would be at ${path}. Leave the prefix out: \`${joinPath(own.slice(prefix.length))}\`.`,
        )
      }
      // The guards of a single path are at that path itself, whatever is in it.
      const found = exact || endpoint ? undefined : uncovered(path)
      if (found) {
        throw new Error(
          `hino: the router mounted at ${path} ${UNCOVERED[found]}, and its guards would not run for every ` +
            `path that it takes. ${
              found === 'wildcard'
                ? 'Leave the `*` out: a mounted router has every path under its own.'
                : 'Mount it without that part, and write it in the routes of the router.'
            }`,
        )
      }
      if (mount.public === true) {
        assertNotTakenOff(mount.guards ?? [], '`public: true`', `the router mounted at ${mount.path}`)
      }
      if (mount.guards?.some((guard) => SENDER_GUARDS.get(guard)?.around)) {
        throw new Error(
          `hino: the router mounted at ${mount.path} has a webhookSignature() with \`once\`, which is for the ` +
            'route of a controller. Receive the webhook in a controller, or leave `once` out and look for ' +
            'repeats in the router.',
        )
      }
      return {
        router: mount.router,
        path,
        exact,
        endpoint,
        public: mount.public === true,
        // A public router has only guards that prove who sent the request: see SENDER_GUARDS.
        guards: mount.public === true ? (mount.guards ?? []) : [...settings.guards, ...(mount.guards ?? [])],
      }
    },
  )
  for (const { path } of mounts.filter((mount) => mount.exact)) {
    const same = routes.find((route) => route.path === path && ['GET', 'ALL'].includes(route.method))
    if (!same) continue
    throw new Error(
      `hino: ${same.method} ${path} (${same.controller.name}.${String(same.handlerName)}) would never answer: a ` +
        `plugin such as openapi() has GET ${path} itself. Give one of them another path.`,
    )
  }
  const open = mounts.filter((mount) => !mount.public && mount.guards.length === 0)
  if (options.requireGuards && open.length > 0) {
    throw new Error(
      'hino: `requireGuards` is on, and these mounted routers have neither guards nor `public: true`:\n' +
        open.map((mount) => `  ${mount.path}`).join('\n'),
    )
  }

  try {
    for (const controller of controllers) container.ensure(controller)
    await container.init()

    const mapError = combineMappers([options.mapError, ...plugins.map((plugin) => plugin.mapError)])
    const { renderProblem } = options
    app._resolveError = (error, c, log) => resolveError(error, c, log, mapError)
    app._validateResponses = options.validateResponses ?? true
    const render = (error: unknown, c: Context) =>
      renderError(overLimit(c) ?? error, c, logger, mapError, renderProblem)
    const onError = (error: unknown, c: Context) => {
      forgetBody(c)
      return render(error, c)
    }
    const send = (
      problem: ProblemDetails,
      headers: Record<string, string> | undefined,
      c: Context,
      error?: unknown,
    ) => sendProblem(problem, headers, c, logger, renderProblem, error)
    const noRoute = (c: Context): ProblemDetails => ({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: `No route for ${c.req.method} ${c.req.path}`,
    })

    // Pages. Every view that a route names is checked now, so a missing one stops the boot.
    const views = container.has(VIEW_RENDERER) ? container.resolve(VIEW_RENDERER) : undefined
    await checkViews(
      routes.filter((route) => route.kind === 'view'),
      views,
    )
    // With a version in a header, several routes share one path, and each runs only for its own.
    const reader = versioning ? versionReader(versioning) : undefined
    const readVersion = reader && versionOf(app, reader)
    /** What stands in front of every path of an instance that the app was given, and answers nothing. */
    const marks: MiddlewareHandler = (c, next) => {
      knowRequest(c, true)
      return next()
    }
    // An error on the way to a `@Render()` route is shown as a page. Which route a request was
    // on the way to is asked of Hono, since middleware in front of the route may have thrown:
    // it is the first of the app's routes among those that match, as that one answers. Any
    // later match is no measure: `/posts/:slug` matches the path of a JSON route `/posts/feed`.
    const firstHandlers = new Map<unknown, RouteInfo>()
    const answering = (c: Context): RouteInfo | undefined => {
      const asked = readVersion?.(c)
      for (const { handler, method } of matchedRoutes(c)) {
        const route = firstHandlers.get(handler)
        if (route && (!readVersion || route.version === undefined || route.version === asked)) return route
        // A handler without `next` answers, and nothing behind it: such as one of a mounted router,
        // whose errors are not a page's. Not one of `use()` or `all()`, which may be middleware.
        if (!route && method !== 'ALL' && handler.length < 2 && !ROUTE_OF.has(handler)) return undefined
      }
      return undefined
    }
    /**
     * Ends the request of an unknown path once its answer is built, for no route does. Not when a handler of
     * the path may have called `c.notFound()`: it still runs. A route of Hino ends the request itself.
     */
    const unknown = (render: (c: Context) => Response | Promise<Response>) => {
      const ending = async (c: Context) => {
        try {
          return await settle(c, await render(c), undefined, logger)
        } catch (error) {
          return fail(c, error, logger)
        }
      }
      const runs = (c: Context) => {
        const asked = readVersion?.(c)
        return matchedRoutes(c).some(({ handler }) => {
          if (handler === marks) return false
          const route = ROUTE_OF.get(handler)
          // A route of another version has let the request pass.
          return !route || !readVersion || route.version === undefined || route.version === asked
        })
      }
      return (c: Context) => (runs(c) ? render(c) : ending(c))
    }
    if (views?.errorView) {
      const renderView = (error: Error, c: Context): Response | Promise<Response> => {
        forgetBody(c)
        const resolved = resolveError(overLimit(c) ?? error, c, logger, mapError)
        if (resolved instanceof Response) return resolved
        return answering(c)?.kind === 'view'
          ? renderErrorView(
              views,
              resolved.problem,
              resolved.headers,
              c,
              logger,
              renderProblem,
              resolved.error,
            )
          : send(resolved.problem, resolved.headers, c, resolved.error)
      }
      hono.onError((error, c) => renderFailure(c, error, logger, () => renderView(error, c)))
      // No route: a page for a request that asks for one, as a browser does, and the document for the rest.
      hono.notFound(
        unknown((c) =>
          c.req.header('accept')?.includes('text/html')
            ? renderErrorView(views, noRoute(c), undefined, c, logger, renderProblem)
            : send(noRoute(c), undefined, c),
        ),
      )
    } else {
      hono.onError((error, c) => renderFailure(c, error, logger, () => onError(error, c)))
      hono.notFound(unknown((c) => send(noRoute(c), undefined, c)))
    }
    // The first one also ends the request scope, after all the others and the route have finished.
    // The app's own first, as listed. Then what the plugins bring, unless the app, or a plugin
    // before, has it already: the app moves a plugin's middleware by listing it itself.
    const entries = [...(options.middleware ?? [])]
    const listed = new Set<MiddlewareLike>(entries)
    for (const plugin of plugins) {
      for (const entry of plugin.middleware ?? []) {
        if (listed.has(entry)) continue
        listed.add(entry)
        entries.push(entry)
      }
    }
    const middleware = entries.map((entry) => compileMiddleware(entry, container))
    if (options.accessLog) {
      // In front of the app's own middleware, so the line has the whole duration. It is
      // written after the rest has run, when `requestId()` has given the request its id.
      const skip = typeof options.accessLog === 'object' ? options.accessLog.skip : undefined
      middleware.unshift(async (c, next) => {
        if (skip?.(c)) return next()
        const start = performance.now()
        await next()
        logger.forRequest(c).info('Request', {
          method: c.req.method,
          path: c.req.path,
          status: sentStatus(c),
          duration: Math.round((performance.now() - start) * 100) / 100,
        })
      })
    }
    // What runs outside the end of the request scope: `onRequestEnd` is a part of the request.
    const outside = plugins
      .filter((plugin) => plugin.aroundRequest)
      .map(
        (plugin): MiddlewareHandler =>
          async (c, next) => {
            // Nothing is returned: Hono would take what `next()` resolves with for a response.
            await runInside(
              `Plugin ${plugin.name}: aroundRequest`,
              logger,
              (once) => plugin.aroundRequest!(c, once, app),
              next,
            )
          },
      )
    if (outside.length > 0 && middleware.length === 0) middleware.push((_c, next) => next())
    if (trust || plugins.some((plugin) => plugin.readsAddress)) {
      // The first of all: the access log's `skip` may ask for the address, and after anything
      // that waits the client may have gone.
      const first = outside.length > 0 ? outside : middleware
      first.unshift((c, next) => {
        arrive(c, trust)
        return next()
      })
    }
    // What is on the instance already ran before this, and may have put another request there.
    if (foreign && middleware.length === 0) {
      app._owning(() => hono.use(marks))
    }
    if (middleware.length > 0) {
      const [first, ...rest] = [...outside, endingRequest(middleware[0]!, logger), ...middleware.slice(1)]
      app._owning(() =>
        hono.use(
          (c, next) => {
            knowRequest(c, foreign)
            return first!(c, next)
          },
          ...rest,
        ),
      )
    }

    const addHealth = () => {
      if (!options.health) return
      const health: HealthOptions = options.health === true ? {} : options.health
      if (health.timeout !== undefined) app._setHealthTimeout(health.timeout)
      const pathOf = (value: string | boolean | undefined, standard: string) =>
        value ? joinPath(value === true ? standard : value) : undefined
      const live = pathOf(health.live, 'health/live')
      const ready = pathOf(health.ready, 'health/ready')
      if (live) hono.get(live, (c) => c.json({ status: 'ok' }))
      if (ready) {
        hono.get(ready, async (c) => {
          // Closing: not ready whatever the checks say, and what they check may be gone already.
          if (app.closing) return c.json({ status: 'closing', checks: {} }, 503)
          const report = await app.health()
          return c.json(report, report.status === 'ok' ? 200 : 503)
        })
      }
      // The single endpoint stays unless the two take its place.
      if (health.path !== undefined || (!live && !ready)) {
        hono.get(joinPath(health.path ?? 'health'), async (c) => {
          // As the readiness endpoint: what the checks look at may be gone already.
          if (app.closing) return c.json({ status: 'closing', checks: {} }, 503)
          const report = await app.health()
          return c.json(report, report.status === 'ok' ? 200 : 503)
        })
      }
    }
    app._owning(addHealth)

    const deps = {
      container,
      logger,
      validateResponses: options.validateResponses ?? true,
      endsOutside: middleware.length > 0,
      streams,
      renderError: render,
      views,
      beforeStop: (drain: () => Promise<void>) => app._beforeStop(drain),
    }
    // Each runs only for its own version.
    const ordered = readVersion ? versionsFirst(routes) : routes
    // The guards in front of something that is not a controller's handler, with what the
    // plugins run there. The request scope ends after the first and what follows, unless the
    // app's middleware ends it already.
    const guarding = (place: RouteInfo, steps = stepsOf(place)): MiddlewareHandler[] => {
      const handlers = steps.flatMap((step) => step.before ?? [])
      if (place.guards.length > 0 || steps.some((step) => step.afterGuards)) {
        handlers.push(guardsAsMiddleware(place, container, steps))
      }
      if (!deps.endsOutside && handlers.length > 0) handlers[0] = endingRequest(handlers[0]!, logger)
      // A limit of the router's own is behind these, and one of them may put another body there.
      if (handlers.length > 0) handlers[0] = knowing(handlers[0]!)
      return handlers
    }
    app._setStepsAt((path) => guarding(placeRoute(path, NoController, [], '(mounted router)')))
    // A router that is a function is made now: the singletons exist, so it can inject.
    const routers: Hono<any, any, any>[] = []
    for (const mount of mounts) {
      const router = typeof mount.router === 'function' ? await container.run(mount.router) : mount.router
      // By its shape: a router from a library may come from another copy of Hono.
      if (typeof router?.fetch !== 'function' || !Array.isArray(router.routes)) {
        throw new Error(`hino: the router mounted at ${mount.path} is not a Hono instance.`)
      }
      routers.push(router)
    }
    // The routes of the mounted routers that have a handler which answers, one without `next`, and all
    // that they have.
    const answered = new Set<string>()
    const had = new Set<string>()
    // The mounted routers first: a router has fixed paths, which a controller's `/:name` would take.
    app._setMounts(
      mounts.map((mount, index) =>
        app._owning(() => {
          const place = placeRoute(mount.path, NoController, mount.guards, '(mounted router)')
          const { endpoint } = mount
          const guards = guarding(place, endpoint ? [endpoint, ...stepsOf(place)] : undefined)
          // With nothing in front, nothing would end the scope of what the router resolves for a request.
          if (guards.length === 0 && !deps.endsOutside) {
            guards.push(endingRequest((_c, next) => next(), logger))
          }
          if (mount.exact) {
            // For `GET` alone: a controller may have another method at the same path.
            if (guards.length > 0) hono.on('GET', mount.path, ...(guards as [MiddlewareHandler]))
            // The guards without what the plugins run, so that a page is one request for a rate limit.
            const files = mount.guards.length > 0 ? mount.exact.files : []
            for (const file of files) hono.on('GET', file, ...(guarding(place, []) as [MiddlewareHandler]))
          } else if (guards.length > 0) {
            // Hono's `/auth/*` is also the path `/auth` itself.
            hono.use(endpoint ? mount.path : joinPath(mount.path, '*'), ...guards)
          }
          const first = hono.routes.length
          hono.route(mount.path, routers[index]!)
          // Of a single path the last one answers. In front of it is the middleware, for `GET` alone.
          const added = hono.routes.slice(mount.exact ? -1 : first)
          const own = added.filter((route) => route.method !== 'ALL')
          // `use()` and `all()` look alike, so one that may answer something of its own lets the app boot: one
          // without `next`, or one with it, as of `mount()`, of a wildcard or of a path that nothing in front has.
          const more = added.some((route) => {
            const key = matchKey(route)
            if (route.method !== 'ALL' || answered.has(key)) return false
            return route.handler.length < 2 || route.path.includes('*') || !had.has(key)
          })
          if (!more && own.length > 0 && own.every((route) => answered.has(matchKey(route)))) {
            throw new Error(
              `hino: the router mounted at ${mount.path} would never answer: a mounted router in front of it ` +
                `has every route of it, such as ${own[0]!.method} ${own[0]!.path}. Leave one of them out, or ` +
                'mount it at another path.',
            )
          }
          for (const route of added) {
            had.add(matchKey(route))
            if (route.handler.length < 2) answered.add(matchKey(route))
          }
          const info: MountInfo = {
            path: mount.path,
            public: mount.public,
            guards: mount.guards,
            routes: own.map((route) => ({ method: route.method, path: route.path })),
          }
          if (mount.exact || endpoint) app._exactMounts.add(info)
          return info
        }),
      ),
    )
    const addRoutes = () => {
      for (const route of ordered) {
        const built = buildHandlers(route, deps, routeSteps.get(route))
        const entry = built[0]!
        built[0] = (c, next) => {
          enter(app, route, c)
          return entry(c, next)
        }
        const handlers =
          readVersion && route.version !== undefined
            ? onlyForVersion(built, route.version, readVersion)
            : built
        if (views?.errorView) {
          // A function of the route's own in front, so that it names this route alone: a plain
          // middleware function can be the first handler of many routes.
          const first = handlers[0]!
          handlers[0] = (c, next) => first(c, next)
          firstHandlers.set(handlers[0], route)
        }
        claimHandlers(route, handlers)
        if (route.method === 'ALL') hono.all(route.path, ...(handlers as [MiddlewareHandler]))
        else hono.on(route.method, route.path, ...(handlers as [MiddlewareHandler]))
      }
      if (!options.guardUnknownPaths) return
      // After every route, so only a request that none of them answered comes here. The most
      // specific place asks its guards; then the request goes on to whatever is registered
      // later, or to the 404.
      const asked = new WeakMap<Request, RouteInfo>()
      // Each place with what is asked there, and where. `whole` is everything below the path.
      const places = controllers
        .flatMap((controller) => controllerPlaces(controller, routes, settings))
        .map((place) => ({ place, path: place.path, whole: true }))
      // Hono takes `/files/*` and `/files/:id?` for `/files` too, but not once another `/*` is behind
      // them. A controller that has that very path is asked for it before the one with such a prefix.
      for (const { place, path } of [...places]) {
        const front = inFrontOf(path)
        if (front !== undefined) places.push({ place, path: front, whole: false })
      }
      if (settings.guards.length > 0) {
        const place = placeRoute(joinPath(settings.prefix), NoController, settings.guards, '(no route)')
        places.push({ place, path: place.path, whole: true })
      }
      // The patterns of Hono that the guards of a place are asked at.
      const patterns = (path: string, whole: boolean): string[] => {
        // Without the `?`, which Hono reads only at the end: `:id{[0-9]+}?` in front of a `/*` is a text to it.
        if (whole) return [path === '/' ? '*' : joinPath(path.replace(/\?$/, ''), '*')]
        return path === '/' ? [path] : [path, `${path}/`]
      }
      app._guardedPlaces = places.flatMap(({ path, whole }) =>
        patterns(path, whole).map((at) => [path, at] as const),
      )
      const handlersOf = new Map<RouteInfo, MiddlewareHandler[]>()
      for (const { place, path, whole } of places.sort((a, b) => bySpecificity(a.path, b.path))) {
        const once =
          handlersOf.get(place) ??
          guarding(place).map(
            (handler): MiddlewareHandler =>
              (c, next) => {
                if (!asked.has(c.req.raw)) asked.set(c.req.raw, place)
                if (asked.get(c.req.raw) !== place) return next()
                // A guard that reads the body puts another request in the place of this one.
                return handler(c, () => {
                  asked.set(c.req.raw, place)
                  return next()
                })
              },
          )
        handlersOf.set(place, once)
        for (const at of patterns(path, whole)) hono.use(at, ...once)
      }
    }
    app._owning(addRoutes)

    for (const plugin of plugins) await plugin.setup?.(app)
    // Jobs, listeners and consumers are collected from the singletons, once. On a provider of
    // another scope they would never run, and nothing would say so.
    for (const { cls, scope } of container.classes()) {
      const claimed = scope === Scope.DEFAULT ? [] : app._claimed(cls)
      if (claimed.length > 0) {
        throw new Error(
          `hino: ${cls.name} has ${claimed.join(' and ')}, and its scope is ${scope}. They are collected ` +
            'at boot from the singletons, so these would never run. Move them to a singleton provider, ' +
            'which can call a request-scoped one through `app.resolve(Token, c)` where it has a request.',
        )
      }
    }
    // The same for guards on the methods of a service: nobody would run them. A value and what a
    // factory made are known by their instances only.
    const made = container.instances().flatMap((instance) => {
      const cls = (instance as object | null | undefined)?.constructor
      return typeof cls === 'function' ? [cls as Class] : []
    })
    assertOnRoutes(new Set([...container.classes().map(({ cls }) => cls), ...made]), controllers, [
      ...app._fieldClasses,
    ])
    for (const instance of [...container.instances()]) {
      if (instance !== app) await (instance as Hooks).onApplicationBootstrap?.()
    }
    if (app.onDemand) await startOnDemand(app, plugins)
    else if (app.serving) for (const plugin of plugins) await plugin.start?.(app)
    // The same for what the boot does not see: a provider that nothing listed, and that only a
    // request-scoped provider or a lazy `inject` reaches, is created with the first request.
    const warned = new Set<Class>()
    container.watch((cls, scope) => {
      if (warned.has(cls)) return
      warned.add(cls)
      const wrong = offRoute(cls, controllers, [...app._fieldClasses])
      if (wrong) logger.warn(wrong)
      const missed = [
        ...(scope === Scope.DEFAULT && typeof cls.prototype?.onApplicationBootstrap === 'function'
          ? ['onApplicationBootstrap()']
          : []),
        ...app._claimed(cls),
      ]
      if (missed.length === 0) return
      logger.warn(
        scope === Scope.DEFAULT
          ? `${cls.name} was created after the app started, so ${missed.join(' and ')} will not run. ` +
              `List ${cls.name} in \`providers\`: a listed singleton is created at boot.`
          : `${cls.name} has ${missed.join(' and ')}, and its scope is ${scope}, so they will not run. ` +
              'Move them to a singleton provider.',
      )
    })
  } catch (error) {
    // Release whatever was already created, then report the original problem.
    await app.close()
    throw error
  }

  return app
}
