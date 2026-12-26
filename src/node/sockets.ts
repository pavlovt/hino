import type { IncomingMessage } from 'node:http'
import * as adapter from '@hono/node-server'
import type { WebSocket } from 'ws'
import type { App } from '../app.js'
import { BEARER, type Upgrade, type Wire } from '../http/socket.js'

type ServerOptions = Parameters<typeof adapter.createAdaptorServer>[0]

/**
 * The `websocket` option of `serve()` and `createAdaptorServer()` of `@hono/node-server`. An older
 * version within the peer range has none, and there this must not be an error of the types.
 */
export type WebSocketOption = ServerOptions extends { websocket?: infer W } ? NonNullable<W> : never

/** The connections that are a WebSocket now, which the shutdown leaves to `app.endSockets()`. */
const OPEN = new WeakSet<object>()
export const isOpenSocket = (connection: object): boolean => OPEN.has(connection)

/**
 * With sockets, Node gives every request that has an `Upgrade` header to the adapter, which refuses
 * all but WebSockets: also a plain request whose client, such as Java's, offers `h2c`. This makes
 * it an ordinary request again. Node has it since 22.21 and 24.9; an older one does not ask.
 * A handshake is a GET, and the adapter would make one of a request with any other method.
 */
export const isWebSocket = (request: IncomingMessage): boolean =>
  request.method === 'GET' && request.headers.upgrade?.toLowerCase() === 'websocket'

/**
 * For a server you make yourself:
 * `createAdaptorServer({ fetch: app.fetch, websocket: await websocket(app) })`. `undefined` for an
 * app without socket routes. `listen()` does this itself. Needs the `ws` package.
 */
export async function websocket(app: App): Promise<WebSocketOption | undefined> {
  const host = app._sockets
  if (!host) return undefined
  if (typeof adapter.upgradeWebSocket !== 'function') {
    throw new Error(
      'hino: the app has a @Socket() route, and this version of @hono/node-server cannot open WebSockets. ' +
        'Install @hono/node-server 2.1.13 or later.',
    )
  }
  const { WebSocketServer } = await import('ws').catch((cause) => {
    throw new Error(
      'hino: the app has a @Socket() route, and the package `ws` is not installed. Add it: npm install ws',
      { cause },
    )
  })
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: host.maxMessage,
    // It costs memory for each socket, and a small message could unpack to a large one.
    perMessageDeflate: false,
    handleProtocols: (offered) => (offered.has(BEARER) ? BEARER : false),
  })

  const upgrade: Upgrade = async (c, opening) => {
    const env = c.env as { incoming?: IncomingMessage; outgoing?: unknown } | undefined
    const connection = env?.incoming?.socket
    // One with an `outgoing` is an ordinary request: this server has no upgrade event for it.
    if (!connection || env?.outgoing !== undefined) return undefined
    // After the answer the handshake can still fail, and nobody says so but the connection itself.
    let settled = false
    const gone = () => {
      if (settled) return
      settled = true
      opening.abandoned()
    }
    if (connection.destroyed) {
      gone()
      return new Response(null)
    }
    connection.once('close', gone)
    let wire: Wire | undefined
    let tooLarge = false
    const answer = (await adapter.upgradeWebSocket(c, {
      onOpen(_event, context) {
        connection.off('close', gone)
        if (settled) return
        settled = true
        const socket = context.raw as WebSocket
        OPEN.add(connection)
        wire = wireOf(socket)
        opening.opened(wire)
        socket.on('pong', () => wire!.onPong())
      },
      onMessage: ({ data }) => wire?.onMessage(typeof data === 'string' ? data : undefined),
      // `ws` closes the socket after an error, so the close is what counts. It tells the client why,
      // and this side only that the connection is gone.
      onError(event) {
        const { error } = event as Event & { error?: { code?: string } }
        tooLarge = error?.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'
      },
      onClose: ({ code, reason }) => wire?.onClose(tooLarge ? 1009 : code, reason),
    })) as Response | undefined
    if (answer?.status === 200) return answer
    // It has no socket for this request, so nothing would be heard of it again.
    connection.off('close', gone)
    gone()
    return undefined
  }
  host.serve(upgrade)
  return { server }
}

function wireOf(socket: WebSocket): Wire {
  return {
    // As bytes: Node counts a text that waits by its characters, and `buffered` is in bytes.
    send: (text) => socket.send(Buffer.from(text), { binary: false }),
    get buffered() {
      return socket.bufferedAmount
    },
    close: (code, reason) => socket.close(code, reason),
    cut: () => socket.terminate(),
    ping: () => socket.ping(),
    pause: () => socket.pause(),
    resume: () => socket.resume(),
    onMessage: () => {},
    onPong: () => {},
    onClose: () => {},
  }
}
