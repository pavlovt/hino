import type { Server } from 'node:http'
import { type ServerType, serve } from '@hono/node-server'
import type { App } from '../app.js'

export interface ShutdownOptions {
  /** Signals that start a graceful shutdown. Default `['SIGTERM', 'SIGINT']`; `false` installs none. */
  signals?: NodeJS.Signals[] | false
  /** Milliseconds to wait for requests in flight before their connections are cut. Default 10000. */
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

/**
 * The shutdown of `listen()` for a server you made yourself: one that also serves what is not
 * the app (pages, files, another handler), or that has TLS options of its own. Give it the
 * server that `app.fetch` answers through. On a signal, and when `close()` is called, it stops
 * taking connections, lets requests in flight finish, ends open streams, and closes the app.
 * The signal listeners are installed at once; `close()` removes them.
 */
export function gracefulShutdown(app: App, server: ClosableServer, options: ShutdownOptions = {}): Shutdown {
  const signals = options.signals === false ? [] : (options.signals ?? ['SIGTERM', 'SIGINT'])
  const timeout = options.shutdownTimeout ?? 10_000
  const delay = options.shutdownDelay ?? 0
  const closeTimeout = options.closeTimeout ?? 10_000
  let closing: Promise<void> | undefined

  const shutdown = async (signal?: string): Promise<void> => {
    for (const name of signals) process.off(name, onSignal)
    app.beginShutdown()
    if (delay > 0) await new Promise((done) => setTimeout(done, delay))
    // Also called for a server that never listened or is closed already: there is nothing to wait for.
    const closed = new Promise<void>((done) => server.close(() => done()))
    server.closeIdleConnections?.()
    // An open stream is a request in flight that may never finish by itself.
    void app.endStreams()
    // A response that began before the shutdown keeps its connection alive when it ends, so
    // connections are closed as they become idle, not only once.
    const sweep = setInterval(() => server.closeIdleConnections?.(), 50)
    const force = setTimeout(() => server.closeAllConnections?.(), timeout)
    await closed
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
      delay + timeout + closeTimeout,
    )
    lastResort.unref()
    close(signal)
      .catch((error) => {
        app.logger.error('Shutdown failed', { error })
        process.exitCode = 1
      })
      // A shutdown that ended is not one that timed out, whatever keeps the process alive.
      .finally(() => clearTimeout(lastResort))
  }

  for (const name of signals) process.on(name, onSignal)
  return { close }
}

/** Serves the app with `@hono/node-server` and shuts it down gracefully on SIGTERM and SIGINT. */
export function listen(app: App, options: ListenOptions = {}): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const server = serve(
      {
        fetch: app.fetch,
        port: options.port ?? 3000,
        hostname: options.hostname,
        ...(options.requestTimeout === undefined
          ? {}
          : { serverOptions: { requestTimeout: options.requestTimeout } }),
      },
      (info) => {
        server.off('error', reject)
        // Only now: a port that is taken leaves no signal listener behind.
        const { close } = gracefulShutdown(app, server as Server, options)
        app.logger.info('Listening', { port: info.port, address: info.address })
        resolve({ server, port: info.port, hostname: info.address, close })
      },
    )
    server.once('error', reject)
  })
}
