import type { Handle } from '@sveltejs/kit/hooks'
import { stopTracker } from 'tracker-api'

// A page is drawn for one person, so nothing may keep it, the browser included: Back would show it after a
// sign-out. The answers of /api have their own rules.
export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event)
  if (!event.url.pathname.startsWith('/api/') && !response.headers.has('cache-control')) {
    response.headers.set('cache-control', 'private, no-store')
  }
  return response
}

// adapter-node has finished its requests. Now the API can close its database.
process.on('sveltekit:shutdown', stopTracker)
