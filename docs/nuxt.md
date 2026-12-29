# Nuxt

Hino runs inside the Nuxt server and answers everything under `/api`. While Nuxt renders a page on the server, the page calls Hino in the
same process. In the browser, the same typed client sends requests over HTTP.
[torioki](https://pavlovt.github.io/projects/torioki/), an HTTP client with a cache, sends them in both places.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/nuxt), which was made with Nuxt 4 and torioki 0.24.1.
The `README` one folder up says how to start it.

## Set up

Add the package with the API as `"tracker-api": "workspace:*"`, and `"torioki": "^0.24.1"`. The configuration needs
nothing for Hino, and the module of torioki:

```ts no-check
// nuxt.config.ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  // Takes the client from app/torioki.ts.
  modules: ['torioki/nuxt'],
  // Gives `useRoute('projects-id')` its parameters.
  experimental: { typedPages: true },
})
```

`nuxt typecheck` uses `vue-tsc`, which does not work with TypeScript 7 yet. Install `typescript@^6` in this package. The
package with the API can use version 7.

## The route

```ts no-check
// server/api/[...path].ts
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async (event) => (await tracker()).fetch(event.req))
```

This needs Hino 0.53.2 or newer. For a request with a body, `event.req` is a stand-in that behaves like a `Request`, and
`new Request(event.req)` refuses it. Older versions of Hino answer some requests with `500` because of that, for example a
`DELETE`. Your own code meets the same limit: read from `event.req`, and do not copy it.

### The address of the visitor

For a [rate limit](rate-limiting.md) or `clientAddress(c)`, add the address of the connection to `X-Forwarded-For`, as a
proxy does. It takes two places. For the API it is the route, on the very request that Hino reads:

```ts no-check
// server/api/[...path].ts
import { defineHandler, getRequestIP } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async (event) => {
  // None for a call that a page makes in this process: the middleware below has seen to it.
  const ip = getRequestIP(event)
  const { headers } = event.req
  if (ip) headers.set('x-forwarded-for', [headers.get('x-forwarded-for'), ip].filter(Boolean).join(', '))
  return (await tracker()).fetch(event.req)
})
```

For the calls that a page makes while it is rendered, a server middleware adds it to the page's request, whose headers
those calls take with them:

```ts no-check
// server/middleware/address.ts
export default defineEventHandler((event) => {
  const ip = getRequestIP(event)
  if (!ip || event.path.startsWith('/api/')) return
  const { headers } = event.node.req
  headers['x-forwarded-for'] = [headers['x-forwarded-for'], ip].flat().filter(Boolean).join(', ')
})
```

Do not move the first into the middleware. A middleware that runs earlier and reads a header leaves a copy of the headers
behind, which a later change of the node request does not reach, and Hino would believe what the visitor wrote.

The API has `trustProxy: 1`, and one more for each proxy in front of Nuxt: the last address is the one that Nuxt saw, and
what a visitor wrote stands before it and is not read. Leave out `xForwardedFor: true` of `getRequestIP()`: it takes the
first address, which a visitor can write. The example has no rate limit, and does neither.

## The client

The Vue part of the app must not import server code, or the database would end up in the browser's bundle. It does not
have to: the module of torioki gives each request on the server a client of its own, which sends the visitor's cookie and
answers a call of `/api` with `event.fetch` of Nuxt, in the same process. It takes the client of the app from
`app/torioki.ts`:

```ts no-check
// app/torioki.ts
import { type Client, createClient, type Invalidation } from 'torioki'
import { trackerClient } from 'tracker-api/client'

/** What a change in a project makes old. */
export const CHANGING = ['/api/projects', '/api/tasks']

/** An answer is kept for as long as this because the pages of a project follow its changes. */
const api = createClient({ cache: { staleTime: 60_000 }, invalidates: CHANGING })
export default api

/** For `request()`, which says what a call would send. torioki sends it. */
export const calls = trackerClient()

/** The typed client over a client of torioki, for writes. `invalidates`: what they drop instead of CHANGING. */
export const typed = (client: Client, invalidates: Invalidation[] = CHANGING) =>
  trackerClient({ fetch: (url, init) => client.fetch(url, { ...init, invalidates }) })
```

A plugin makes the typed client of the request:

```ts no-check
// app/plugins/api.ts
import api, { typed } from '~/torioki'

export default defineNuxtPlugin(() => ({ provide: { api: typed(useClient(api)) } }))
```

Every component now has it as `useNuxtApp().$api`, with the types of your controllers. **On the server, always go through
`useClient(api)`** or `$api`: the client that the module exports would be shared by all visitors.

## Load data in a page

`query` of torioki loads a call, and hands its answer to the browser with the page. `request()` of the typed client, from
Hino 0.62.0, says what the call sends:

```ts no-check
const answer = query(api, () => calls.projects.get.request({ params: { id } }))
```

The source runs again when what it reads changes. A query says nothing of an error on the server, though, and the
answers of `$api`, the typed client, are kept and never handed to the browser. So the example has
[`useApi`](https://github.com/pavlovt/hino/blob/main/integrations/nuxt/app/composables/useApi.ts), which makes the
first call with `useClient(api)`, gives the error page the status of the API, and waits for the query. A page uses it
like this:

```vue
<script setup lang="ts">
import { calls } from '~/torioki'

const { id } = useRoute('projects-id').params
const project = await useApi(() => calls.projects.get.request({ params: { id } }))
</script>

<template>
  <h1>{{ project.name }}</h1>
</template>
```

An answer of a call with headers other than `accept`, such as one with a body, is not handed over, and the browser asks
for it itself. Set `staleTime`, so that a guard and its page do not each ask.

A page is drawn for one person, so nothing on the way may keep it. The example's
[server middleware](https://github.com/pavlovt/hino/blob/main/integrations/nuxt/server/middleware/private.ts) sets
`Cache-Control: private, no-store` on the pages. The API answers with `private, no-cache`.

### A session that is renewed

better-auth renews a session once a day, by whichever request comes first, and the answer has a new cookie. While a page
is rendered that request is a call of the server, and `event.fetch` does not pass its cookies on. The database says that
the session is new, so no later one that day sends the cookie either, and a person who loads a page every day is signed out
seven days after the sign-in. A plugin adds the cookies to the answer of the page:

```ts no-check
// app/plugins/renewed.server.ts
export default defineNuxtPlugin(() => {
  const event = useRequestEvent()
  if (!event) return
  const { fetch } = event
  // The event is this request's own, so a cookie never reaches another visitor.
  event.fetch = async (request, init) => {
    const answer = await fetch(request, init)
    const { res } = event.node
    // Only what the API says of this visitor: not another site, and not a call with the cookie of another account.
    // `event.fetch` sends the visitor's cookie where a call has none. A call that no page waited for can be too late.
    const own = event.headers.get('cookie')
    const sent = new Headers(init?.headers).get('cookie') ?? own
    if (own && sent === own && typeof request === 'string' && request.startsWith('/api/') && !res.headersSent) {
      for (const cookie of answer.headers.getSetCookie()) res.appendHeader('set-cookie', cookie)
    }
    return answer
  }
})
```

This is for the calls of torioki's module, which go through `event.fetch`. With a `serverFetch` of your own, add the
cookies there.

## Change data

Nuxt has no form actions. The browser calls the API with `$api`, and the queries that the write made old ask again:

```vue
<script setup lang="ts">
import { messageOf } from 'tracker-api/client'

const { $api } = useNuxtApp()
const title = ref('')
const error = ref('')

async function add() {
  try {
    await $api.projectTasks.create({ params: { projectId }, body: { title: title.value } })
    title.value = ''
    error.value = ''
  } catch (cause) {
    error.value = messageOf(cause)
  }
}
</script>

<template>
  <form method="post" @submit.prevent="add">
    <input v-model="title" required>
    <p v-if="error" role="alert">{{ error }}</p>
    <button>Add task</button>
  </form>
</template>
```

A write of `$api` drops `CHANGING`, what `invalidates` of the client names. For another list, give `typed()` what it drops.

These forms need JavaScript. Keep `method="post"` on them: if somebody is faster than the JavaScript, the browser sends
the form itself, and the values, perhaps a password, do not end up in the URL.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the route above already reaches it:

```ts no-check
import { createAuthClient } from 'better-auth/vue'

const authClient = createAuthClient()

const result = await authClient.signIn.email({ email, password })
```

Keep who is signed in in `useState`, load it once in a global route middleware, and send visitors to the page that fits:

```ts no-check
// app/middleware/session.global.ts
export default defineNuxtRouteMiddleware(async (to) => {
  const user = useUser()
  if (user.value === undefined) await loadUser()
  const outside = to.path === '/sign-in' || to.path === '/sign-up'
  if (!user.value && !outside) return navigateTo('/sign-in')
  if (user.value && (outside || to.path === '/')) return navigateTo('/projects')
})
```

Drop the answers when somebody signs in or out, so that nothing stays that was loaded for another person:

```ts no-check
const client = useClient(api)

// After signing in:
await client.invalidate()
await loadUser()

// Signing out. The page is left first, or it would ask again.
const { error } = await authClient.signOut().catch((error: unknown) => ({ error }))
if (error) {
  failed.value = true // Say so: the visitor may still be signed in.
} else {
  user.value = null
  await navigateTo('/sign-in')
  await client.invalidate()
}
```

better-auth's client gives a refusal as `error` and does not throw, and throws only when there was no answer at all.

## Files

The client sends a `File` from a form as it is: `$api.attachments.add({ params, body: { file } })`. The limit is the one of the
[upload](uploads.md) route in Hino.

For a download, use a normal `<a href>`. A `<NuxtLink>` looks for a page at that address.

## Live updates

```ts no-check
// app/composables/useLive.ts
export function useLive(projectId: string) {
  let following: ReturnType<typeof followProject> | undefined
  onMounted(() => {
    following = followProject(projectId)
  })
  onUnmounted(() => following?.leave())
  return () => following?.end()
}
```

[`followProject`](https://github.com/pavlovt/hino/blob/main/integrations/nuxt/app/utils/follow.ts) is a function of the
example around `EventSource`. It drops `CHANGING` when somebody changes the project, and the queries on the screen ask
again. Two things follow from loading data again at any moment:

- **A form needs a copy of the values.** Fields bound to the loaded record lose what is typed and not saved. Copy the
  values into a `reactive` object, and give the form component the version of the record as its `key`.
- **A page that deletes its own record stops first.** Otherwise the event about the deletion makes it load a record that
  is gone. This is why `useLive` gives back a function.

## Deploy

```powershell
pnpm --filter tracker-api build
pnpm --filter tracker-nuxt build
pnpm --filter tracker-nuxt start
```

- The folder `.output` has everything, with the packages it needs. Copy it to the server alone and start it with
  `node .output/server/index.mjs`. Files that no code imports are not in it: copy the migrations as well, and give the app their
  folder as a setting.
- The build does not read `.env`. The example starts it with `node --env-file-if-exists=.env`.
- Set `APP_URL` to the address that visitors use.
- Close Hino when the server stops:

  ```ts no-check
  // server/plugins/tracker.ts
  import { defineNitroPlugin } from 'nitropack/runtime'
  import { stopTracker } from 'tracker-api'

  export default defineNitroPlugin((nitro) => {
    nitro.hooks.hook('close', stopTracker)
  })
  ```

## Mistakes and what they look like

| What you see | Why |
| --- | --- |
| `Failed to parse URL from [object Request]` | Hino is older than 0.53.2, or your own code calls `new Request(event.req)`. |
| The browser asks again for what the server rendered | The call was made with `$api`, has headers other than `accept`, or has a `scope` or a `key` of its own. |
| Server code or a database driver in the browser's bundle | Something in `app/` imports `tracker-api` and not `tracker-api/client`. |
| Signed in in the browser, and signed out in the first answer of the server | A call on the server used the client of `app/torioki.ts`, and not `useClient(api)`. |
| One user sees the data of another | A client shared by all requests adds the cookie. Use only the clients of the module. |
| Signed out after a week, by a person who came every day | The cookie of a [renewed session](#a-session-that-is-renewed) is not passed on. |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` from `nuxt typecheck` | TypeScript 7. Install version 6 in this package. |
