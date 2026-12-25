import type { App } from '../app.js'
import { type Opening, UPGRADE, type Upgrade, type Wire } from '../http/socket.js'

/** A message of the server, as the client gets it. */
interface Message {
  event: string
  data: unknown
}

/** The client's side of a socket that {@link connect} opened. */
export interface TestSocket {
  /** Sends an event, as any client may: neither the name nor the data is checked here. */
  send(event: string, data?: unknown): void
  /** A frame as it is, for what a broken client sends. Bytes are a binary frame. */
  sendRaw(frame: string | Uint8Array): void
  /**
   * The next message that no `next()` has returned yet, or the next with this event; the others
   * stay for a later call. Rejects after a second, and when the socket has ended without it.
   */
  next(event?: string): Promise<Message>
  /** Everything received so far. */
  readonly messages: readonly Message[]
  /** Settles when the socket has ended, with what the client is told. */
  readonly closed: Promise<{ code: number; reason: string }>
  close(code?: number, reason?: string): void
}

/** The upgrade was refused: a guard, a schema, the origin, a limit, or the route's method. */
export class SocketRefused extends Error {
  override name = 'SocketRefused'
  readonly status: number

  constructor(
    /** With its body, which a real server does not send. */
    readonly response: Response,
  ) {
    super(`The socket was refused with status ${response.status}`)
    this.status = response.status
  }
}

const WAIT = 1_000

/**
 * Opens a socket to a route without a server, through the app's real chain: middleware, guards
 * and validation run. Rejects with {@link SocketRefused} when the upgrade is refused.
 */
export async function connect(
  app: App,
  path: string,
  init: { headers?: Record<string, string> } = {},
): Promise<TestSocket> {
  let opening: Opening | undefined
  let answered = false
  const upgrade: Upgrade = (_c, given) => {
    // Something in front of the route, such as `timeout()`, has answered before the route did.
    if (answered) given.abandoned()
    else opening = given
    return new Response(null)
  }
  const headers = new Headers(init.headers)
  headers.set('connection', 'Upgrade')
  headers.set('upgrade', 'websocket')
  const request = new Request(new URL(path, 'http://localhost'), { headers })
  const response = await app.fetch(request, { [UPGRADE]: upgrade })
  answered = true
  if (!opening) throw new SocketRefused(response)
  const { wire, socket } = pair(app._sockets?.maxMessage ?? Number.POSITIVE_INFINITY)
  opening.opened(wire)
  return socket
}

/** Both ends of a connection in memory. What one end sends the other has at once. */
function pair(maxMessage: number): { wire: Wire; socket: TestSocket } {
  const messages: Message[] = []
  const unread: Message[] = []
  const waiting = new Set<() => void>()
  let ended: { code: number; reason: string } | undefined
  let tellClosed!: (closed: { code: number; reason: string }) => void
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    tellClosed = resolve
  })
  /** What the server has not read, because it paused. */
  const held: Array<() => void> = []
  let paused = false

  const changed = () => {
    for (const look of [...waiting]) look()
  }
  const end = (code: number, reason: string) => {
    if (ended) return false
    ended = { code, reason }
    tellClosed(ended)
    changed()
    return true
  }
  const toServer = (action: () => void) => {
    if (paused) held.push(action)
    else action()
  }

  const wire: Wire = {
    buffered: 0,
    send(text) {
      if (ended) return
      const message = JSON.parse(text) as Message
      messages.push(message)
      unread.push(message)
      changed()
    },
    close(code, reason) {
      // The client answers with the same code.
      if (end(code, reason)) queueMicrotask(() => toServer(() => wire.onClose(code, reason)))
    },
    cut() {
      end(1006, '')
    },
    ping: () => toServer(() => wire.onPong()),
    pause() {
      paused = true
    },
    resume() {
      paused = false
      while (!paused && held.length > 0) held.shift()!()
    },
    onMessage: () => {},
    onPong: () => {},
    onClose: () => {},
  }

  const socket: TestSocket = {
    messages,
    closed,
    send: (event, data) => socket.sendRaw(JSON.stringify({ event, data })),
    sendRaw(frame) {
      if (ended) return
      const text = typeof frame === 'string' ? frame : undefined
      const size = typeof frame === 'string' ? Buffer.byteLength(frame) : frame.byteLength
      toServer(() => {
        if (size <= maxMessage) wire.onMessage(text)
        else if (end(1009, '')) wire.onClose(1009, '')
      })
    },
    next(event) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(`No ${what} came in ${WAIT} ms`), WAIT)
        const what = event === undefined ? 'message' : `message "${event}"`
        const done = () => {
          clearTimeout(timer)
          waiting.delete(look)
        }
        const fail = (why: string) => {
          done()
          const had = messages.map((message) => message.event).join(', ') || 'none'
          reject(new Error(`${why}. Received so far: ${had}.`))
        }
        const look = () => {
          const index = unread.findIndex((message) => event === undefined || message.event === event)
          if (index >= 0) {
            done()
            resolve(unread.splice(index, 1)[0]!)
          } else if (ended) {
            fail(`The socket ended with ${ended.code} ${ended.reason || '(no reason)'}, and no ${what} came`)
          }
        }
        waiting.add(look)
        look()
      })
    },
    close(code = 1000, reason = '') {
      if (end(code, reason)) toServer(() => wire.onClose(code, reason))
    },
  }
  return { wire, socket }
}
