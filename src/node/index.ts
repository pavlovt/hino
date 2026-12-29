import type { Server } from 'node:http'
import { type ServerType, serve } from '@hono/node-server'
import type { App } from '../app.js'
import { forLog } from '../error-for-log.js'
import { isOpenSocket, isWebSocket, type WebSocketOption, websocket } from './sockets.js'

export { type ServeAppOptions, serveApp } from './serve-app.js'
export { type WebSocketOption, websocket } from './sockets.js'

export interface ShutdownOptions {
  /** Signals that start a graceful shutdown. Default `['SIGTERM', 'SIGINT']`; `false` installs none. */
  signals?: NodeJS.Signals[] | false
  /**
   * Milliseconds to wait for requests in flight, and for handlers of socket messages, before their
   * connections are cut. Default 10000.
   */
  shutdownTimeout?: number
  /**
   * Milliseconds between the start of a shutdown and the moment the server stops taking
   * connections. During them the readiness endpoint answers `503` and requests are served as
   * usual, so a load balancer can stop sending requests first. Default 0. In Kubernetes, a few
   * seconds: a little more than the readiness probe's period.
   */
  shutdownDelay?: number
  /**
   * Milliseconds that the app has to close after the server stopped: open streams, queue
   * consumers, shutdown hooks. After a signal, a shutdown that takes longer than the delay,
   * the timeout and this ends the process with code 1. Default 10000.
   */
  closeTimeout?: number
}

export interface ListenOptions extends ShutdownOptions {
  /** Default 3000. Use 0 for a free port. */
  port?: number
  hostname?: string
  /**
   * Milliseconds that a request may take to arrive, its body included. Node answers a slower
   * one with `408` and closes the connection. Default 300000, five minutes, which a large upload
   * may need more than. 0 is no limit: then a client that sends a byte now and then keeps its
   * connection for ever, unless a proxy in front stops it.
   */
  requestTimeout?: number
  /**
   * Milliseconds that a connection with no request in flight stays open. Node's default is 5000.
   * Behind a load balancer make it longer than the balancer's idle time (an AWS Application Load
   * Balancer: 60 seconds, so 65_000), or the balancer may send a request on a connection that is
   * just closing and answer it with a `502`. A shutdown does not wait for it. 0 is no limit.
   */
  keepAliveTimeout?: number
}

export interface Shutdown {
  /**
   * Waits `shutdownDelay`, stops accepting connections, waits for requests in flight, then
   * closes the app. Safe to call twice.
   */
  close(signal?: string): Promise<void>
}

export interface Listening extends Shutdown {
  readonly server: ServerType
  readonly port: number
  readonly hostname: string
}

/** What `gracefulShutdown` needs of a server: `http.Server`, `https.Server` and `Http2Server` have it. */
export interface ClosableServer {
  close(callback?: (error?: Error) => void): unknown
  closeIdleConnections?(): void
  closeAllConnections?(): void
}

/** The longest time of a timer: a longer one, and one that is no number, ends at once. */
const LONGEST = 2_147_483_647

/**
 * A time of the shutdown, as a timer takes it. Not refused, as `createApp` refuses such a time: an app that
 * has one has started until now.
 */
function timeOf(app: App, name: string, given: number | undefined, standard: number): number {
  const value = given ?? standard
  const time = Number(value)
  if (time >= 0 && time <= LONGEST) return time
  const taken = Number.isNaN(time) ? standard : time < 0 ? 0 : LONGEST
  app.logger.warn(`hino: ${name} is no time of a timer, which is from 0 to ${LONGEST} milliseconds.`, {
    given: String(value),
    taken,
  })
  return taken
}

/**
 * The shutdown of `listen()` for a server you made yourself: one that also serves what is not
 * the app (pages, files, another handler), or that has TLS options of its own. Give it the
 * server that `app.fetch` answers through. On a signal, and when `close()` is called, it stops
 * taking connections, lets requests in flight finish, ends open streams and sockets, and closes
 * the app.
 * The signal listeners are installed at once; `close()` removes them.
 */
