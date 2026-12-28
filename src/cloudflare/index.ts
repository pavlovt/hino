import '../polyfill.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { type App, type AppOptions, createApp, type Plugin } from '../app.js'
import { keepBackground } from '../background.js'
import { createToken, type Token } from '../di/tokens.js'
import { cameFrom } from '../http/client-address.js'
import { checkCron, normal } from './cron.js'
import type { QueueBatch } from './queues.js'
import { isForSocket, MAKERS, type SocketObjectNamespace, type SocketsAway, socketsAway } from './sockets.js'

export { cronTriggers } from './cron.js'
export {
  type CloudflareQueuesOptions,
  cloudflareQueues,
  type QueueBatch,
  type QueueBinding,
  type QueueMessage,
} from './queues.js'
export { type R2BucketBinding, r2Storage } from './r2.js'
export type { SocketObjectNamespace } from './sockets.js'
export { type DurableStoreNamespace, type DurableStores, durableStores } from './stores.js'

declare global {
  namespace Cloudflare {
    /**
     * The bindings of the Worker. `wrangler types` writes its content from the Worker's
     * configuration. By hand: `declare global { namespace Cloudflare { interface Env { DB: D1Database } } }`.
     */
    interface Env {}
  }
}

/**
 * The Worker's bindings, variables and secrets, the `env` of Cloudflare: `inject(Bindings).DB`. Typed by
 * `wrangler types`. Text variables and secrets are in `process.env` too, where `createConfig()` reads
 * them, with a compatibility date from 2025-04-01 on. A test that makes the app without `createWorker()` provides its own:
 * `{ provide: Bindings, useValue: { DB: fake } }`.
 */
export const Bindings: Token<Cloudflare.Env> = createToken<Cloudflare.Env>('Bindings', {
  factory: () => {
    throw new Error(
      'hino: inject(Bindings) has a value in an app of createWorker(). In a test, or in an app that is made ' +
        'another way, add { provide: Bindings, useValue: { ... } } to `providers`.',
    )
  },
})

/** What `createApp()` takes. `serve` is not there: a Worker always serves, whenever Cloudflare calls it. */
export interface CreateWorkerOptions extends Omit<AppOptions, 'serve'> {
  /**
   * The Durable Object that has the sockets of the `@Socket()` routes: `socketObjects: env.SOCKETS`, the
   * binding of a class made by `socketObject()` of `hinojs/cloudflare/objects`, whose documentation has the
   * configuration. Without it such a route stops the boot.
   */
  socketObjects?: SocketObjectNamespace
}

/** The part of Cloudflare's `ExecutionContext` that Hino uses. In a handler: `c.executionCtx`. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void
}

/** The part of the event of a Cron Trigger that Hino uses. */
export interface CronEvent {
  readonly cron: string
  readonly scheduledTime: number
  noRetry(): void
}

