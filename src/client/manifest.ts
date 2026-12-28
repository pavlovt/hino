import type { App } from '../app.js'
import type { Class } from '../metadata.js'
import type { ClientManifest } from './index.js'

/** With header or media-type versioning, the header that asks for the route's version. */
function versionHeaders(app: App, version: string | undefined): { headers?: Record<string, string> } {
  const versioning = app.versioning
  if (version === undefined || !versioning) return {}
  if (versioning.type === 'header') return { headers: { [versioning.header]: version } }
  if (versioning.type === 'media-type') {
    const parameter = `${versioning.key ?? 'v='}${version}`
    return { headers: { accept: `application/json;${parameter}, text/event-stream;${parameter}` } }
  }
  return {}
}

export interface ClientManifestOptions {
  /**
   * The version that a handler with several is called with: its route of this version, and
   * the routes without a version. Without it, the first version listed. As `apiVersion` of
   * `createOpenApiDocument()`.
   */
  apiVersion?: string
}

/**
 * The paths and methods behind a client, for the same map of controllers the client's type uses:
 * `createClientManifest(app, { users: UserController })`. Write the result to a JSON file
 * when the client runs elsewhere.
 */
export function createClientManifest(
  app: App,
  controllers: Record<string, Class>,
  options: ClientManifestOptions = {},
): ClientManifest {
  const { apiVersion } = options
  const manifest: ClientManifest = {}
  for (const [group, controller] of Object.entries(controllers)) {
    const routes: ClientManifest[string] = {}
    for (const route of app.routes()) {
      if (route.controller !== controller || typeof route.handlerName !== 'string') continue
      if (apiVersion !== undefined && route.version !== undefined && route.version !== apiVersion) continue
      // A page is for a browser, not for the client.
      if (route.kind === 'view') continue
      // `@All` has no single method, and a second route of the same handler has no second name.
      // Its own: a handler may be named `toString`, which every object has.
      if (route.method === 'ALL' || Object.hasOwn(routes, route.handlerName)) continue
      routes[route.handlerName] = {
        method: route.method,
        path: route.path,
        ...versionHeaders(app, route.version),
        ...(route.schemas.responses ? { withStatus: true as const } : {}),
        ...(route.kind === 'socket' ? { socket: true as const } : {}),
      }
    }
    if (Object.keys(routes).length === 0) {
      throw new Error(
        app.routes().some((route) => route.controller === controller && route.kind === 'view')
          ? `hino: ${controller.name} (client group "${group}") has only pages (@Render()), which the client does not call.`
          : `hino: ${controller.name} (client group "${group}") has no routes in this app. Is it in \`controllers\`?`,
      )
    }
    manifest[group] = routes
  }
  return manifest
}
