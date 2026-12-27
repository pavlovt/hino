import type { Handle, ServerInit } from '@sveltejs/kit/hooks'
import { stopStore, store } from 'store-api'

// At the start of the server, not at the first request: an empty database is migrated and filled.
export const init: ServerInit = async () => {
  await store()
}

// Each page has the name and the cart of the visitor in its header, so no cache may keep it. SvelteKit says
// so for the data of a `load`, but not for the HTML. The answers of /api have their own rules.
export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event)
  if (!event.url.pathname.startsWith('/api/') && !response.headers.has('cache-control')) {
    response.headers.set('cache-control', 'private, no-store')
  }
  return response
}

// adapter-node says so when it stops.
process.on('sveltekit:shutdown', () => void stopStore())
