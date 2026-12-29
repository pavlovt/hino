// torioki, the HTTP client of the pages: what one of them has asked for is kept for the others. Its module
// (nuxt.config.ts) gives each request on the server a client of its own in place of this one, which sends the
// visitor's cookie, and answers a call of /api in this process. So on the server a call always goes through
// `useClient(api)`, `useApi` or `$api`: this client would be shared by all visitors.
import { createClient } from 'torioki'
import { CHANGING, trackerClient } from 'tracker-api/client'

export default createClient({
  // Kept for as long as this because the pages of a project follow its changes: see composables/useLive.ts.
  cache: { staleTime: 60_000 },
  // A write drops what it may have changed, at whatever path that is.
  invalidates: CHANGING,
  // The event of a write of this page then loads nothing a second time.
  writeId: true,
})

/** For `request()`, which says what a call would send. torioki sends it. */
export const calls = trackerClient()
