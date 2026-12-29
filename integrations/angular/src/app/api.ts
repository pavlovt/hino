import type { ClientRequest } from 'hinojs/client'
import { type Client, type ClientOptions, createClient, ToriokiError } from 'torioki'
import { ClientError, trackerClient } from 'tracker-api/client'

/** What the pages show. A write drops all of it, so what is on the screen is loaded again. */
export const SHOWN = ['/api/projects', '/api/tasks']

/**
 * The client of the browser. On the server it is never used itself: `provideTorioki` puts one of the
 * request in its place, with that visitor's cookie, so take it with `injectClient(api)` or `query(api, …)`.
 */
export const api = createClient({
  // Long enough for a guard and its page to share one answer.
  cache: { staleTime: 1000 },
  invalidates: SHOWN,
  // The errors of Hino's client, so that `messageOf` of tracker-api reads them. better-auth has its
  // sentence in `message`, and Hino in `detail`.
  mapError: (error) => {
    if (!(error instanceof ToriokiError) || !error.response) return error
    const problem = error.data as { message?: string } | undefined
    return new ClientError(error.response.status, { detail: problem?.message, ...problem }, error.response)
  },
})

/** Makes the calls, typed by the controllers, and sends nothing: `calls.tasks.get.request(…)`. */
export const calls = trackerClient()

/** Sends such a call through the client. A `query` takes the call as it is. */
export const send = <T>(client: Client, { url, ...call }: ClientRequest<T>, options?: ClientOptions) =>
  client<T>(url, { ...call, ...options })

/** The tasks of a board. One function, so that the guard and the page make the same call. */
export const tasksOf = (projectId: string, search: string, assignee: string) =>
  calls.projectTasks.list.request({
    params: { projectId },
    query: { search: search || undefined, assignee: assignee || undefined },
  })

/** A value of the URL's query, which can also be missing or a list. */
export const text = (value: unknown) => (typeof value === 'string' ? value : '')
