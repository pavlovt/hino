// Views with BraceML: the app's view renderer, made from a folder of `.braceml` files.
// It reads files, so it needs a runtime with a file system: Node, Bun or Deno.
import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { compileHtmlFile, createRenderer } from '@braceml/html/node'
import type { Context } from 'hono'
import type { Plugin } from '../app.js'
import { VIEW_RENDERER, type ViewRenderer } from '../http/view.js'

type Globals = Record<string, unknown>

export interface BracemlOptions {
  /** The folder of the views: `@Render('posts/list')` renders `<views>/posts/list.braceml`. */
  views: string
  /** Folders searched for components, in order. Default: the views folder. */
  components?: string | string[]
  /**
   * Values that every view and component reads by name: the site's name, helper functions.
   * A function is called for each request with its `Context`, for values such as the
   * signed-in user. A view's own data overrides a global of the same name.
   */
  globals?: Globals | ((c: Context) => Globals | Promise<Globals>)
  /**
   * The views that show an error, by status, and `default` for the rest:
   * `{ 404: 'not-found', default: 'error' }`. Used for an error on a `@Render()` route, and
   * for a request that matches no route and accepts `text/html`. The view's data is the
   * problem: `status`, `title`, `detail`, and `errors` for a validation error.
   */
  errorViews?: { [status: number]: string; default?: string }
  /**
   * Keep compiled views without checking their files for changes. Default: `true` when
   * `NODE_ENV` is `production`. Without it a view is compiled again when its file changes.
   */
  cache?: boolean
  /** Throw for a name that is in neither the data nor the globals, where a view would print nothing. */
  strict?: boolean
}

/**
 * Renders the views of `@Render()` routes and the error pages with BraceML:
 * `createApp({ plugins: [braceml({ views: './views' })] })`. Every view that a `@Render()`
 * or `errorViews` names is compiled at boot, so a missing view or a syntax error stops the
 * boot, not the first request. Needs `@braceml/html`.
 */
export function braceml(options: BracemlOptions): Plugin {
  const { views, components, globals, errorViews, cache, strict } = options
  // An empty one, as from a missing variable, would be the working directory.
  if (!views)
    throw new Error(
      'hino: braceml() needs `views`, the folder of the views. For the working directory write `.`.',
    )
  const perRequest = typeof globals === 'function' ? globals : undefined
  const settings = {
    ...(cache === undefined ? {} : { cache }),
    ...(strict === undefined ? {} : { strict }),
  }
  const renderer = createRenderer({
    views,
    ...(components === undefined ? {} : { components }),
    ...(globals && !perRequest ? { globals: globals as Globals } : {}),
    ...settings,
  })
  const root = resolve(views)

  /** Compiles the view without rendering it. Throws when it is missing, outside or has a mistake. */
  const check = (name: string) => {
    const file = join(root, name.endsWith('.braceml') ? name : `${name}.braceml`)
    if (!existsSync(file)) throw new Error(`there is no ${file}`)
    // As the renderer decides it for each request: by the real places, behind links.
    const way = relative(realpathSync.native(root), realpathSync.native(file))
    if (way === '..' || way.startsWith(`..${sep}`) || isAbsolute(way)) {
      throw new Error(`${file} is outside the views folder ${root}`)
    }
    compileHtmlFile(file, { components: components ?? root, ...(strict === undefined ? {} : { strict }) })
  }

  const viewRenderer: ViewRenderer = {
    render: perRequest
      ? async (name, data, c) => renderer.render(name, data, await perRequest(c))
      : (name, data) => renderer.render(name, data),
    check,
    ...(errorViews ? { errorView: (status: number) => errorViews[status] ?? errorViews.default } : {}),
  }

  return {
    name: 'braceml',
    providers: [{ provide: VIEW_RENDERER, useValue: viewRenderer }],
    setup() {
      for (const name of new Set(Object.values(errorViews ?? {}))) {
        // `{ 404: undefined }` names no view.
        if (name === undefined) continue
        try {
          check(name)
        } catch (error) {
          throw new Error(
            `hino: braceml(): the error view '${name}' cannot be used: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          )
        }
      }
    },
  }
}
