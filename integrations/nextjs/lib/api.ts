// The API for server components and server actions: the same typed client as in a browser, and a call
// goes straight to Hino in this process, without a network request.
import 'server-only'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { tracker } from 'tracker-api'
import { ClientError, trackerClient } from 'tracker-api/client'

export async function serverApi() {
  // First: it tells Next to render at request time, so a build does not start the API and its database.
  const cookie = (await cookies()).toString()
  const app = await tracker()
  return trackerClient({
    // Never contacted. Hino reads only the path.
    baseUrl: 'http://tracker.internal',
    // The guards need to know who asks.
    headers: { cookie },
    fetch: async (url, init) => app.fetch(new Request(url, init)),
  })
}

/** Loads something for a page: signed out leads to the sign-in page, and a 404 of the API is one of the page. */
export async function load<T>(read: (api: Awaited<ReturnType<typeof serverApi>>) => Promise<T>): Promise<T> {
  try {
    return await read(await serverApi())
  } catch (error) {
    if (error instanceof ClientError && error.status === 401) redirect('/sign-in')
    // 400 is an id in the URL that is none.
    if (error instanceof ClientError && [400, 404].includes(error.status)) notFound()
    throw error
  }
}

/** Who is signed in. `cache()`: the layout and the page both ask, and the session is read once. */
export const currentUser = cache(async () => (await (await serverApi()).account.me()).user)
