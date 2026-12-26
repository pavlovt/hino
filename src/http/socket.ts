import type { Context } from 'hono'
import { isHeld } from './request-scope.js'

// What a `@Socket()` route, the app and a server have to agree on. The routes themselves are in
// `hinojs/ws`; without its plugin nothing here runs.

/**
 * @internal One accepted connection, as a server gives it. The sockets of an app talk to nothing
 * else, so another runtime needs only this.
 */
export interface Wire {
  /** Writes one text frame. */
  send(text: string): void
  /** Bytes written that the system has not taken yet. */
  readonly buffered: number
  close(code: number, reason: string): void
  /** Ends the connection without a close frame. */
  cut(): void
  ping(): void
  /** Stops reading: no message, no pong and no close arrives until `resume()`. */
  pause(): void
  resume(): void
  /** These three are set before `opened` returns. `undefined` is a binary frame. */
  onMessage: (text: string | undefined) => void
  onPong: () => void
  onClose: (code: number, reason: string) => void
}

/** @internal Told once whether the socket opened. One of the two is called, and never both. */
export interface Opening {
  opened(wire: Wire): void
  /** The upgrade was answered, and the client was gone or the handshake was refused. */
  abandoned(): void
}

/**
 * @internal What a server gives a socket route: the answer to the upgrade, and later one call of
 * `opening`. `undefined` for a request that did not come through that server.
 */
export type Upgrade = (c: Context, opening: Opening) => Response | undefined | Promise<Response | undefined>

/** @internal What the `sockets()` plugin is to the app and to a server. */
export interface SocketsHost {
  readonly maxMessage: number
  /** The bytes that may wait for one side of a socket. */
  readonly maxBuffered: number
  /**
   * Whether the origin of a handshake is refused whatever the app does with it, for a place in front that
   * need not pass it on. `false` also when only a function of the app knows.
   */
  refusesOrigin(request: Request): boolean
  /** The server's way to upgrade. */
  serve(upgrade: Upgrade): void
  /** Closes every socket, and cuts what is still open after `grace`. Resolves when none is left. */
  end(grace: number): Promise<void>
  /** Resolves when no handler of a socket runs any more. */
  idle(): Promise<void>
  /** What another app asks, which has no sockets itself: see `SocketsElsewhere`. */
  deliver(route: string, room: string | null, except: readonly unknown[], frame: string): void
  signOut(caller: string): void
}

/** @internal The subprotocol that says that the next one offered is a bearer token. No other is taken. */
export const BEARER = 'hino.bearer'

/** @internal An `Upgrade` in the `env` of one request, in place of the server's: for what is no server, such as a test. */
export const UPGRADE: unique symbol = Symbol.for('hino.upgrade') as never

const UPGRADED = new WeakSet<Context>()

/** @internal The request was answered with an upgrade, whatever the status of the response object is. */
export function markUpgraded(c: Context): void {
  UPGRADED.add(c)
}

/**
 * @internal Whether the client gets the upgrade: the route gave it, and nothing in front of the
 * route has put another answer, or an error, in its place.
 */
export const isUpgraded = (c: Context): boolean => UPGRADED.has(c) && c.res.status === 200

/** @internal Whether the request lives on after its answer has begun: an open socket or `@Sse()` stream. */
export const livesOn = (c: Context): boolean => isUpgraded(c) || isHeld(c)

/** @internal The status that the client gets. A server upgrades on a response object of 200 and sends 101. */
export const sentStatus = (c: Context): number => (isUpgraded(c) ? 101 : c.res.status)
