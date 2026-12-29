// A built single-page app beside the API, in the same process.

import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import type { Context, Next } from 'hono'
import type { App } from '../app.js'

export interface ServeAppOptions {
  /** The folder of the build, with its `index.html`: a path, or `new URL('dist', import.meta.url)`. */
  root: string | URL
  /**
   * The files whose names have a hash of their content, so that a browser may keep them for a year: a folder of
   * the address, or a pattern of the path. One that is not there is a `404`. Default `'/assets'`, which is Vite's.
   */
  assets?: string | RegExp
  /** The paths of the API: what has no route there is a `404`, not a page. Default `'/api'`. */
  api?: string | string[]
}

const KEPT = 'public, max-age=31536000, immutable'
/** Asked for again each time, or the page would name files that a new build has not. */
const ASKED = 'no-cache'

/** A folder of the address, without the slash at its end. */
function folder(path: string, option: string): string {
  const trimmed = path.replace(/\/+$/, '')
  if (!trimmed.startsWith('/')) {
    throw new Error(`hinojs/node: serveApp() takes a path such as '/api' for \`${option}\`, not '${path}'.`)
  }
  return trimmed
}

const isUnder = (path: string, parent: string): boolean => path === parent || path.startsWith(`${parent}/`)

/** A name with a dot; `.well-known` is the one that is meant to be read. */
const isDotName = (name: string): boolean => name.startsWith('.') && name !== '.well-known'

/**
 * Whether the file that `serveStatic` would give for `path` may be given. The address does not say which file
 * that is: Windows has a second, short name for `.env` (`ENV~1`), and a link leads anywhere. So the real path
 * of the file is looked at. True when there is no file.
 */
function mayGive(root: string, path: string): boolean {
  let file = join(root, path)
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html')
    statSync(file)
  } catch {
    return true
  }
  try {
    const inside = relative(realpathSync.native(root), realpathSync.native(file))
    const [first] = inside.split(sep)
    return first !== '..' && !isAbsolute(inside) && !inside.split(sep).some(isDotName)
  } catch {
    return false
  }
}

/**
 * Serves a built single-page app for every `GET` that no route of `app` answers: its files, and `index.html`
 * for every address of a page. A path of the API, a missing file, a dotfile and what a link leads to outside
 * `root` are a `404`. Call it after
 * every route and middleware of your own, and before `listen()`: what is registered on `app.hono` before it
 * comes first, and can answer, or call `next()` and change the response.
 *
 * A file is missing, and no page, when its path is under `assets`, or ends in an extension and the request
 * does not ask for `text/html`, as a browser does when it opens an address.
 */
export function serveApp(app: App, options: ServeAppOptions): void {
  const root = resolve(options.root instanceof URL ? fileURLToPath(options.root) : options.root)
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`hinojs/node: serveApp() found no index.html in ${root}. Build the app first.`)
  }
  const apis = [options.api ?? '/api'].flat().map((path) => folder(path, 'api'))
  const assets = options.assets ?? '/assets'
  const hashed = typeof assets === 'string' ? folder(assets, 'assets') : assets
  const isHashed = (path: string): boolean =>
    typeof hashed === 'string' ? isUnder(path, hashed) : path.search(hashed) !== -1

  const file = serveStatic({
    root,
    onFound: (found, c) => {
      // `index.html` is never kept, whatever `assets` says.
      c.header('cache-control', isHashed(c.req.path) && !found.endsWith('index.html') ? KEPT : ASKED)
    },
  })
  const page = serveStatic({
    root,
    path: 'index.html',
    onFound: (_, c) => c.header('cache-control', ASKED),
  })
  const none: Next = async () => {}

  app.hono.get('*', async (c: Context, next: Next) => {
    const { path } = c.req
    if (apis.some((api) => isUnder(path, api)) || path.split('/').some(isDotName)) return next()
    if (!mayGive(root, path)) return next()
    const found = await file(c, none)
    if (found) return found
    const isFile = /\.[^/.]+$/.test(path) && !c.req.header('accept')?.includes('text/html')
    if (isHashed(path) || isFile) return next()
    return page(c, next)
  })
}
