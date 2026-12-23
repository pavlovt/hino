import type { App } from '../app.js'
import type { Class } from '../metadata.js'
import type { ClientManifest } from './index.js'

/**
 * The paths and methods behind a client, for the same map of controllers the client's type uses:
 * `createClientManifest(app, { users: UserController })`. Write the result to a JSON file
 * when the client runs elsewhere.
 */
export function createClientManifest(app: App, controllers: Record<string, Class>): ClientManifest {
  const manifest: ClientManifest = {}
  for (const [group, controller] of Object.entries(controllers)) {
    const routes: ClientManifest[string] = {}
    for (const route of app.routes()) {
      if (route.controller !== controller || typeof route.handlerName !== 'string') continue
      // `@All` has no single method, and a second route of the same handler has no second name.
      if (route.method === 'ALL' || routes[route.handlerName]) continue
      routes[route.handlerName] = { method: route.method, path: route.path }
    }
    if (Object.keys(routes).length === 0) {
      throw new Error(
        `hino: ${controller.name} (client group "${group}") has no routes in this app. Is it in \`controllers\`?`,
      )
    }
    manifest[group] = routes
  }
  return manifest
}
