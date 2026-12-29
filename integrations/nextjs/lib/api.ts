// The API for server components and server actions. torioki gives each request a client of its own, which
// sends the visitor's cookie, and a call goes straight to Hino in this process, without a network request.
import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { ToriokiError } from 'torioki'
import { requestClient } from 'torioki/next'
import { tracker } from 'tracker-api'
import { ClientError, trackerClient } from 'tracker-api/client'

/**
 * The client of the present request. What it keeps is this request's alone, so two parts of a page that
 * ask the same make one call, and no visitor gets what was fetched for another. Never use the client of
 * torioki.ts on the server: that one would be shared by all.
 */
const requestApi = requestClient({
  // Never contacted. Hino reads only the path.
  origin: 'http://tracker.internal',
  cache: { staleTime: 60_000 },
  fetch: async (request) => (await tracker()).fetch(request),
})

/** The typed client, for what stays on the server: pages that it draws, and writes. */
export const serverApi = () => trackerClient({ fetch: requestApi().fetch })

/** What `request()` of the typed client gives. */
type Asked<T> = { url: string; method: string; headers: Record<string, string>; '~data'?: T }

/** Makes a call whose answer the browser gets too: `answers()` has it. */
export function ask<T>({ url, ...call }: Asked<T>): Promise<T> {
  return requestApi()<T>(url, call)
}

/** For `<Hydrate>`: the answers of `ask`, so that the browser does not ask again. */
export const answers = () => requestApi().dehydrate()

/** Loads something for a page: signed out leads to the sign-in page, and a 404 of the API is one of the page. */
export async function load<T>(read: (api: ReturnType<typeof serverApi>) => Promise<T>): Promise<T> {
  try {
    return await read(serverApi())
  } catch (error) {
    if (!(error instanceof ClientError || error instanceof ToriokiError)) throw error
    if (error.status === 401) redirect('/sign-in')
    // 400 is an id in the URL that is none.
    if (error.status === 400 || error.status === 404) notFound()
    throw error
  }
}

/** Who is signed in. The layout and the page both ask, and the session is read once. */
export const currentUser = async () => (await serverApi().account.me()).user
