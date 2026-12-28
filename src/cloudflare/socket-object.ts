import { DurableObject } from 'cloudflare:workers'
import type { Context } from 'hono'
import type { App } from '../app.js'
import { cameFrom } from '../http/client-address.js'
import { BEARER, isUpgraded, type Opening, UPGRADE, type Upgrade, type Wire } from '../http/socket.js'
import type { WorkerExports } from './index.js'
import { MAKERS, type SocketObject, unavailable } from './sockets.js'

export interface SocketObjectOptions {
  /**
   * How many sockets may be open at once. One more is refused with 503. Default 2000: an object has 128 MB of
   * memory for the application and all its sockets. An idle one takes 10 to 20 KB, besides what its method
   * keeps and what waits for a slow client, which is up to `maxBuffered` of `sockets()`.
   */
  maxSockets?: number
}

/**
 * What {@link socketObject} returns: a class to extend and to export from the Worker. The methods that Hino
 * calls are in its type, so that a method of yours does not take the place of one by mistake.
 */
export type SocketObjectClass = new (
  ctx: ConstructorParameters<typeof DurableObject>[0],
  env: Cloudflare.Env,
) => DurableObject<Cloudflare.Env> & SocketObject

/** The WebSocket of workerd, as far as it is used here. */
interface ServerSocket {
  readonly readyState: number
  readonly bufferedAmount?: number
  accept(): void
  send(text: string): void
  close(code: number, reason: string): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  addEventListener(type: 'close', listener: (event: { code: number; reason: string }) => void): void
  addEventListener(type: 'error', listener: (event: { message?: string }) => void): void
}
declare const WebSocketPair: new () => { 0: object; 1: ServerSocket }

const OPEN = 1
/** So often a line in the log says that sockets are refused, in milliseconds. */
const TOLD_EVERY = 60_000
/** What a message that waits takes besides its text, about: many small ones are much, too. */
const ENTRY = 100
/**
 * What is sent to a client when nothing went either way since the last time: a message without an event. It
 * is JSON, so that a client which parses each frame does not fail, and none knows an event by no name.
 * Hino's own drops it.
 */
const STILL_HERE = '{}'

/**
 * Makes the Durable Object class that has the sockets of a Worker's app. Its `@Socket()` methods run in
 * one object, the same for all clients, and mean there what they mean on Node:
 *
 * ```ts
 * import { createWorker } from 'hinojs/cloudflare'
 * import { socketObject } from 'hinojs/cloudflare/objects'
 *
 * const worker = createWorker((env) => ({
 *   controllers: [ChatController],
 *   plugins: [sockets()],
 *   socketObjects: env.SOCKETS,
 * }))
 * export default worker
 * export class HinoSockets extends socketObject(worker) {}
 * ```
 *
 * It needs a binding and an entry in the configuration of wrangler:
 *
 * ```jsonc
 * "durable_objects": { "bindings": [{ "name": "SOCKETS", "class_name": "HinoSockets" }] },
 * "exports": { "HinoSockets": { "type": "durable-object", "storage": "sqlite" } }
 * ```
 *
 * A Worker that has a `migrations` list already adds
 * `{ "tag": "sockets", "new_sqlite_classes": ["HinoSockets"] }` to it, in the place of `exports`.
 *
 * The object makes the app a second time, from the function that `createWorker()` got, so a singleton there
 * is not the one of the HTTP routes. The Worker hands it each handshake for a `@Socket()` route: middleware,
 * guards and validation run in the object. `Sockets` reaches it from a request, a `@Cron()` job and a
 * `@Consume()` method alike; those jobs themselves run in the Worker and never in the object.
 *
 * One object answers about 1,000 requests a second. Each handshake for such a route is one, also one that a
 * guard refuses, and so is each send and `disconnect()` from the Worker. Only a foreign origin is refused
 * before it, when `origins` of `sockets()` is a list or left out: put a rate limiting rule of Cloudflare in
 * front of the route when anyone can reach it.
 *
 * A client that sends nothing and gets nothing is sent `{}` every half minute: Cloudflare closes a connection
 * on which nothing moves. A client of your own ignores a message without an `event`.
 *
 * The object stays in memory, and is paid for, as long as one socket is open. A deployment ends all sockets
 * without a close frame and without `onClose`: the client sees 1006, and Hino's own connects again.
 *
 * Its methods are for `Sockets` alone. While a deployment goes on, an old Worker may call a new object and a
 * new Worker an old one, so Hino only ever adds methods and never changes what one means.
 */
