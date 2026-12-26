import type { Context } from 'hono'
import type { App, Plugin } from '../app.js'
import { type ClassOrMethodDecorator, needsPlugin } from '../http/decorators.js'
import { type MemberContext, setClassMeta, setMemberMeta } from '../metadata.js'
import { LIMIT, Limiter } from './limiter.js'
import type { RateLimitStore } from './store.js'

export {
  memoryStore,
  type RateLimitCount,
  type RateLimitStore,
  type RedisStoreClient,
  redisStore,
} from './store.js'

/**
 * Whom a limit counts. `'address'` is the client's address, counted before the guards, so
 * that refused requests count too. A function is asked after the guards, so it can use the
 * caller they found. Where it returns nothing, the address is counted. What the guards refuse
 * is then counted apart, by address: see `refusals`.
 */
export type RateLimitKey = 'address' | ((c: Context) => KeyValue | Promise<KeyValue>)
type KeyValue = string | number | null | undefined

export interface Limit {
  /** How many requests one client may send in a window. */
  limit: number
  /** The length of the window in milliseconds. It starts with the client's first request. */
  window: number
  /** Whom the limit counts. In `@RateLimit()` the default is the plugin's `key`. */
  key?: RateLimitKey
  /**
   * For a `key` that is a function: how many requests of one address the guards may refuse,
   * before that address is refused in front of them. `false` for no such limit. In
   * `@RateLimit()` the default is the plugin's `refusals`.
   */
  refusals?: RefusalLimit | false
}

/** A limit for what the guards refuse, which stops the guessing of tokens and API keys. */
export interface RefusalLimit {
  /** How many refusals one address may have in a window. Default: the limit's own. */
  limit?: number
  /** The length of the window in milliseconds. Default: the limit's own. */
  window?: number
  /**
   * The statuses of a guard's answer that count. Default `[401]`. Add `404` for guards that
   * hide what is there, or `403` for guards that answer a wrong credential with it.
   */
  statuses?: readonly number[]
}

export interface RouteLimit extends Limit {
  /**
   * The name of the limit, which clients see in the `RateLimit` headers. Limits with the same
   * name are one limit: their routes share the count. Default: a name that says nothing, such
   * as `limit-3f9a1c2b`.
   */
  name?: string
}

/** The name of the plugin, which `@RateLimit()` asks for. */
const PLUGIN = 'rate-limit'

function checkLimit(where: string, { limit, window, refusals }: Limit): void {
  if (refusals) {
    const { limit: most = 1, window: during = 1, statuses = [401] } = refusals
    checkLimit(`${where}: refusals`, { limit: most, window: during })
    if (statuses.length === 0 || !statuses.every((status) => status >= 400 && status <= 599)) {
      throw new Error(
        `hino: ${where}: refusals: \`statuses\` is [${statuses}]. It lists statuses of an error, such as 401. ` +
          'To count no refusals, use `refusals: false`.',
      )
    }
  }
  for (const [name, value] of Object.entries({ limit, window })) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(
        `hino: ${where}: \`${name}\` is ${value}. The limit is a number of requests and the window a number ` +
          'of milliseconds, both whole and at least 1. For no limit, use @RateLimit(false).',
      )
    }
  }
}

/**
 * Gives a route or a controller a limit of its own in place of the default, or none with
 * `@RateLimit(false)`. A route value wins over a controller value. On a controller the limit
 * is one count for all its routes. Needs the `rateLimit()` plugin: an app without it does not
 * start.
 */
export function RateLimit(limit: RouteLimit | false): ClassOrMethodDecorator {
  if (limit !== false) checkLimit('@RateLimit()', limit)
  return ((_value: unknown, context: ClassDecoratorContext | ClassMethodDecoratorContext) => {
    if (context?.kind === 'class') setClassMeta(context, LIMIT, limit)
    else setMemberMeta(context as MemberContext, LIMIT, limit)
    // `@RateLimit(false)` is true of an app without the plugin, also over a base class's limit.
    needsPlugin(
      context,
      PLUGIN,
      limit !== false && '@RateLimit() needs rateLimit({ limit, window }) from hinojs/rate-limit',
    )
  }) as ClassOrMethodDecorator
}

export interface RateLimitOptions extends Limit {
  /**
   * Where requests are counted. Default: `memoryStore()`, which one process sees. With more
   * than one instance, pass a store they share: `redisStore(redis)`.
   */
  store?: RateLimitStore
  /**
   * What happens when the store fails or does not answer in a second. `'allow'`, the default,
   * lets the request through uncounted; `'refuse'` answers it with `503`. After a timeout, or
   * three errors in a row, the store is left alone for two seconds, and then one request at a
   * time tries whether it answers again. An error is logged, at most once a minute.
   */
  onStoreError?: 'allow' | 'refuse'
  /** Send the `RateLimit` and `RateLimit-Policy` headers. Default `true`. `Retry-After` is sent either way. */
  headers?: boolean
  /** Leaves requests out, for example those to a mounted router that has a limit of its own. */
  skip?: (c: Context) => boolean
}

/**
 * Limits how many requests one client may send:
 * `createApp({ plugins: [rateLimit({ limit: 100, window: 60_000 })] })`. The limit is one
 * count for each client over every route without `@RateLimit()`, mounted routers included. A
 * request over it is answered with `429` and `Retry-After`.
 */
export function rateLimit(options: RateLimitOptions): Plugin {
  checkLimit('rateLimit()', options)
  // One limiter for each app that gets this plugin, not one for the plugin.
  const limiters = new WeakMap<App, Limiter>()
  return {
    name: PLUGIN,
    readsAddress: true,
    route(route, app) {
      let limiter = limiters.get(app)
      if (!limiter) {
        limiter = new Limiter(app, options)
        limiters.set(app, limiter)
      }
      return limiter.steps(route)
    },
    start: (app) => limiters.get(app)?.warnAboutMemory(),
    startOnDemand: (app) => limiters.get(app)?.warnAboutMemory(),
  }
}
