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
}

export interface Listening {
  readonly server: ServerType
  readonly port: number
  readonly hostname: string
  /** Stops accepting connections, waits for requests in flight, then closes the app. Safe to call twice. */
  close(signal?: string): Promise<void>
}

/** Serves the app with `@hono/node-server` and shuts it down gracefully on SIGTERM and SIGINT. */
export function listen(app: App, options: ListenOptions = {}): Promise<Listening> {
  const signals = options.signals === false ? [] : (options.signals ?? ['SIGTERM', 'SIGINT'])
  const timeout = options.shutdownTimeout ?? 10_000

  return new Promise((resolve, reject) => {
    let closing: Promise<void> | undefined

    const shutdown = async (signal?: string): Promise<void> => {
      for (const name of signals) process.off(name, onSignal)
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
      // Last resort if something keeps the process alive after a clean shutdown was attempted.
      setTimeout(() => {
        app.logger.error('Shutdown timed out; exiting')
        process.exit(1)
      }, timeout + 2_000).unref()
      close(signal).catch((error) => {
        app.logger.error('Shutdown failed', { error })
        process.exitCode = 1
      })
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