export function socketObject(worker: WorkerExports, options: SocketObjectOptions = {}): SocketObjectClass {
  const maker = MAKERS.get(worker)
  if (!maker) {
    throw new Error(
      'hino: socketObject() takes what createWorker() returned, before anything is put around it.',
    )
  }
  const { maxSockets = 2_000 } = options
  if (!Number.isSafeInteger(maxSockets) || maxSockets < 1) {
    throw new Error(
      `hino: socketObject(): \`maxSockets\` is ${maxSockets}. It is a whole number, at least 1.`,
    )
  }

  return class HinoSockets extends DurableObject<Cloudflare.Env> implements SocketObject {
    /** Of this object, and not of the module: the Worker may run in the same isolate, with another app. */
    #booting: Promise<App> | undefined
    #app: App | undefined
    /** Sockets that are open, and handshakes that are not answered yet. */
    #taken = 0
    #toldAt = 0

    #boot(): Promise<App> {
      this.#booting ??= maker!.make(this.env).then(
        (app) => {
          this.#app = app
          return app
        },
        (error) => {
          // The next handshake tries again.
          this.#booting = undefined
          throw error
        },
      )
      return this.#booting
    }

    fetch(request: Request): Promise<Response> {
      return maker!.inObject(this.ctx, () => this.#answer(request))
    }

    async #answer(request: Request): Promise<Response> {
      if (this.#taken >= maxSockets) {
        this.#sayFull()
        return unavailable('Too many open sockets')
      }
      this.#taken++
      let free = () => {
        free = () => {}
        this.#taken--
      }
      let hasPlace = false
      try {
        const app = this.#app ?? (await this.#boot())
        return await this.#open(
          app,
          request,
          () => {
            hasPlace = true
          },
          () => free(),
        )
      } finally {
        // Also after a 101 of a handler in front of the route: nobody says when that socket ends.
        if (!hasPlace) free()
      }
    }

    /** Calls `opened` when it answers with a socket of the route, and `over` when that one has ended. */
    async #open(app: App, request: Request, opened: () => void, over: () => void): Promise<Response> {
      const headers = new Headers(request.headers)
      // Cloudflare has taken the handshake, whatever it says of the connection to the client.
      headers.set('connection', 'Upgrade')
      const asked = new Request(request, { headers })
      cameFrom(asked, headers.get('cf-connecting-ip'))

      const taken: Array<{ c: Context; opening: Opening }> = []
      let answered = false
      const upgrade: Upgrade = (c, opening) => {
        // Something in front of the route, such as `timeout()`, has answered before the route did.
        if (answered) opening.abandoned()
        else taken.push({ c, opening })
        return new Response(null)
      }
      const answer = await app.fetch(asked, { ...this.env, [UPGRADE]: upgrade }, this.ctx)
      answered = true
      const [route] = taken
      if (!route) return answer
      if (!isUpgraded(route.c)) {
        route.opening.abandoned()
        return answer
      }
      const pair = new WebSocketPair()
      route.opening.opened(wireOf(pair[1], app, over, (work) => maker!.inObject(this.ctx, work)))
      const sent = new Headers(answer.headers)
      // Wherever it stands among those offered, as on Node.
      if (
        headers
          .get('sec-websocket-protocol')
          ?.split(',')
          .some((one) => one.trim() === BEARER)
      ) {
        sent.set('sec-websocket-protocol', BEARER)
      }
      const upgraded = new Response(null, {
        status: 101,
        headers: sent,
        webSocket: pair[0],
      } as ResponseInit)
      opened()
      return upgraded
    }

    #sayFull(): void {
      const now = Date.now()
      if (now - this.#toldAt < TOLD_EVERY) return
      this.#toldAt = now
      this.#app?.logger.warn(
        'The Durable Object of the sockets is full, and refuses more with 503. See `maxSockets` of ' +
          'socketObject(). This is logged once a minute.',
        { maxSockets },
      )
    }

    /** @internal Without an app no socket is open, and there is nobody to send to. */
    roomSend(route: string, room: string | null, except: readonly string[], frame: string): void {
      maker!.inObject(this.ctx, () => this.#app?._sockets?.deliver(route, room, except, frame))
    }

    /** @internal */
    callerDisconnect(caller: string): void {
      maker!.inObject(this.ctx, () => this.#app?._sockets?.signOut(caller))
    }
  }
}