/** What {@link createWorker} returns, for `export default`. */
export interface WorkerExports {
  fetch(request: Request, env: Cloudflare.Env, ctx: WorkerContext): Promise<Response>
  /** Runs the `@Cron()` jobs whose expression the trigger has. */
  scheduled(event: CronEvent, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>
  /** Runs the jobs of a batch, for the adapter of {@link cloudflareQueues}. */
  queue(batch: QueueBatch, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>
}

/** How long a request waits for the boot that another one began, before it begins its own. */
const PATIENCE = 30_000

/** How long messages wait after a boot that failed: a minute, then two, then four, so that they last. */
const afterFailedBoot = (batch: QueueBatch): number =>
  Math.min(3_600, 60 * 2 ** (Math.max(1, ...batch.messages.map(({ attempts }) => attempts)) - 1))

/** What runs. What it leaves running is given to the `waitUntil` of `ctx`. */
interface Running {
  readonly ctx: WorkerContext
  /** In a Durable Object, whose `ctx` lives as long as the object: it is no invocation. */
  readonly inObject?: boolean
}
const current = new AsyncLocalStorage<Running>()

/** The request or the job that runs. `undefined` in a Durable Object. */
const invoked = (): WorkerContext | undefined => {
  const running = current.getStore()
  return running?.inObject ? undefined : running?.ctx
}

/** What workerd says when a request uses a socket, a stream or a body that another one opened. */
const FOREIGN = 'on behalf of a different request'

function isForeign(error: unknown): boolean {
  for (let depth = 0; error instanceof Error && depth < 5; depth++) {
    if (error.message.includes(FOREIGN)) return true
    error = error.cause
  }
  return false
}

/** Gives the app its bindings, and explains the one error that nobody expects who comes from Node. */
function platform(env: Cloudflare.Env, sockets: 'here' | SocketsAway | undefined): Plugin {
  let told = false
  let app: App | undefined
  return {
    name: 'cloudflare',
    providers: [{ provide: Bindings, useValue: env }],
    setup(made) {
      app = made
      made._platform = { checkCron, normalCron: normal, ...(sockets && { sockets }) }
    },
    mapError(error) {
      if (!told && isForeign(error)) {
        told = true
        app?.logger.warn(
          'A connection, stream or body that one request opened was used in another, which Cloudflare ' +
            'Workers refuse. A singleton must not keep one: open it in a provider with `scope: Scope.REQUEST` ' +
            'and close it in onRequestEnd(), or use a binding.',
        )
      }
      return undefined
    },
  }
}

/**
 * Makes a Cloudflare Worker from an application:
 *
 * ```ts
 * export default createWorker(() => ({ controllers: [UserController], plugins: [openapi()] }))
 * ```
 *
 * It takes what `createApp()` takes, or a function that returns it and is given `env`. Give a function
 * when something in the options needs `env`, a connection, a timer or a random value: outside of a request
 * Cloudflare allows none of them. The Worker needs the compatibility flag `nodejs_compat`, and a
 * compatibility date from 2026-11-17 on, or the flag `enable_request_signal`, for `input.signal`.
 *
 * The app is made with the first request, once for each isolate; requests that come meanwhile wait for
 * it. When that fails, the requests that waited fail with the error, and the next one tries again. What
 * goes on after an answer, such as a listener that nobody awaited, is given to `waitUntil`.
 *
 * A `@Cron()` job runs when the Worker's configuration has its expression as a Cron Trigger, see
 * {@link cronTriggers}, and `@Consume()` works with {@link cloudflareQueues}: when the boot fails, the
 * messages come again after a minute or more, and the error is in `console.error`. `outbox()` writes, and
 * a `@Cron()` job that calls `flush()` of `Outbox` sends.
 *
 * An isolate ends without a word: `onApplicationShutdown()` is not called. `@Interval()`, `@Timeout()`
 * and `events({ transport })` need a process that stays, and stop the boot. So does `@Socket()` without
 * `socketObjects`. `clientAddress()` is the `CF-Connecting-IP` that Cloudflare sets.
 */
export function createWorker(
  options:
    | CreateWorkerOptions
    | ((env: Cloudflare.Env) => CreateWorkerOptions | Promise<CreateWorkerOptions>),
): WorkerExports {
  if (typeof options === 'object' && options.hono) {
    // A boot that failed leaves its routes there, and the next one would add them again.
    throw new Error(
      'hino: createWorker({ hono }) needs a new Hono instance for each boot. Give a function: ' +
        'createWorker(() => ({ hono: new Hono() })).',
    )
  }
  keepBackground((work) => current.getStore()?.ctx.waitUntil(work), invoked)

  const ways = new WeakMap<App, SocketsAway>()
  /** `here` for the app inside the object, which has the sockets. */
  const make = async (env: Cloudflare.Env, here = false): Promise<App> => {
    const given = typeof options === 'function' ? await options(env) : options
    const { socketObjects, ...rest } = given
    // Asked for by its name: a binding that is missing in the configuration is `undefined`.
    const away = !here && 'socketObjects' in given ? socketsAway(socketObjects, invoked) : undefined
    // First, so that the app's own `providers` and the other plugins find the bindings.
    const plugins = [platform(env, here ? 'here' : away), ...(rest.plugins ?? [])]
    const made = await createApp({ ...rest, plugins, serve: 'on-demand' })
    if (away) ways.set(made, away)
    return made
  }

  let app: App | undefined
  let booting: Promise<App> | undefined

  const boot = async (env: Cloudflare.Env, ctx: WorkerContext): Promise<App> => {
    while (booting) {
      const other = booting
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), PATIENCE)
      })
      const made = await Promise.race([other, late]).finally(() => clearTimeout(timer))
      if (made) return made
      // Cloudflare has ended the request that made it, and with it the boot, which never settles.
      if (booting === other) booting = undefined
    }
    if (app) return app
    const mine: Promise<App> = make(env).then(async (made) => {
      if (booting === mine) {
        app = made
        return made
      }
      // It took so long that another request has made one since: there is one app, and that is it.
      await made.close()
      return boot(env, ctx)
    })
    booting = mine
    const over = () => {
      if (booting === mine) booting = undefined
    }
    // The client of the first request may leave, and the others still wait.
    ctx.waitUntil(mine.then(over, over))
    return mine
  }

  const worker: WorkerExports = {
    fetch: (request, env, ctx) =>
      current.run({ ctx }, async () => {
        const ready = app ?? (await boot(env, ctx))
        const away = ways.get(ready)
        // As it came: the middleware and the guards of the route run in the object, and not here too.
        if (away && isForSocket(ready, request, env)) return away.open(ready, request)
        cameFrom(request, request.headers.get('cf-connecting-ip'))
        const answer = Promise.resolve(ready.fetch(request, env, ctx))
        // As on Node, a handler comes to its end when the client has left.
        ctx.waitUntil(
          answer.then(
            () => {},
            () => {},
          ),
        )
        return answer
      }),

    scheduled: (event, env, ctx) =>
      current.run({ ctx }, async () => {
        const ready = app ?? (await boot(env, ctx))
        // As on Node, a job that failed waits for its next time, and those that ran beside it do not run again.
        event.noRetry()
        const run = ready._platform?.scheduled
        if (!run) {
          throw new Error(
            `hino: Cloudflare called the Cron Trigger '${event.cron}', and the app has no @Cron() job. Add ` +
              'schedule() to `plugins`, or take the trigger out of the configuration.',
          )
        }
        await run(event.cron, new Date(event.scheduledTime))
      }),

    queue: (batch, env, ctx) =>
      current.run({ ctx }, async () => {
        let ready: App
        try {
          ready = app ?? (await boot(env, ctx))
        } catch (error) {
          // Thrown, the batch would come again at once, and have no delivery left after some seconds.
          const delaySeconds = afterFailedBoot(batch)
          batch.retryAll({ delaySeconds })
          console.error(
            `hino: the app could not start for messages of the queue ${batch.queue}, which come again in ` +
              `${delaySeconds} seconds, if they have a delivery left.`,
            error,
          )
          return
        }
        const run = ready._platform?.queue
        if (!run) {
          // Thrown, so that the messages stay.
          throw new Error(
            `hino: Cloudflare brought messages of the queue ${batch.queue}, and the app cannot take them. Add ` +
              'queues({ adapter: cloudflareQueues(...) }) to `plugins`.',
          )
        }
        await run(batch)
      }),
  }
  MAKERS.set(worker, {
    make: (env) => make(env, true),
    inObject: (ctx, work) => current.run({ ctx, inObject: true }, work),
  })
  return worker
}
