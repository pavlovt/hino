import type { Context } from 'hono'
import { findTargetHandler } from 'hono/utils/handler'
import type { App } from '../app.js'
import { background } from '../background.js'
import { forLog } from '../error-for-log.js'
import { ROUTE_OF, versionReader } from '../http/router.js'
import type { SocketsElsewhere } from '../on-demand.js'
import type { WorkerContext, WorkerExports } from './index.js'

/**
 * The binding of a class that `socketObject()` made, as far as Hino uses it. The one that `wrangler types`
 * writes fits, and so does one of `env.SOCKETS.jurisdiction('eu')`.
 */
export interface SocketObjectNamespace {
  getByName(name: string): object
}

/** What a Worker calls of the object. Written out, so that no types of Cloudflare are needed here. */
export interface SocketObject {
  fetch(request: Request): Promise<Response>
  roomSend(
    route: string,
    room: string | null,
    except: readonly string[],
    frame: string,
  ): void | PromiseLike<void>
  callerDisconnect(caller: string): void | PromiseLike<void>
}

/**
 * Makes the app of a Worker once more, for the object. By the Worker, for the module of the object cannot be
 * in the one of the Worker: only workerd can import it.
 */
export const MAKERS = new WeakMap<WorkerExports, Maker>()

export interface Maker {
  make(env: Cloudflare.Env): Promise<App>
  /**
   * Runs what the object does, `ctx` being that of the object. It is no invocation in the sense of
   * `invocation()`: a connection that the object opens is good for as long as the object is there, so its app
   * keeps one, as on Node. What goes on in the background is given to `ctx` all the same.
   */
  inObject<T>(ctx: WorkerContext, work: () => T): T
}

/** The one object that has all sockets of the app. */
const NAME = 'main'

/** How long before a call is made again, in milliseconds. */
const AGAIN = [20, 100] as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The way from the Worker to the object with the sockets. */
export interface SocketsAway extends SocketsElsewhere {
  /** Answers a handshake. */
  open(app: App, request: Request): Promise<Response>
}

/** `current` says which request runs: a stub is of one, and another may not use it. */
export function socketsAway(
  namespace: SocketObjectNamespace | undefined,
  current: () => WorkerContext | undefined,
): SocketsAway {
  if (typeof namespace?.getByName !== 'function') {
    throw new Error(
      'hino: `socketObjects` of createWorker() needs the binding of a Durable Object, such as `env.SOCKETS`, and ' +
        `got ${namespace === undefined ? 'undefined' : 'something else'}. Export a class of socketObject() of ` +
        '`hinojs/cloudflare/objects` from the Worker, and give it a binding in the configuration of wrangler.',
    )
  }
  const stub = () => namespace.getByName(NAME) as SocketObject
  // The calls over one stub keep their order, and those over two do not.
  const stubs = new WeakMap<WorkerContext, SocketObject>()
  const stubOfRequest = (): SocketObject => {
    const request = current()
    if (!request) return stub()
    const known = stubs.get(request) ?? stub()
    stubs.set(request, known)
    return known
  }

  return {
    async open(app, request) {
      try {
        return await stub().fetch(request)
      } catch (error) {
        // The client has left, and nobody gets the answer.
        if (request.signal?.aborted) return new Response(null, { status: 499 })
        app.logger.error('The Durable Object of the sockets did not answer', { error: forLog(error) })
        return unavailable('The sockets are not reached now')
      }
    },

    // Not again when it failed: it may have arrived, and would be sent twice.
    send: (route, room, except, frame) =>
      background(
        (async () => {
          const object = stubOfRequest()
          try {
            await object.roomSend(route, room, except, frame)
          } catch (error) {
            // A stub that has failed stays broken.
            const request = current()
            if (request && stubs.get(request) === object) stubs.delete(request)
            throw error
          }
        })(),
      ),

    disconnect: (caller) =>
      background(
        (async () => {
          for (let tries = 0; ; tries++) {
            try {
              return await stub().callerDisconnect(caller)
            } catch (error) {
              const { retryable, overloaded } = error as { retryable?: boolean; overloaded?: boolean }
              const pause = AGAIN[tries]
              if (!retryable || overloaded || pause === undefined) throw error
              await sleep(pause * (0.5 + Math.random()))
            }
          }
        })(),
      ),
  }
}

/** The answer to a handshake that has no place, in the form of Hino's errors. */
export function unavailable(detail: string): Response {
  return Response.json(
    { type: 'about:blank', title: 'Service Unavailable', status: 503, detail },
    { status: 503, headers: { 'content-type': 'application/problem+json', 'retry-after': '10' } },
  )
}

/**
 * Whether the request is a handshake for a `@Socket()` route. Any other goes on in the Worker: a plain Hono
 * handler may open a socket of its own there. So does one whose origin is refused in any case: the route
 * refuses it here, and the object has nothing to do with it.
 *
 * What decides is the first handler that would answer: a later match, such as `/rooms/:id` behind
 * `/rooms/list`, never gets the request, and neither does a route of another version.
 *
 * Only `Upgrade` is asked for. A Worker in front that calls this one with `fetch()` opens a good socket
 * without `Connection` and without `Sec-WebSocket-Key`.
 */
export function isForSocket(app: App, request: Request, env: Cloudflare.Env): boolean {
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return false
  if (!app._sockets || app._sockets.refusesOrigin(request)) return false
  const { hono, versioning } = app
  const [matched] = hono.router.match('GET', hono.getPath(request, { env }))
  const read = versioning && versionReader(versioning)
  // The readers ask for a header, and nothing else. There is no context yet.
  const asked = read?.({
    req: { header: (name: string) => request.headers.get(name) ?? undefined },
  } as unknown as Context)
  for (const [[handler, registered]] of matched) {
    const target = findTargetHandler(handler) as Function
    const route = ROUTE_OF.get(target)
    if (route) {
      // A route of another version lets the request pass.
      if (read && route.version !== undefined && route.version !== asked) continue
      return route.kind === 'socket'
    }
    // A plain handler that takes the context alone answers. One that takes `next` too may be middleware, which
    // Hono does not tell. So one that answers, as `upgradeWebSocket()` of Hono does, is handed over when it is
    // in front of a `@Socket()` route: it runs in the object, and its socket does not count for `maxSockets`.
    if (target.length === 1 || (target.length === 0 && registered.method !== 'ALL')) return false
  }
  return false
}
