# Next.js

Hino runs inside the Next.js server and answers everything under `/api`. Server components and server
actions call it in the same process, and client components call it over HTTP, all with one typed client.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/nextjs), which was made with Next.js 16
and the App Router. Its `README` one folder up says how to start it.

## Set up

Add the package with the API to the web app:

```json
{
  "dependencies": {
    "tracker-api": "workspace:*",
    "next": "^16.5.3",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "server-only": "^0.0.1"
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

The client for the server, below, starts a request of its own. Give it the header:

```ts no-check
import { cookies, headers } from 'next/headers'

const from = (await headers()).get('x-forwarded-for')
// in trackerClient():
//   headers: { cookie, ...(from && { 'x-forwarded-for': from }) }
```

## Load data in a page

A server component gets the client from one function. It gives the client the cookie of the visitor, and a `fetch` that
calls Hino directly:

```ts no-check
// lib/api.ts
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
    headers: { cookie },
    fetch: async (url, init) => app.fetch(new Request(url, init)),
  })
}
```

What the API refuses should become what Next.js has for it: a redirect, or the "not found" page.

```ts no-check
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
```

A page then says only what it needs:

```tsx no-check
// app/projects/[id]/page.tsx
export default async function ProjectPage({ params }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  const [project, tasks] = await load((api) =>
    Promise.all([
      api.projects.get({ params: { id } }),
      api.projectTasks.list({ params: { projectId: id }, query: {} }),
    ]),
  )
  return <h1>{project.name}</h1>
}
```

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

async function change(work: (api: Awaited<ReturnType<typeof serverApi>>) => Promise<unknown>): Promise<FormState> {
  try {
    await work(await serverApi())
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

export function ActionForm({ action, submit, children }) {
  const [state, run, pending] = useActionState(action, {})
  return (
    <form action={run} onReset={(event) => state.error && event.preventDefault()}>
      {children}
      {state.error && <p role="alert">{state.error}</p>}
      <button type="submit" disabled={pending}>{submit}</button>
    </form>
  )
}
```

React empties a form after its action, also when the action refused the values. The `onReset` line keeps what the person typed.
The [whole component](https://github.com/pavlovt/hino/blob/main/integrations/nextjs/components/action-form.tsx)
also handles forms that should be empty after a success.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the route above already reaches it. Sign in from the browser with
better-auth's own client, so that its answer can set the cookie:

```tsx no-check
import { createAuthClient } from 'better-auth/react'

const authClient = createAuthClient()

const result = await authClient.signIn.email({ email, password })
if (!result.error) {
  router.push('/projects')
  router.refresh()
}
```

`router.refresh()` is needed because the layout was rendered for somebody who was not signed in.

## Files

A file in a server action has to fit the limit of Next.js, which is 1 MB unless you raise it. Set it a little above the limit of
the API, so that people get the API's message:

```ts no-check
experimental: { serverActions: { bodySizeLimit: '6mb' } }
```

For a download, link to the route of the API with a normal `<a href>`. A `<Link>` would try to load the file as a page.

## Live updates

```tsx no-check
'use client'

export function Live({ projectId }: { projectId: string }) {
  const router = useRouter()
  useEffect(() => watchProject(projectId, () => router.refresh()), [projectId, router])
  return null
}
```

`watchProject` is a function of the example's client around `EventSource`. `router.refresh()` renders the server components again and
leaves the client components as they are, so a half-written comment stays. Give a form with values from the server a
`key` that changes with the record, such as its version, to start it again after a change by somebody else.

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
| The database opens during `next build` | The API is started before `cookies()` is read, so Next.js renders the page during the build. |
| `Cannot find module 'tracker-api'` | The API has not been built yet. |
