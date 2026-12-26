import type { Context } from 'hono'
import type { App, Plugin } from '../app.js'
import { type MethodDecorator, needsPlugin } from '../http/decorators.js'
import type { RouteInfo } from '../http/router.js'
import { createMetaKey, getMemberMeta, type MemberContext, setMemberMeta } from '../metadata.js'
import { memoryOnDemand } from '../on-demand.js'
import { Keeper, RELEASED } from './keeper.js'
import { type IdempotencyStore, memoryStore } from './store.js'

export {
  type IdempotencyRecord,
  type IdempotencyStore,
  memoryStore,
  type RedisStoreClient,
  redisStore,
} from './store.js'

/** The name of the plugin, which `@Idempotent()` asks for. */
const PLUGIN = 'idempotency'
/** Methods whose requests change something and have a body to compare. */
const METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const DAY = 24 * 60 * 60 * 1000

export interface IdempotentOptions {
  /**
   * Whether a request without the header is refused with `400`. Default `true`. With `false` it
   * runs like on any other route, and runs again when it is sent again.
   */
  required?: boolean
}

const IDEMPOTENT = createMetaKey<IdempotentOptions>('idempotent')

/**
 * Lets a client send a request again without its work being done again. The request has an
 * `Idempotency-Key` header; the first one with a key runs, and its response is kept and given
 * to the requests that repeat it. Needs the `idempotency()` plugin: an app without it does not
 * start.
 *
 * `input.signal` of a request with a key does not abort when the client goes away: the handler
 * finishes its work, and the client that asks again gets the answer. Do not give
 * `c.req.raw.signal`, which aborts all the same, to that work.
 */
export function Idempotent(options: IdempotentOptions = {}): MethodDecorator {
  return (_value, context) => {
    setMemberMeta(context as MemberContext, IDEMPOTENT, options)
    needsPlugin(
      context as ClassMethodDecoratorContext,
      PLUGIN,
      '@Idempotent() needs idempotency({ caller }) from hinojs/idempotency',
    )
  }
}

/**
 * For a handler that knows it has changed nothing, or has taken everything back: the response
 * is not kept, and a repeat with the same key runs the handler again. Call it before the
 * handler ends or throws. Without it an error is kept like any other response, because Hino
 * cannot know what was done before it.
 */
export function releaseIdempotencyKey(c: Context): void {
  RELEASED.add(c)
}

export interface IdempotencyOptions {
  /**
   * Whose key it is: the id of the caller that the guards found. A key belongs to its caller, so
   * two callers with the same key never meet. A request with a key and no caller is refused with
   * `500`, and the log says why. In an app with tenants, make the tenant a part of the id.
   */
  caller: (c: Context) => CallerId | Promise<CallerId>
  /**
   * Where keys and responses are kept. Default: `memoryStore()`, which one process
   * sees and which ends with it. In production pass `redisStore(redis)`.
   */
  store?: IdempotencyStore
  /** How long a response is kept, in milliseconds. After it, the key is a new one. Default 24 hours. */
  keep?: number
}
type CallerId = string | number | null | undefined

function check(route: RouteInfo): void {
  const where = `@Idempotent() on ${route.controller.name}.${String(route.handlerName)}`
  if (!METHODS.has(route.method)) {
    throw new Error(
      `hino: ${where}: it is for a route with @Post(), @Put(), @Patch() or @Delete(), not ${route.method}.`,
    )
  }
  if (route.kind === 'sse') {
    throw new Error(`hino: ${where}: a stream of events (@Sse()) cannot be kept and given again.`)
  }
  if (route.bodyLimit === undefined) {
    throw new Error(
      `hino: ${where}: the route has no body limit, and the whole body is read to compare it with that of ` +
        'a repeat. Give the route a @BodyLimit().',
    )
  }
}

/**
 * Keeps the responses of `@Idempotent()` routes:
 * `createApp({ plugins: [idempotency({ caller: (c) => CurrentUser.find(c)?.id })] })`.
 */
export function idempotency(options: IdempotencyOptions): Plugin {
  const { caller, keep = DAY } = options
  if (typeof caller !== 'function') {
    throw new Error('hino: idempotency(): `caller` is missing. It is a function that says whose key it is.')
  }
  if (!Number.isSafeInteger(keep) || keep < 1) {
    throw new Error(
      `hino: idempotency(): \`keep\` is ${keep}. It is a whole number of milliseconds, at least 1.`,
    )
  }
  // One keeper for each app that gets this plugin, not one for the plugin.
  const keepers = new WeakMap<App, Keeper>()
  return {
    name: PLUGIN,
    route(route, app) {
      const own = getMemberMeta(route.controller, route.handlerName, IDEMPOTENT)
      if (!own) return undefined
      check(route)
      let keeper = keepers.get(app)
      if (!keeper) {
        keeper = new Keeper(
          options.store ?? memoryStore(),
          caller,
          keep,
          // Longer than any request: a key is not free while the first request may still run.
          Math.max(keep, DAY),
          app.logger,
        )
        keepers.set(app, keeper)
        app._beforeStop(() => keeper!.drain())
      }
      return keeper.steps(route, own.required ?? true)
    },
    startOnDemand(app) {
      if (options.store || !keepers.has(app)) return
      throw new Error(`hino: ${memoryOnDemand('the keys of idempotency() are', 'idempotency({ store })')}`)
    },
    start(app) {
      if (options.store || !keepers.has(app)) return
      app.logger.warn(
        'Idempotency keys are in memory, which this process alone sees and which ends with it. ' +
          'In production, pass idempotency({ store: redisStore(redis) }).',
      )
    },
  }
}
