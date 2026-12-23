import type { Server } from 'node:http'
import { type ServerType, serve } from '@hono/node-server'
import type { App } from '../app.js'

export interface ListenOptions {
  /** Default 3000. Use 0 for a free port. */
  port?: number
  hostname?: string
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

export interface Listening {
  readonly server: ServerType
  readonly port: number
  readonly hostname: string
  /**
   * Waits `shutdownDelay`, stops accepting connections, waits for requests in flight, then
   * closes the app. Safe to call twice.
   */
  close(signal?: string): Promise<void>
}

/** Serves the app with `@hono/node-server` and shuts it down gracefully on SIGTERM and SIGINT. */
export function listen(app: App, options: ListenOptions = {}): Promise<Listening> {
  const signals = options.signals === false ? [] : (options.signals ?? ['SIGTERM', 'SIGINT'])
  const timeout = options.shutdownTimeout ?? 10_000
  const delay = options.shutdownDelay ?? 0
  const closeTimeout = options.closeTimeout ?? 10_000

  return new Promise((resolve, reject) => {
    let closing: Promise<void> | undefined

    const shutdown = async (signal?: string): Promise<void> => {
      for (const name of signals) process.off(name, onSignal)
      app.beginShutdown()
      if (delay > 0) await new Promise((done) => setTimeout(done, delay))
      const http = server as Server
      const closed = new Promise<void>((done) => server.close(() => done()))
      http.closeIdleConnections?.()
      // An open stream is a request in flight that may never finish by itself.
      void app.endStreams()
      // A response that began before the shutdown keeps its connection alive when it ends, so
      // connections are closed as they become idle, not only once.
      const sweep = setInterval(() => http.closeIdleConnections?.(), 50)
      const force = setTimeout(() => http.closeAllConnections?.(), timeout)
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

    const server = serve(
      { fetch: app.fetch, port: options.port ?? 3000, hostname: options.hostname },
      (info) => {
        server.off('error', reject)
        for (const name of signals) process.on(name, onSignal)
        app.logger.info('Listening', { port: info.port, address: info.address })
        resolve({ server, port: info.port, hostname: info.address, close })
      },
    )
    server.once('error', reject)
  })
}
