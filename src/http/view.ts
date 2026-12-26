import type { Context } from 'hono'
import { createToken } from '../di/tokens.js'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import {
  InternalServerErrorException,
  type ProblemDetails,
  type ProblemRenderer,
  sendProblem,
} from './exceptions.js'

/**
 * Turns a view's name and its data into HTML. `@Render()` and error pages use the one the app
 * provides under `VIEW_RENDERER`; the `braceml()` plugin of `hinojs/braceml` provides one.
 */
export interface ViewRenderer {
  /** The HTML of the view `view` with `data`. `c` is the request, for values such as the signed-in user. */
  render(view: string, data: Record<string, unknown>, c: Context): string | Promise<string>
  /**
   * Called at boot for every view that a `@Render()` names. Throw when the view does not
   * exist or cannot be compiled, so that the app does not start with a page that cannot be shown.
   */
  check?(view: string): void | Promise<void>
  /**
   * The view that shows an error with this status, or nothing for the problem document.
   * The view's data is the problem: `status`, `title`, `detail` and, for a validation error, `errors`.
   */
  errorView?(status: number): string | undefined
}

/** The app's view renderer: `{ provide: VIEW_RENDERER, useValue: renderer }`, or a plugin that does it. */
export const VIEW_RENDERER = createToken<ViewRenderer>('VIEW_RENDERER')

interface ViewRoute {
  readonly method: string
  readonly path: string
  readonly controller: Class
  readonly handlerName: string | symbol
  readonly view?: string | undefined
  readonly status: number
  readonly headers: ReadonlyArray<readonly [name: string, value: string]>
  readonly redirect?: { url: string; status: number } | undefined
}

const describe = (route: ViewRoute) =>
  `${route.method} ${route.path} (${route.controller.name}.${String(route.handlerName)})`

/** Stops the boot for a `@Render()` without a renderer, and for a view the renderer cannot use. */
export async function checkViews(
  routes: readonly ViewRoute[],
  renderer: ViewRenderer | undefined,
): Promise<void> {
  const first = routes[0]
  if (!first) return
  if (!renderer) {
    throw new Error(
      `hino: ${describe(first)} has @Render('${first.view}'), but the app has no view renderer. ` +
        'Add the braceml() plugin from hinojs/braceml, or a provider for VIEW_RENDERER.',
    )
  }
  const checked = new Set<string>()
  for (const route of routes) {
    const view = route.view!
    if (checked.has(view)) continue
    checked.add(view)
    try {
      await renderer.check?.(view)
    } catch (error) {
      throw new Error(
        `hino: ${describe(route)}: the view '${view}' cannot be used: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
  }
}

/**
 * Whether it has the header by itself. `@hono/node-server` gives a `Response` without a type this one
 * as soon as its headers are read, and `c.text()` always does: nobody chose it.
 */
function has({ headers }: Response, name: string): boolean {
  const value = headers.get(name)
  return value !== null && !(name.toLowerCase() === 'content-type' && value === 'text/plain; charset=UTF-8')
}

/**
 * A `Response` that a handler returned, with the headers of `@Header()` that it does not have itself.
 * They may be why nobody caches it, so they are not left out without a word.
 */
export function withHeaders(
  response: Response,
  headers: ReadonlyArray<readonly [name: string, value: string]>,
): Response {
  // A `Response` cannot be made with 101, and nobody reads the headers of a socket.
  if (headers.length === 0 || response.status === 101) return response
  const missing = headers.filter(([name]) => !has(response, name))
  if (missing.length === 0) return response
  // A copy: the headers of a response of `fetch()` cannot be changed, and one may be sent twice.
  const own = new Response(response.body, response)
  for (const [name, value] of missing) own.headers.set(name, value)
  return own
}

/** The last step of a `@Render()` route: the handler's result is the view's data. */
export function compileView(
  route: ViewRoute,
  renderer: ViewRenderer,
  logger: Logger,
): (c: Context, value: unknown) => Response | Promise<Response> {
  const { status, headers, redirect } = route
  const view = route.view!
  return (c, value) => {
    if (value instanceof Response) return withHeaders(value, headers)
    for (const [name, headerValue] of headers) c.header(name, headerValue)
    if (redirect) return c.redirect(redirect.url, redirect.status as 302)
    if (value !== undefined && value !== null && (typeof value !== 'object' || Array.isArray(value))) {
      logger.forRequest(c).error("A @Render() handler returns the view's data: an object, or nothing", {
        route: describe(route),
        returned: Array.isArray(value) ? 'array' : typeof value,
      })
      throw new InternalServerErrorException()
    }
    const html = renderer.render(view, (value ?? {}) as Record<string, unknown>, c)
    return typeof html === 'string'
      ? c.html(html, status as 200)
      : html.then((text) => c.html(text, status as 200))
  }
}

/**
 * The page for an error, when the renderer has a view for its status. What the app answers otherwise,
 * `renderProblem` or the problem document, also when that view fails: an error page must not fail
 * the response.
 */
export async function renderErrorView(
  renderer: ViewRenderer,
  problem: ProblemDetails,
  headers: Record<string, string> | undefined,
  c: Context,
  logger: Logger,
  renderProblem?: ProblemRenderer,
  thrown?: unknown,
): Promise<Response> {
  const view = renderer.errorView?.(problem.status)
  if (view !== undefined) {
    try {
      const html = await renderer.render(view, { ...problem }, c)
      const merged = new Headers(headers)
      merged.set('content-type', 'text/html; charset=UTF-8')
      return new Response(html, { status: problem.status, headers: merged })
    } catch (error) {
      logger
        .forRequest(c)
        .error('The error view could not be rendered', { view, status: problem.status, error: forLog(error) })
    }
  }
  return sendProblem(problem, headers, c, logger, renderProblem, thrown)
}
