# SvelteKit

Hino runs inside the SvelteKit server and answers everything under `/api`. `load` functions and form actions call it
through SvelteKit's own `fetch`, which stays in the process, and components in the browser use the same typed client over HTTP.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/sveltekit), which was made with SvelteKit 3 and
Svelte 5. The `README` one folder up says how to start it.

## Set up

Add the package with the API as `"tracker-api": "workspace:*"`, and use the adapter for Node:

```ts no-check
// vite.config.ts
import adapter from '@sveltejs/adapter-node'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  // Node loads the API as it is. Without this Vite would take a package of the workspace for a
  // part of this app and bundle it.
  ssr: { external: ['tracker-api'] },
})
```

SvelteKit reads `.env`, but it does not put the values into `process.env`. Name the ones the API needs, and pass
them on. The API checks them when it starts, with its [configuration](configuration.md):

```ts no-check
// src/env.ts
import { defineEnvVars } from '@sveltejs/kit/env'

const passedOn = { schema: (value: string | undefined) => value }

export const variables = defineEnvVars({
  DATABASE_URL: passedOn,
  BETTER_AUTH_SECRET: passedOn,
  APP_URL: passedOn,
})
```

A variable that is missing here is missing in the API too, even when it is in `.env`.

## The route

```ts no-check
// src/routes/api/[...path]/+server.ts
import * as env from '$app/env/private'
import { tracker } from 'tracker-api'
import type { RequestHandler } from './$types'

const handler: RequestHandler = async ({ request }) => (await tracker({ ...env })).fetch(request)

export const GET = handler
// Any other method.
export const fallback = handler
```

### The address of the visitor

For a [rate limit](rate-limiting.md) or `clientAddress(c)`, the route passes on the address that SvelteKit knows, and the API has
`trustProxy: 1`:

```ts no-check
const handler: RequestHandler = async ({ request, getClientAddress }) => {
  const headers = new Headers(request.headers)
  // `set` replaces what the visitor may have written.
  headers.set('x-forwarded-for', getClientAddress())
  return (await tracker({ ...env })).fetch(new Request(request, { headers }))
}
```

The `fetch` of a `load` function goes through this route, so pages need nothing else. Behind a proxy, `getClientAddress()` is
the address of the proxy until you start the build with `ADDRESS_HEADER=X-Forwarded-For`; with more than one proxy, set
`XFF_DEPTH` to their number too. `trustProxy` stays `1`.

## Load data in a page

The `fetch` of a `load` function adds the cookie of the visitor and calls the route above without a network request. So the client
needs nothing else:

```ts no-check
// src/lib/server/api.ts
import { error, fail, type RequestEvent, redirect } from '@sveltejs/kit'
import { ClientError, messageOf, type TrackerClient, trackerClient } from 'tracker-api/client'

type Event = Pick<RequestEvent, 'fetch'>

export const apiOf = ({ fetch }: Event) => trackerClient({ fetch })

export async function read<T>(event: Event, work: (api: TrackerClient) => Promise<T>): Promise<T> {
  try {
    return await work(apiOf(event))
  } catch (cause) {
    if (cause instanceof ClientError && cause.status === 401) redirect(303, '/sign-in')
    // 400 is an id in the URL that is none.
    if (cause instanceof ClientError && [400, 404].includes(cause.status)) error(404, 'Not found')
    throw cause
  }
}
```

```ts no-check
// src/routes/projects/[id]/+page.server.ts
export const load: PageServerLoad = async (event) => {
  const { id } = event.params
  const [project, tasks] = await read(event, (api) =>
    Promise.all([
      api.projects.get({ params: { id } }),
      api.projectTasks.list({ params: { projectId: id }, query: {} }),
    ]),
  )
  return { project, tasks }
}
```

Always take the `fetch` of the event. The global one knows neither the visitor nor the address of the site.

## Change data

A form action calls the same client. What the API refuses goes back to the form with `fail`:

```ts no-check
// src/lib/server/api.ts
export async function change(event: Event, work: (api: TrackerClient) => Promise<unknown>) {
  try {
    await work(apiOf(event))
  } catch (cause) {
    const message = messageOf(cause)
    return fail((cause as ClientError).status, { error: message })
  }
}
```

```ts no-check
// src/routes/projects/[id]/+page.server.ts
export const actions = {
  add: async (event) => {
    const form = await event.request.formData()
    const body = { title: String(form.get('title') ?? '') }
    const params = { projectId: event.params.id }
    return change(event, (api) => api.projectTasks.create({ params, body }))
  },
} satisfies Actions
```

The form works without JavaScript. With it, `enhance` sends the form in the background, and every `load` runs again after a success:

```svelte
<form
  method="POST"
  action="?/add"
  {@attach enhance(() => async ({ result, update }) => {
    error = result.type === 'failure' ? String(result.data?.error) : ''
    if (result.type !== 'failure') await update()
  })}
>
  <input name="title" required />
  {#if error}<p role="alert">{error}</p>{/if}
  <button>Add task</button>
</form>
```

