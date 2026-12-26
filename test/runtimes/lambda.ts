/** Hino on AWS Lambda, as docs/runtimes.md shows it. */
import { handle } from '@hono/aws-lambda'
import { type App, createApp } from 'hinojs'
import { options } from './app.js'

let booting: Promise<App> | undefined

/** One app for each instance of the function, outside the handler. A boot that failed is tried again. */
function boot(): Promise<App> {
  booting ??= createApp({
    ...options(),
    serve: false, // no schedule, consumer or relay: the instance is frozen between invocations
    trustProxy: 1, // the gateway or balancer adds the client's address to X-Forwarded-For
  }).catch((error: unknown) => {
    booting = undefined
    throw error
  })
  return booting
}

// Boots while Lambda starts the instance. When that fails, the first invocation boots again.
await boot().catch((error: unknown) => console.error('The app did not boot', error))

// Without a registered extension Lambda gives no time to shut down, so no hook can be counted on.
process.once('SIGTERM', () => {
  void booting?.then((app) => app.close('SIGTERM')).finally(() => process.exit(0))
})

export const handler = async (event: Parameters<ReturnType<typeof handle>>[0], context?: any) =>
  handle((await boot()).hono)(event, context)
