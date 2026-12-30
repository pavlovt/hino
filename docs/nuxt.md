# Nuxt

Hino runs inside the Nuxt server and answers everything under `/api`. While Nuxt renders a page on the server, the page calls Hino in the
same process. In the browser, the same typed client sends requests over HTTP.
[torioki](https://pavlovt.github.io/projects/torioki/), an HTTP client with a cache, sends them in both places.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/nuxt), which was made with Nuxt 4 and torioki 0.31.1.
The `README` one folder up says how to start it.

## Set up

Add the package with the API as `"tracker-api": "workspace:*"`, and `"torioki": "^0.31.1"`. The configuration needs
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
import { createClient } from 'torioki'
import { CHANGING, trackerClient } from 'tracker-api/client'

export default createClient({
  // Kept for as long as this because the pages of a project follow its changes.
  cache: { staleTime: 60_000 },
  // What a change in a project makes old: ['/api/projects', '/api/tasks'].
  invalidates: CHANGING,
  // The event of a write of this page then loads nothing a second time.
  writeId: true,
})

/** For `request()`, which says what a call would send. torioki sends it. */
export const calls = trackerClient()
```

A plugin makes the typed client of the request:

```ts no-check
// app/plugins/api.ts
import { trackerClient } from 'tracker-api/client'
import api from '~/torioki'

export default defineNuxtPlugin(() => ({ provide: { api: trackerClient({ fetch: useClient(api).fetch }) } }))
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
[`useApi`](https://github.com/pavlovt/hino/blob/main/integrations/nuxt/app/composables/useApi.ts), which waits
for the query with `load()`, and gives the error page the status of the API. A page uses it like this:

```vue
<script setup lang="ts">
import { calls } from '~/torioki'

const { id } = useRoute('projects-id').params
const { data: project } = await useApi(() => calls.projects.get.request({ params: { id } }))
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
is rendered that request is a call of the server, and no later one that day sends the cookie. torioki's module adds it to
the answer of the page (torioki 0.26), and makes that answer `private, no-store`. Without that, a person who
loads a page every day is signed out seven days after the sign-in. With a `serverFetch` of your own, check that its
answers keep their `Set-Cookie`.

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

A write of `$api` drops `CHANGING`, what `invalidates` of the client names.

These forms need JavaScript. Keep `method="post"` on them: if somebody is faster than the JavaScript, the browser sends
the form itself, and the values, perhaps a password, do not end up in the URL.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the route above already reaches it:

```ts no-check
import { createAuthClient } from 'better-auth/vue'

const authClient = createAuthClient()

const result = await authClient.signIn.email({ email, password })
```

Keep who is signed in in `useState`, ask in a global route middleware, and send visitors to the page that fits. Ask for each
page, since another tab may sign somebody else in, and load a new document then: it keeps nothing of the last person.

```ts no-check
// app/middleware/session.global.ts
export default defineNuxtRouteMiddleware(async (to, from) => {
  const user = useUser()
  const before = user.value
  if (before === undefined) await loadUser()
  // Not while the browser takes over the page of the server, which has just asked, nor for another filter.
  else if (!useNuxtApp().isHydrating && to.path !== from.path) {
    await loadUser().catch(() => {}) // Not known: the page's own calls say what is wrong.
    if (before?.id !== user.value?.id) return navigateTo(to.fullPath, { external: true })
  }
  const outside = to.path === '/sign-in' || to.path === '/sign-up'
  if (!user.value && !outside) return navigateTo('/sign-in')
  if (user.value && (outside || to.path === '/')) return navigateTo('/projects')
})
```

`loadUser` keeps its answer for a second only, so that a sign-in and the page after it ask once:

```ts no-check
export async function loadUser() {
  const user = useUser()
  user.value = (await useClient(api).send(calls.account.me.request(), { cache: { staleTime: 1000 } })).user
}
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
  await client.invalidate('/api/me')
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
  const client = useClient(api)
  let stop: (() => void) | undefined
  onMounted(() => {
    stop = followChanges(client, ...changesOf(projectId))
  })
  onUnmounted(() => stop?.())
}
```

`followChanges` of `torioki/browser` listens to an event stream of the API, and drops what each event makes old, so that
the queries on the screen ask again. `changesOf` of the example's client says which stream that is and what it drops. An
event has the id that the browser sent with its write (the header `x-torioki-write`), and one of its own drops nothing a
second time. Two things follow from loading data again at any moment:

- **A form needs a copy of the values.** Fields bound to the loaded record lose what is typed and not saved. Copy the
  values into a `reactive` object, and give the form component the version of the record as its `key`.
- **A page that deletes its own record stops first.** Otherwise it loads a record that is gone. `useApi` gives `stop()`
  of its query for that, and `refetch()` for when the deletion failed.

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
