import { createClient, ToriokiError } from 'torioki'
import { CHANGING, ClientError, trackerClient } from 'tracker-api/client'

/**
 * The client of the browser. On the server it is never used itself: `provideTorioki` puts one of the
 * request in its place, with that visitor's cookie, so take it with `injectClient(api)` or `query(api, …)`.
 */
export const api = createClient({
  // Kept for as long as this because the pages of a project follow its changes: see `follow` in page.ts.
  cache: { staleTime: 60_000 },
  invalidates: CHANGING,
  // The event of a write of this page then loads nothing a second time.
  writeId: true,
  // The errors of Hino's client, so that `messageOf` of tracker-api reads them. better-auth has its
  // sentence in `message`, and Hino in `detail`.
  mapError: (error) => {
    if (!(error instanceof ToriokiError) || !error.response) return error
    const problem = error.data as { message?: string } | undefined
    return new ClientError(error.response.status, { detail: problem?.message, ...problem }, error.response)
  },
})

/**
 * Makes the calls, typed by the controllers, and sends nothing: `calls.tasks.get.request(…)`. A `query` takes such
 * a call, and `client.send` sends it.
 */
export const calls = trackerClient()

/** A value of the URL's query, which can also be missing or a list. */
export const text = (value: unknown) => (typeof value === 'string' ? value : '')
