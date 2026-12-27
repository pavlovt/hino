# Nuxt

Hino runs inside the Nuxt server and answers everything under `/api`. While Nuxt renders a page on the server, the page calls Hino in the
same process. In the browser, the same typed client sends requests over HTTP.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/nuxt), which was made with Nuxt 4. The `README` one
folder up says how to start it.

## Set up

Add the package with the API as `"tracker-api": "workspace:*"`. The configuration needs nothing for Hino:

```ts no-check
// nuxt.config.ts
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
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

For a [rate limit](rate-limiting.md) or `clientAddress(c)`, add the address of the connection to `X-Forwarded-For`, as a proxy does:

```ts no-check
// server/api/[...path].ts
import { defineHandler, getRequestIP } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async (event) => {
  const { headers } = event.req
  const from = [headers.get('x-forwarded-for'), getRequestIP(event)].filter(Boolean).join(', ')
  headers.set('x-forwarded-for', from)
  return (await tracker()).fetch(event.req)
})
```

The API has `trustProxy: 1`, and one more for each proxy in front of Nuxt: the last address is the one that Nuxt saw, and what a
visitor wrote stands before it and is not read. Do the same in the middleware of the next part, with
`request.headers.set('x-forwarded-for', from)`, or all pages share one count. Leave out `xForwardedFor: true` of
`getRequestIP()`: it takes the first address, which a visitor can write.

## The client

The Vue part of the app must not import server code, or the database would end up in the browser's bundle. So a server middleware puts a `fetch`
for Hino on the event:

```ts no-check
// server/middleware/api-fetch.ts
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler((event) => {
  const cookie = event.req.headers.get('cookie')
  event.context.apiFetch = async (url: string, init?: RequestInit) => {
    // The host is never contacted. Hino reads only the path.
    const request = new Request(new URL(url, 'http://tracker.internal'), init)
    if (cookie) request.headers.set('cookie', cookie)
    return (await tracker()).fetch(request)
  }
})
```

A plugin makes the client. On the server it takes that `fetch`, and in the browser the normal one:

```ts no-check
// app/plugins/api.ts
import { trackerClient } from 'tracker-api/client'

type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>

export default defineNuxtPlugin(() => {
  const apiFetch = useRequestEvent()?.context.apiFetch as ApiFetch | undefined
  return { provide: { api: trackerClient(apiFetch ? { fetch: apiFetch } : {}) } }
})
```

Every component now has it as `useNuxtApp().$api`, with the types of your controllers. Nuxt runs the plugin for each request, so no
visitor gets the client of another.

## Load data in a page

Use the client inside `useAsyncData`. Nuxt then loads the data once, on the server, and sends it along with the page:

```vue
<script setup lang="ts">
const { id } = useRoute('projects-id').params
const { $api } = useNuxtApp()

const { data: project, error } = await useAsyncData(`project:${id}`, () => $api.projects.get({ params: { id } }))
if (error.value) throw createError({ status: 404, message: 'Not found', fatal: true })
</script>

<template>
  <h1>{{ project?.name }}</h1>
</template>
```

The key has to name the record. With the key `project`, the second project would show the data of the first.

The example puts this into a composable,
[`useApi`](https://github.com/pavlovt/hino/blob/main/integrations/nuxt/app/composables/useApi.ts). It gives the error page the status of the
API, and handles a record that disappears while its page is open. For that case, know that `useAsyncData` empties `data` when loading
again fails, and a template that reads `project.name` breaks.

## Change data

Nuxt has no form actions. The browser calls the API, and then the page loads its data again:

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
    await refreshNuxtData()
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

`refreshNuxtData()` loads everything on the page again. Give it a key to load only one part.

These forms need JavaScript. Keep `method="post"` on them: if somebody is faster than the JavaScript, the browser sends the form
itself, and the values, perhaps a password, do not end up in the URL.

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

Call `clearNuxtData()` when somebody signs in or out, so that nothing stays that was loaded for another person.

## Files

The client sends a `File` from a form as it is: `$api.attachments.add({ params, body: { file } })`. The limit is the one of the
[upload](uploads.md) route in Hino.

For a download, use a normal `<a href>`. A `<NuxtLink>` looks for a page at that address.

## Live updates

```ts no-check
// app/composables/useLive.ts
import { watchProject } from 'tracker-api/client'

export function useLive(projectId: string) {
  let stop = () => {}
  onMounted(() => {
    stop = watchProject(projectId, () => refreshNuxtData())
  })
  onUnmounted(() => stop())
  return () => stop()
}
```

`watchProject` is a function of the example's client around `EventSource`. Two things follow from loading data again at any moment:

- **A form needs a copy of the values.** Fields bound to the loaded record lose what is typed and not saved. Copy the values into a
  `reactive` object, and give the form component the version of the record as its `key`.
- **A page that deletes its own record stops first.** Otherwise the event about the deletion makes it load a record that is gone. This is
  why `useLive` gives back a function.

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
| Server code or a database driver in the browser's bundle | Something in `app/` imports `tracker-api` and not `tracker-api/client`. |
| Signed in in the browser, and signed out in the first answer of the server | The `fetch` of the server does not set the cookie. |
| A page shows the record of the page before | The key of `useAsyncData` does not contain the id. |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` from `nuxt typecheck` | TypeScript 7. Install version 6 in this package. |
