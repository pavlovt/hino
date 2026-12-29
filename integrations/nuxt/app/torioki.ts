// torioki, the HTTP client of the pages: what one of them has asked for is kept for the others. Its module
// (nuxt.config.ts) gives each request on the server a client of its own in place of this one, which sends the
// visitor's cookie, and answers a call of /api in this process. So on the server a call always goes through
// `useClient(api)`, `useApi` or `$api`: this client would be shared by all visitors.
import { type Client, createClient, type Invalidation } from 'torioki'
import { trackerClient } from 'tracker-api/client'

/** What a change in a project makes old. */
export const CHANGING = ['/api/projects', '/api/tasks']

/**
 * An answer is kept for as long as this because the pages of a project follow its changes: see
 * utils/follow.ts. A write drops what it may have changed, at whatever path that is.
 */
const api = createClient({ cache: { staleTime: 60_000 }, invalidates: CHANGING })
export default api

/** For `request()`, which says what a call would send. torioki sends it. */
export const calls = trackerClient()

/** The typed client over a client of torioki, for writes. `invalidates`: what they drop instead of CHANGING. */
export const typed = (client: Client, invalidates: Invalidation[] = CHANGING) =>
  trackerClient({ fetch: (url, init) => client.fetch(url, { ...init, invalidates }) })