export function gracefulShutdown(app: App, server: ClosableServer, options: ShutdownOptions = {}): Shutdown {
  const signals = options.signals === false ? [] : (options.signals ?? ['SIGTERM', 'SIGINT'])
  const timeout = timeOf(app, 'shutdownTimeout', options.shutdownTimeout, 10_000)
  const delay = timeOf(app, 'shutdownDelay', options.shutdownDelay, 0)
  const closeTimeout = timeOf(app, 'closeTimeout', options.closeTimeout, 10_000)
  let closing: Promise<void> | undefined
  const connections = app._sockets ? connectionsOf(server) : undefined

  const shutdown = async (signal?: string): Promise<void> => {
    for (const name of signals) process.off(name, onSignal)
    app.beginShutdown()
    if (delay > 0) await new Promise((done) => setTimeout(done, delay))
    // Also called for a server that never listened or is closed already: there is nothing to wait for.
    const closed = new Promise<void>((done) => server.close(() => done()))
    server.closeIdleConnections?.()
    // An open stream is a request in flight that may never finish by itself.
    // `app.close()` waits for the same end, and logs when it fails.
    app.endStreams().catch(() => {})
    // `server.close()` waits for the sockets, and `closeAllConnections()` does not know them. Their
    // handlers get the time of a request in flight: after a socket has closed they may still write.
    const sockets = app._sockets
    const handled = app.endSockets().then(
      () => sockets?.idle(),
      () => {},
    )
    // A response that began before the shutdown keeps its connection alive when it ends, so
    // connections are closed as they become idle, not only once.
    const sweep = setInterval(() => server.closeIdleConnections?.(), 50)
    let force: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((resolve) => {
      force = setTimeout(() => {
        server.closeAllConnections?.()
        // An upgrade that is not answered yet is no request for Node any more, and not a WebSocket either.
        for (const connection of connections ?? []) if (!isOpenSocket(connection)) connection.destroy()
        resolve()
      }, timeout)
    })
    await closed
    if (sockets) await Promise.race([handled, late])
    clearInterval(sweep)
    clearTimeout(force)
    await app.close(signal)
  }

  const close = (signal?: string): Promise<void> => {
    closing ??= shutdown(signal)
    return closing
  }

  const onSignal = (signal: NodeJS.Signals): void => {
    app.logger.info('Shutting down', { signal })
    // Last resort if the shutdown itself does not end: the delay, the requests in flight,
    // and then the app's own closing.
    const lastResort = setTimeout(
      () => {
        app.logger.error('Shutdown timed out; exiting')
        process.exit(1)
      },
      Math.min(delay + timeout + closeTimeout, LONGEST),
    )
    lastResort.unref()
    close(signal)
      .catch((error) => {
        app.logger.error('Shutdown failed', { error: forLog(error) })
        process.exitCode = 1
      })
      // A shutdown that ended is not one that timed out, whatever keeps the process alive.
      .finally(() => clearTimeout(lastResort))
  }

  for (const name of signals) process.on(name, onSignal)
  return { close }
}

type Connection = import('node:net').Socket

/**
 * The connections that a server has. Not from its `upgrade` event: the adapter answers refusals only
 * while it is the one listener of that.
 */
function connectionsOf(server: ClosableServer): Set<Connection> {
  const connections = new Set<Connection>()
  const { on, setSecureContext } = server as Partial<import('node:https').Server>
  const event = setSecureContext ? 'secureConnection' : 'connection'
  on?.call(server, event, (connection: Connection) => {
    connections.add(connection)
    connection.once('close', () => connections.delete(connection))
  })
  return connections
}

/**
 * Serves the app with `@hono/node-server` and shuts it down gracefully on SIGTERM and SIGINT. An
 * app with `@Socket()` routes takes WebSockets too, and needs the `ws` package.
 */
export async function listen(app: App, options: ListenOptions = {}): Promise<Listening> {
  if (!app.serving) {
    throw new Error(
      'hino: listen() for an app that was made with `serve: false`: its consumers and schedules never ' +
        'started. Make the app that serves without it.',
    )
  }
  // Only for an app with sockets: without them there is nothing to wait for or to install.
  const sockets = app._sockets && (await websocket(app))
  return start(app, options, sockets)
}

function start(app: App, options: ListenOptions, sockets: WebSocketOption | undefined): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const { requestTimeout, keepAliveTimeout } = options
    // Only what was set: an option that is `undefined` would replace Node's default. Node checks
    // the values. `headersTimeout` needs no change: it runs while a request arrives, not between them.
    const timeouts = {
      ...(requestTimeout === undefined ? {} : { requestTimeout }),
      ...(keepAliveTimeout === undefined ? {} : { keepAliveTimeout }),
    }
    const server = serve(
      {
        fetch: app.fetch,
        port: options.port ?? 3000,
        hostname: options.hostname,
        ...(Object.keys(timeouts).length === 0 && !sockets
          ? {}
          : {
              serverOptions: {
                ...timeouts,
                ...(sockets ? { shouldUpgradeCallback: isWebSocket } : {}),
              },
            }),
        ...(sockets ? { websocket: sockets } : {}),
      } as Parameters<typeof serve>[0],
      (info) => {
        server.off('error', reject)
        // Only now: a port that is taken leaves no signal listener behind.
        const { close } = gracefulShutdown(app, server as Server, options)
        if (sockets && !('shouldUpgradeCallback' in server)) {
          app.logger.warn(
            'This version of Node gives every request that offers another protocol, such as `Upgrade: h2c`, to the ' +
              'WebSocket server, which answers it with a 400. Node 22.21 and 24.9 do not.',
            { version: process.version },
          )
        }
        app.logger.info('Listening', { port: info.port, address: info.address })
        resolve({ server, port: info.port, hostname: info.address, close })
      },
    )
    server.once('error', reject)
  })
}