/**
 * @internal Takes the socket, and calls `over` once when it has ended. What the socket says is heard in
 * `within`: each message is an event of its own for Cloudflare, without the async context of the handshake.
 */
export function wireOf(
  socket: ServerSocket,
  app: App,
  over: () => void,
  within: (work: () => void) => void = (work) => work(),
): Wire {
  const { maxMessage, maxBuffered } = app._sockets!
  /** What came while the connection reads nothing: this socket cannot be paused. */
  const held: string[] = []
  let heldSize = 0
  let paused = false
  let ended: { code: number; reason: string } | undefined
  let told = false
  /** Whether anything went either way since the last `ping()`. */
  let moved = false

  const tell = () => {
    if (told || !ended) return
    told = true
    held.length = 0
    over()
    wire.onClose(ended.code, ended.reason)
  }
  /** As on Node, what came before the end is handled before it. */
  const end = (code: number, reason: string) => {
    ended ??= { code, reason }
    if (!paused) tell()
  }
  /** Now, though a handler still runs: it may never end. */
  const refuse = (code: number, reason: string) => {
    close(code, reason)
    ended = { code, reason }
    tell()
  }
  const close = (code: number, reason: string) => {
    // It throws for a connection that broke meanwhile.
    try {
      socket.close(code, reason)
    } catch {}
  }

  const wire: Wire = {
    send(text) {
      if (ended || socket.readyState !== OPEN) return
      moved = true
      socket.send(text)
    },
    get buffered() {
      return socket.bufferedAmount ?? 0
    },
    close,
    cut() {
      // There is no way to end it without a close frame.
      ended ??= { code: 1006, reason: '' }
      close(1013, '')
      tell()
    },
    // An object cannot send one, and no frame of its own is answered. So this cannot tell that a client is
    // gone: it gives Cloudflare something to write, and keeps a connection in use from being closed as idle.
    ping() {
      // The client has left, and a handler that still runs has kept that from being heard.
      if (ended) return tell()
      if (!moved) wire.send(STILL_HERE)
      moved = false
      wire.onPong()
    },
    pause() {
      paused = true
    },
    resume() {
      paused = false
      while (!paused && held.length > 0) {
        const text = held.shift()!
        heldSize -= ENTRY + Buffer.byteLength(text)
        wire.onMessage(text)
      }
      if (!paused) tell()
    },
    onMessage: () => {},
    onPong: () => {},
    onClose: () => {},
  }

  const hear = (data: unknown) => {
    if (ended) return
    moved = true
    const text = typeof data === 'string' ? data : undefined
    const size = text === undefined ? sizeOf(data) : Buffer.byteLength(text)
    if (size > maxMessage) {
      close(1009, '')
      end(1009, '')
    } else if (!paused) {
      wire.onMessage(text)
    } else if (text === undefined) {
      refuse(1003, 'Binary messages are not taken')
    } else if (heldSize > maxBuffered) {
      app.logger.info('A socket was closed: too many messages waited for a handler that still runs')
      refuse(1008, 'Too many messages')
    } else {
      held.push(text)
      heldSize += ENTRY + size
    }
  }
  socket.addEventListener('message', ({ data }) => within(() => hear(data)))
  socket.addEventListener('close', ({ code, reason }) => within(() => end(code, reason)))
  // No `close` comes after it. One for a message above Cloudflare's own limit, and the rest for connections
  // that broke.
  socket.addEventListener('error', ({ message = '' }) =>
    within(() => end(/too large/i.test(message) ? 1009 : 1006, '')),
  )
  socket.accept()
  return wire
}

const sizeOf = (data: unknown): number => {
  const { size, byteLength } = data as { size?: number; byteLength?: number }
  return size ?? byteLength ?? 0
}