Give a form with files `enctype="multipart/form-data"`.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the route above already reaches it. You do not need its SvelteKit
handler. Sign in from the browser, so that the answer can set the cookie:

```ts no-check
import { createAuthClient } from 'better-auth/svelte'

const authClient = createAuthClient()

const result = await authClient.signIn.email({ email, password })
// The layout was rendered for somebody who is not signed in.
if (!result.error) await goto('/projects', { refreshAll: true })
```

The layout loads who is signed in, for the header and for redirects:

```ts no-check
// src/routes/+layout.server.ts
export const load: LayoutServerLoad = (event) => apiOf(event).account.me()
```

better-auth renews a session once a day, by whichever request comes first, and that can be this one. There is nothing to
do for it: SvelteKit adds the cookies that the API sets in an answer to the `fetch` of the event to the answer of the
page. A `load` that calls Hino past that `fetch` has to pass them on itself, with `cookies.set`.

## Files

adapter-node refuses a body above 512 KB unless `BODY_SIZE_LIMIT` says otherwise. This counts for form actions and for
requests to `/api`. Set it a little above the limit of the API, for example `BODY_SIZE_LIMIT=6M`.

A link to a file needs `data-sveltekit-reload`. Without it SvelteKit looks for a page at that address:

```svelte
<a href="/api/attachments/{file.id}" data-sveltekit-reload>{file.name}</a>
```

## Live updates

```svelte
<script lang="ts">
  import { refreshAll } from '$app/navigation'
  import { watchProject } from 'tracker-api/client'

  let { projectId }: { projectId: string } = $props()

  $effect(() => watchProject(projectId, () => refreshAll()))
</script>
```

`watchProject` is a function of the example's client around `EventSource`. `refreshAll()` runs the `load` functions
again, and Svelte changes only what is different. Put a form with values from the server in a `{#key}` block with the
version of the record. Then a change by somebody else starts the form again, and anything else leaves what is typed.

## Deploy

```powershell
pnpm --filter tracker-api build
pnpm --filter tracker-sveltekit build
pnpm --filter tracker-sveltekit start
```

- The build is started with `node build`, which does not read `.env`. The example starts it with
  `node --env-file-if-exists=.env build`.
- Set `ORIGIN` to the address that visitors use, or tell the adapter which headers your proxy sends. SvelteKit refuses a form
  from another origin with `403`. `APP_URL`, for better-auth, has the same value.
- adapter-node says when it has finished its requests. Close Hino then:

  ```ts no-check
  // src/hooks.server.ts
  import { stopTracker } from 'tracker-api'

  process.on('sveltekit:shutdown', stopTracker)
  ```

  An open live stream is a request that does not finish, so the adapter waits for `SHUTDOWN_TIMEOUT`, which is 30 seconds, before
  it closes them. Set a shorter time if your platform waits less.

## A larger example: the store

The [store](https://github.com/pavlovt/hino/tree/main/integrations/store) is a shop with SvelteKit 3 and Hino, whose pages are written in BraceML.
Its `load` functions and form actions call a [GraphQL](graphql.md) endpoint of the Hino app that SvelteKit's server holds,
in the same way as above. Three things to look at:

- **The visitor's address.** [`server/store.ts`](https://github.com/pavlovt/hino/blob/main/integrations/store/src/lib/server/store.ts) passes
  `event.getClientAddress()` to Hino as the other end of the connection, `app.fetch(request, { remoteAddr: { hostname } })`,
  so the app needs no `trustProxy`. It also replaces `x-forwarded-for` for better-auth's own routes.
- **Cookies.** The `fetch` of the event sends the visitor's cookie with a request to `/api`, and SvelteKit adds the cookies
  that the answer sets to the answer of the page. So a mutation in a form action can sign a visitor in, also without JavaScript.
- **The `fetch` of each call.** One [typed client](graphql.md#types-for-the-front-end) is made for the app, and each call
  gets the `fetch` of its event: `home({ fetch })`, where `home` is an operation of the store that passes it to `gql.query`.

The built app needs `ORIGIN`, and `BODY_SIZE_LIMIT` for the photos. Its
[README](https://github.com/pavlovt/hino/blob/main/integrations/store/README.md) says how to run it.

## Mistakes and what they look like

| What you see | Why |
| --- | --- |
| The API says that a setting is missing, and it is in `.env` | It is not named in `src/env.ts`. |
| `403` for every form in production | `ORIGIN` is not the address in the browser. |
| `413` for a small file | `BODY_SIZE_LIMIT` is not set. |
| Every page says "not signed in" | The client has the global `fetch` and not the one of the event. |
| A download shows the "not found" page | The link has no `data-sveltekit-reload`. |
