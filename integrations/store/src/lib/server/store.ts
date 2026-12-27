// The back end of the store, mounted in SvelteKit's server: no second server runs.
import type { RequestEvent } from '@sveltejs/kit'
import { store } from 'store-api'

/**
 * Answers a request for /api. The store counts tries of sign-in by the visitor's address, and only SvelteKit
 * knows it here.
 */
export async function answer(event: RequestEvent): Promise<Response> {
  const address = event.getClientAddress()
  // better-auth's own routes read the header. What the browser sent in it is replaced.
  const headers = new Headers(event.request.headers)
  headers.set('x-forwarded-for', address)
  // Hino reads the other end of the connection from the second argument, in the shape that Deno gives it.
  // Without `trustProxy` it reads no header for the address.
  const app = await store()
  return app.fetch(new Request(event.request, { headers }), { remoteAddr: { hostname: address } })
}
