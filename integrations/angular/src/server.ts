// The one process: Hino answers /api, better-auth's routes included, the build's files come from the
// disk, and Angular renders everything else.
import { join, relative } from 'node:path'
import { AngularAppEngine, createRequestHandler } from '@angular/ssr'
import { isMainModule } from '@angular/ssr/node'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { gracefulShutdown } from 'hinojs/node'
import { Hono } from 'hono'
import { tracker } from 'tracker-api'

const url = process.env['APP_URL']
// Angular renders pages for these hosts only, and answers any other with a 400.
const pages = new AngularAppEngine({ allowedHosts: url ? [new URL(url).hostname] : [] })
const files = relative(process.cwd(), join(import.meta.dirname, '../browser'))

/** Whether Angular can read the path. It throws for `/%`, and for `//x`, which names a host. */
function readable(path: string) {
  try {
    decodeURIComponent(path)
    return !path.startsWith('//')
  } catch {
    return false
  }
}

const server = new Hono()
server.all('/api/*', async (c) => (await tracker()).fetch(c.req.raw))
server.use(async (c, next) => (readable(new URL(c.req.url).pathname) ? next() : c.text('Bad request', 400)))
server.get(
  // Only a path with a file's ending: `/` is a page, and no folder of the build.
  '/:file{.+\\.\\w+}',
  serveStatic({
    root: files,
    // The build puts a hash of the content in these names, so another content has another name.
    onFound: (path, c) => {
      if (/-[A-Z0-9]{8}\.(js|css)$/.test(path)) c.header('cache-control', 'public, max-age=31536000, immutable')
    },
  }),
)
server.all('*', async (c) => (await pages.handle(c.req.raw)) ?? c.notFound())
server.onError((error, c) => {
  // A visitor who left before the page was ready is no error.
  if (!c.req.raw.signal.aborted) console.error(error)
  return c.text('Something went wrong', 500)
})

/** `ng serve` answers with this. */
export const reqHandler = createRequestHandler((request) => server.fetch(request))

// `ng build` loads this file too, to find the routes, and must not start anything.
if (isMainModule(import.meta.url)) {
  const app = await tracker()
  const port = Number(process.env['PORT'] ?? 3000)
  const listening = serve({ fetch: server.fetch, port }, () => console.log(`Listening on port ${port}`))
  // On SIGTERM and SIGINT: requests in flight finish, open streams end, and the database closes.
  gracefulShutdown(app, listening)
}
