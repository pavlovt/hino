# Next.js

Hino runs inside the Next.js server and answers everything under `/api`. Server components and server
actions call it in the same process, and client components call it over HTTP, all with one typed client.
[torioki](https://pavlovt.github.io/projects/torioki/), an HTTP client with a cache, sends the calls.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/nextjs), which was made with Next.js 16
and the App Router and torioki 0.31.1. Its `README` one folder up says how to start it.

## Set up

Add the package with the API to the web app:

```json
{
  "dependencies": {
    "tracker-api": "workspace:*",
    "next": "^16.5.3",
    "react": "^19.3.1",
    "react-dom": "^19.3.1",
    "server-only": "^0.0.1",
    "torioki": "^0.31.1"
  }
}
```

Next.js puts server code into bundles. Tell it to leave out Hino and the libraries of the API:

```ts no-check
// next.config.ts
import type { NextConfig } from 'next'

export default {
  serverExternalPackages: [
    'hinojs',
    'hono',
    'better-auth',
    '@better-auth/drizzle-adapter',
    'drizzle-orm',
    '@electric-sql/pglite',
    'pg',
  ],
} satisfies NextConfig
```

Your own package does not belong in the list. Next.js bundles the packages of a workspace even when they are named here, and that is
fine, since it is compiled already. Libraries do belong in it. Without `hinojs`, the build stops with
`Module not found`, because Hino imports optional packages that you may not have installed.

## The route

One file sends every request under `/api` to Hino:

```ts no-check
// app/api/[[...path]]/route.ts
import { tracker } from 'tracker-api'

const handler = async (request: Request) => (await tracker()).fetch(request)

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT }
```

Add a method here when your API uses another one. Next.js answers those that are not exported with `405`.

### The address of the visitor

Next.js does not tell a route the address of the connection. It writes it into `X-Forwarded-For`, but only when the
request has no such header. So the number for [`trustProxy`](rate-limiting.md#the-clients-address) is that of the proxies in front of Next.js,
`1` for one that adds to the header or replaces it.

**Without a proxy** `trustProxy: 1` works too, but a visitor who sends the header chooses an address, and gets around a
[rate limit](rate-limiting.md). Put a proxy in front, and let nobody reach Next.js past it.

The client for the server, below, starts a request of its own. Give it the header, in the `fetch` of `requestClient`:

```ts no-check
import { headers } from 'next/headers'

// in lib/api.ts:
fetch: async (request) => {
  const from = (await headers()).get('x-forwarded-for')
  if (from) request.headers.set('x-forwarded-for', from)
  return (await tracker()).fetch(request)
},
```

## Load data in a page

torioki gives each request a client of its own with `requestClient`. It sends the visitor's cookie, and its `fetch` calls
Hino directly:

```ts no-check
// lib/api.ts
import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { ToriokiError } from 'torioki'
import { requestClient } from 'torioki/next'
import { tracker } from 'tracker-api'
import { ClientError, trackerClient } from 'tracker-api/client'

const requestApi = requestClient({
  // Never contacted. Hino reads only the path.
  origin: 'http://tracker.internal',
  cache: { staleTime: 60_000 },
  fetch: async (request) => (await tracker()).fetch(request),
})

/** The typed client, for what stays on the server: pages that it draws, and writes. */
export const serverApi = () => trackerClient({ fetch: requestApi().fetch })
```

What the client keeps is this request's alone. So two parts of a page that ask the same make one call, and no visitor
gets what was fetched for another. It needs no `scope`. **On the server, never use a client that a module exports**,
such as the one for the browser [below](#the-board-in-the-browser): all visitors would share it. Asking for the client
reads the headers of the request, which also tells Next.js to render the page for each request.

What the API refuses should become what Next.js has for it: a redirect, or the "not found" page. The typed client
throws a `ClientError`, and torioki itself a `ToriokiError`:

```ts no-check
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
```

A page then says only what it needs:

```tsx no-check
// app/tasks/[id]/page.tsx
export default async function TaskPage({ params }: PageProps<'/tasks/[id]'>) {
  const { id } = await params
  const task = await load((api) => api.tasks.get({ params: { id } }))
  return <h1>{task.title}</h1>
}
```

## The board in the browser

A page that only the server draws gains little from torioki: its answers last one request. In the example, one page shows
the same data again and again, a filter at a time: the board of a project. The server draws its first view, and hands its
answers to the browser, which then asks by itself.

The browser has a client of its own, and Hino's typed client says what a call would send, with `request()` (Hino 0.62.0
or newer):

```ts no-check
// lib/torioki.ts
import { createClient } from 'torioki'
import { trackerClient } from 'tracker-api/client'

/** An answer is kept for as long as this because the page follows the project: see "Live updates". */
export const api = createClient({ cache: { staleTime: 60_000 } })

/** For `request()`, which says what a call would send. torioki sends it. */
const calls = trackerClient()

/** What the board asks for. The server and the browser take it from here: an answer is known by its call. */
export const projectCall = (id: string) => calls.projects.get.request({ params: { id } })
```

On the server, the page makes the same calls with the client of the request. Only these answers reach the browser:
calls through `api.fetch`, such as those of the typed client, are kept on the server and never handed over.

```ts no-check
// lib/api.ts, continued
import type { ReadyCall } from 'torioki'

/** Makes a call whose answer the browser gets too: `answers()` has it. */
export const ask = <T>(call: ReadyCall<T>): Promise<T> => requestApi().send(call)

/** For `<Hydrate>`: the answers of `ask`, so that the browser does not ask again. */
export const answers = () => requestApi().dehydrate()
```

```tsx no-check
// app/projects/[id]/page.tsx
import { Hydrate } from 'torioki/react'

export default async function BoardPage({ params, searchParams }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  // ... `filter` from searchParams
  await load(() => Promise.all([ask(projectCall(id)), ask(tasksCall(id, filter))]))
  return (
    <Providers>
      <Hydrate data={answers()}>
        <Board id={id} />
      </Hydrate>
    </Providers>
  )
}
```

`<ToriokiProvider>`, in a `'use client'` file, gives each render on the server a client of its own in place of `api`. Put
it in the page that has queries, not in the layout: every page would then load torioki.

```tsx no-check
// components/providers.tsx
'use client'

import type { ReactNode } from 'react'
import { ToriokiProvider } from 'torioki/react'
import { api } from '@/lib/torioki'

export function Providers({ children }: { children: ReactNode }) {
  return <ToriokiProvider client={api}>{children}</ToriokiProvider>
}
```

The board is a client component with `useQuery`. A filter that was shown before is there at once:

```tsx no-check
const { current: project, error: noProject } = useQuery(api, projectCall(id))
const { current: tasks = [], error: noTasks } = useQuery(api, tasksCall(id, { search, assignee }), {
  keepPrevious: true,
})
```

A `useQuery` that is refused gives its error, not the "not found" page by itself. The
[board](https://github.com/pavlovt/hino/blob/main/integrations/nextjs/components/board.tsx) turns a `ToriokiError`
with `401` into a redirect and `400` or `404` into `notFound()`: the project was deleted, or this person was removed.

## Change data

A server action calls the same client. The browser can send anything to an action, so let the API check the values, and return its
message to the form:

```ts no-check
// lib/actions.ts
'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { messageOf } from 'tracker-api/client'
import { serverApi } from './api'

export type FormState = { error?: string; done?: number }

async function change(work: (api: ReturnType<typeof serverApi>) => Promise<unknown>): Promise<FormState> {
  try {
    await work(serverApi())
  } catch (error) {
    return { error: messageOf(error) }
  }
  refresh()
  return { done: Date.now() }
}

export async function addTask(projectId: string, _state: FormState, form: FormData) {
  const body = { title: String(form.get('title') ?? '') }
  return change((api) => api.projectTasks.create({ params: { projectId }, body }))
}
```

`refresh()` renders the page again, so it shows the change. Call `redirect()` outside the `try`: it works by throwing.

The form is a client component with `useActionState`. It also works before the JavaScript has loaded:

```tsx no-check
'use client'

export function ActionForm({ action, submit, resets = false, children }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <form action={run} onReset={(event) => (!state.done || !resets) && event.preventDefault()}>
      {children}
      {state.error && <p role="alert">{state.error}</p>}
      <button type="submit" disabled={pending}>{submit}</button>
    </form>
  )
}
```

**A server action writes on the server, so the client of the browser does not know.** So a form of a page that
keeps answers drops them when its action has ended, also when the action led to another page. The live stream would tell
it too, but not when it is down. And it does: the write was the server's, so the event has no id of the browser, and
drops the answers once more. The form has this inside:

```tsx no-check
import { useFormStatus } from 'react-dom'
import { CHANGING } from 'tracker-api/client' // ['/api/projects', '/api/tasks']

function Drops() {
  const { pending } = useFormStatus()
  useEffect(() => {
    if (pending) return () => void api.invalidate(CHANGING)
  }, [pending])
  return null
}
```

torioki can also tell the browser what the action dropped, with `actionDrops` of `requestClient` and `useActionDrops()`.
It does so in a cookie, and after an action that sets one Next.js loads every link of the page ahead again. In the
example, where each of those reads the session, that was 24 more calls of the API in a short visit.

The example has that in a [form of its own](https://github.com/pavlovt/hino/blob/main/integrations/nextjs/components/change-form.tsx),
so that the pages without kept answers, such as the sign-in, do not load torioki.

React empties a form after its action, also when the action refused the values. The `onReset` line keeps what the person
typed, and empties a form that adds something after a success. The
[whole component](https://github.com/pavlovt/hino/blob/main/integrations/nextjs/components/action-form.tsx)
also resets the fields.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the route above already reaches it. Sign in from the browser with
better-auth's own client, so that its answer can set the cookie:

```tsx no-check
import { createAuthClient } from 'better-auth/react'

const authClient = createAuthClient()

const result = await authClient.signIn.email({ email, password })
if (!result.error) window.location.assign('/projects')
```

The page is loaded anew, for two reasons: the layout was rendered for somebody who was not signed in, and nothing that
was fetched for somebody else may stay in the memory of the page. Sign out the same way, and only when it worked:

```ts no-check
const { error } = await authClient.signOut().catch((error: unknown) => ({ error }))
if (error) setFailed(true) // Say so: the visitor may still be signed in.
else window.location.assign('/sign-in')
```

better-auth's client gives a refusal as `error` and does not throw, and throws only when there was no answer at all.

### A session that is renewed

better-auth renews a session once a day, by whichever request comes first, and the answer has a new cookie. When that
request is a call of a server component, the cookie is lost: a component cannot set one. The database says that the
session is new, so no later one that day sends the cookie either, and a person who loads a page every day is signed out seven
days after the sign-in. So read the session before the page is rendered, in the proxy, which can set a cookie:

```ts no-check
// proxy.ts, beside the folder app
import { getSessionCookie } from 'better-auth/cookies'
import { type NextRequest, NextResponse } from 'next/server'
import { tracker } from 'tracker-api'

export async function proxy(request: NextRequest) {
  const response = NextResponse.next()
  // A guest has nothing to renew, and costs no call.
  if (!getSessionCookie(request)) return response
  const headers = { cookie: request.headers.get('cookie') ?? '' }
  const answer = await (await tracker()).fetch(new Request('http://tracker.internal/api/me', { headers }))
  for (const cookie of answer.headers.getSetCookie()) {
    response.headers.append('set-cookie', cookie)
    // Also for a static page or a file of public/: a cache that others share would give them this session.
    response.headers.set('cache-control', 'private, no-store')
  }
  return response
}

export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static/|_next/image).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch', value: '1' }],
    },
  ],
}
```

- **The price is one more read of the session for each page** of somebody who is signed in. Any route of yours that reads
  the session will do in place of `/api/me`.
- **The `missing` condition leaves out what a link loads ahead.** For a page that reads cookies, with no `loading.js`
  and without Partial Prefetching, Next.js renders nothing for such a request, so nothing renews there, and the proxy
  would only read the session once for each link on the screen. With a `loading.js` or Partial Prefetching, remove the
  condition: the layout is then rendered ahead, and that would renew the session unseen. A full prefetch
  (`prefetch={true}`) does not have the header, and passes through the proxy.
- **Keep the `cache-control` line.** The `matcher` also takes static pages, the files of `public/` and the icons, whose
  answers any cache may keep. With a cookie in it, such an answer would hand one person's session to others.
- **A host may run the proxy apart from the pages.** The API then starts a second time there, so it needs a database that
  both can reach, and not PGlite.
- **A request of the browser after the page does not help.** The page has renewed the session by then.
- With a [rate limit](#the-address-of-the-visitor) in the API, give this call the address of the visitor as well.

## Files

A file in a server action has to fit the limit of Next.js, which is 1 MB unless you raise it. Set it a little above the limit of
the API, so that people get the API's message:

```ts no-check
experimental: { serverActions: { bodySizeLimit: '6mb' } }
```

Above 10 MB, raise `experimental.proxyClientMaxBodySize` too: with a [proxy](#a-session-that-is-renewed), Next.js keeps no
more than that of the body. The routes under `/api` are not in its `matcher`.

For a download, link to the route of the API with a normal `<a href>`. A `<Link>` would try to load the file as a page.

## Live updates

```tsx no-check
'use client'

export function Live({ projectId }: { projectId: string }) {
  const router = useRouter()
  useEffect(() => {
    const stop = followChanges(api, ...changesOf(projectId))
    // Several drops at once are one page.
    let soon: ReturnType<typeof setTimeout> | undefined
    const off = api.subscribe(({ type }) => {
      if (type !== 'invalidate') return
      clearTimeout(soon)
      soon = setTimeout(() => router.refresh(), 100)
    })
    return () => {
      clearTimeout(soon)
      off()
      stop()
    }
  }, [projectId, router])
  return null
}
```

`followChanges` of `torioki/browser` listens to an event stream of the API, and drops the kept answers of the board when
somebody changes the project. The pages of a project share one stream. `changesOf` of the example's client says which
stream that is and what an event drops. `router.refresh()` renders the server components
again and leaves the client components as they are, so a half-written comment stays. Give a form with values from the
server a `key` that changes with the record, such as its version, to start it again after a change by somebody else.

## Deploy

```powershell
pnpm --filter tracker-api build
pnpm --filter tracker-nextjs build
pnpm --filter tracker-nextjs start
```

- Next.js reads `.env` itself. Set `APP_URL` to the address that visitors use.
- Run the server with `next start`. On a serverless platform there is no process that stays, so choose
  [two apps](web-frameworks.md#two-apps) there.
- Next.js ends by itself when the process is told to stop, and does not wait for Hino to close. PostgreSQL ends the
  connections, and browsers open their live streams again. Work that must not be cut off, such as
  [jobs](jobs.md), belongs in a separate worker process.

## Mistakes and what they look like

| What you see | Why |
| --- | --- |
| `Can't resolve '../migrations'` in the build | A path from `import.meta.url` in your package. Make it a setting. |
| `Module not found` for a package you never installed | `hinojs` or another library is missing in `serverExternalPackages`. |
| Every page says "not signed in", and the API works in the browser | The client on the server has no `cookie` header. |
| The database opens during `next build` | The API is started outside the `fetch` of a request's client, for example at the top of a module. |
| Signed out after a week, by a person who came every day | The proxy above is missing, so the cookie of a renewed session is lost. |
| The board does not show your own change | The server action wrote, and nobody dropped the answers of the browser. |
| The browser asks again for what the server rendered | The server's call differs from the query's, or went through `api.fetch`. |
| `Cannot find module 'tracker-api'` | The API has not been built yet. |
