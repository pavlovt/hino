# Web frameworks

Next.js, SvelteKit, Nuxt and Angular render pages, and each can answer API requests too. Hino can take over that
second part: controllers, guards, validation, the database, jobs and live updates. The framework keeps
the pages.

This page explains what is the same for all four. Then read the guide of yours:
[Next.js](nextjs.md), [SvelteKit](sveltekit.md), [Nuxt](nuxt.md) or [Angular](angular.md). A front end that
renders only in the browser needs none of this: see [re-runes and torioki](re-runes.md).

The code in these guides comes from one example, built four times: a task tracker with sign-in,
projects, members, a board, comments, files and live updates. It is in
[`integrations`](https://github.com/pavlovt/hino/tree/main/integrations), and one browser test runs
against all four.

## One app or two

| | One app | Two apps |
| --- | --- | --- |
| What runs | The framework's server, with Hino inside it, under `/api` | The framework's server, and Hino on a port of its own |
| A page needs data | It calls Hino in the same process, without a network request | It sends a request over the network |
| Sign-in cookie | Works without setup: there is one site | Needs one domain for both, or cookie and CORS settings |
| Deployment | One thing to build, start and update | Two, each with its own number of instances |
| Choose it when | The API exists for this website | Other clients use the API too, it has heavy background work, or another team owns it |

Start with one app. The code of the API is the same in both, so you can take it out later:
[Two apps](#two-apps) shows what changes.

One app needs a server that keeps running, such as Node on a machine or in a container. On a platform
that starts a function for each request, use two apps: live streams, cron jobs and queues need a
process that stays.

## The parts

```text
api/          the Hino app, a package of its own, compiled by tsc
  dist/index.js     tracker(): the running app, for the server
  dist/client.js    trackerClient(): the typed client, for the server and the browser
web/          the Next.js, SvelteKit, Nuxt or Angular app
  one route         /api/* goes to tracker()
  pages             call the API with trackerClient()
```

### Why the API is a package of its own

Hino uses the decorators of the JavaScript standard. Web frameworks compile code with their own tools
and settings, which may not support them or may expect the older kind. As a package, the API is
compiled by `tsc` first, and the framework receives plain JavaScript. The package also has a build, tests
and a start command that need no web framework.

In a pnpm workspace, the web app takes it as `"tracker-api": "workspace:*"`. Build the API before the web app.

### One instance per process

A framework may load your server code more than once: once for pages and once for routes, and again after
a change during development. Each copy would start the app and open the database again. So the package
keeps the app on `globalThis`, which all copies share:

```ts no-check
const KEY = Symbol.for('tracker-api')
const store = globalThis as { [KEY]?: Promise<App> }

export function tracker(env?: Record<string, string | undefined>): Promise<App> {
  store[KEY] ??= startTracker(env).catch((error: unknown) => {
    // A start that failed is not kept, so the next request tries again.
    store[KEY] = undefined
    throw error
  })
  return store[KEY]
}

export async function stopTracker(): Promise<void> {
  const app = await store[KEY]
  store[KEY] = undefined
  await app?.close()
}
```

`startTracker` is a normal `createApp`. The first request starts the app, so a build of the web app
does not open the database.

### The route

Hino's `app.fetch` takes a standard `Request` and returns a standard `Response`. The four frameworks work with
these too, so one catch-all route is the whole connection. In Angular, the route is in the server of the app, a Hono app. The routes of Hino have the prefix `/api`, and
those of better-auth are under `/api/auth`.

### The client

The package's second entry, `tracker-api/client`, is the [typed client](client.md). It imports the types of the
controllers and a list of the routes, and no server code, so it is safe to send to a browser.

```ts no-check
import { type ClientOptions, createClient } from 'hinojs/client'
import type { Api } from './api.js'
import manifest from './manifest.json' with { type: 'json' }

export const trackerClient = (options?: ClientOptions) => createClient<Api>(manifest as never, options)
```

In a browser, `trackerClient()` sends requests to `/api` of the same site. On the server it gets a `fetch` that
calls the app directly. Each guide shows how.

### torioki

The trackers with React, Vue and Angular send their calls through [torioki](https://pavlovt.github.io/projects/torioki/),
an HTTP client with a cache: an answer that is kept is shown at once, a write drops what it changed, and what the server
asked goes to the browser with the page, so it does not ask again. The typed client takes `api.fetch` of torioki as its
`fetch`, and its `request()` gives a call that torioki's `query` takes as it is (Hino 0.62.0 or newer). The tracker with
SvelteKit uses SvelteKit's own `fetch`.

With `writeId`, a write of a page loads what the page shows once: the event of the change stream has the id of that write,
and drops nothing a second time. A write of a Next.js server action is the server's and has no such id, so there the
browser asks twice.

Two rules keep one user's answer away from another. On the server, use only the client of the present request, which
`requestClient` of `torioki/next`, the module `torioki/nuxt` and `provideTorioki` of `torioki/angular` make. A client that
a module exports serves every visitor, so give it no cookie there. And drop the kept answers when somebody signs in or out.
Each guide says how.

## Things to know

### A page calls the API like any visitor

A page on the server could take a service out of the app and call it. Do not: guards, schemas and
error handling belong to the routes, and such a call goes around them. With the client, a page has the
same rights as the person who looks at it, and it costs no network request.

This works only if the call carries the visitor's cookie. Without it, every page is rendered
for somebody who is not signed in. Create the client for each request, and never keep one with a cookie in
a variable that all requests share.

### A session is renewed while a page is rendered

better-auth renews a session once a day, by whichever request comes first, and its answer has a new cookie. When that is
a call of the server for a page, the cookie is on an answer that no browser sees. It has to go out with the page, or a
person who loads a page every day is signed out seven days after the sign-in:

| | What passes the cookie on |
| --- | --- |
| SvelteKit | The `fetch` of the event does, without setup |
| Nuxt | [A plugin](nuxt.md#a-session-that-is-renewed) around `event.fetch` |
| Next.js | [The proxy](nextjs.md#a-session-that-is-renewed), which reads the session before the page: a server component cannot set a cookie |
| Angular | [The `fetch` of the server](angular.md#the-client), into `RESPONSE_INIT` |

Put it into the answer of the present request and nowhere else, and keep `Cache-Control: private, no-store` on the page:
what stores this answer has somebody's session. A test needs a clock that it can move: see
[`session.spec.ts`](https://github.com/pavlovt/hino/blob/main/integrations/e2e/session.spec.ts).

### The guards are in the API

A redirect to the sign-in page is a convenience. A form action or an API route can be called without ever
opening the page, so what somebody may see or change is decided in Hino, for each request. In the
example, somebody who is not a member of a project gets a `404` from the API, and the page
shows "Not found" with that status.

### The address of the visitor

A `Request` does not say who sent it. So behind `app.fetch(request)`, [`clientAddress(c)`](rate-limiting.md#the-clients-address) is
`undefined`, and all visitors share one count of a [rate limit](rate-limiting.md). The limiter logs a warning once.

The framework knows the address. Pass it on in `X-Forwarded-For`, and let the app believe that header:

```ts no-check
createApp({ ...options, trustProxy: 1 })
```

What a visitor wrote in that header must not count, so the route replaces it or adds the real address at its end. How, and which
number is right behind a proxy, is different in each: [SvelteKit](sveltekit.md#the-address-of-the-visitor),
[Next.js](nextjs.md#the-address-of-the-visitor), [Nuxt](nuxt.md#the-address-of-the-visitor),
[Angular](angular.md#the-address-of-the-visitor). Calls from a page on the server need
the header too, or all pages share one count.

### Two body limits

An upload through a form action passes the framework first and Hino second, and each has a limit. The
guides name the setting of the framework. In Nuxt the browser sends
the file to `/api` itself, so there Hino's limit is the one to set.

### Paths of files

Bundlers move your compiled code to another folder, so a path made from `import.meta.url` points to a place
that does not exist. Next.js even stops the build because of it. Give the app such paths as settings, for
example the folder of the migrations.

### Live updates

A [server-sent events](streaming.md) route works through all four. In the example, an event says that something changed, and
carries no data. The page then loads its data again, through the same routes and checks:

```ts no-check
const source = new EventSource(`/api/projects/${projectId}/changes`)
source.onmessage = () => loadThePageAgain()
```

When somebody deletes the project, the page finds a `404` and says so. When a visitor closes the page, the
`signal` of the request ends the stream in Hino.

A WebSocket does not work through a route like this: it needs the HTTP server itself, and here that belongs to the
framework. Use server-sent events, or run [two apps](#two-apps).

### The end of the process

The app should close when the server stops: it ends open streams and closes the database. SvelteKit and Nuxt
tell you when that is, and Next.js does not: its [guide](nextjs.md#deploy) says what that means. With Angular the server
is yours, and closes Hino with `gracefulShutdown`.

## Two apps

The same package starts by itself:

```ts no-check
import { listen } from 'hinojs/node'
import { startTracker } from './index.js'

await listen(await startTracker(), { port: Number(process.env.PORT ?? 4000) })
```

Then change three things in the web app:

1. **Remove the route** for `/api`, and let the reverse proxy in front send `/api/*` to Hino and everything else
   to the web app. The browser still sees one site, so cookies, the client and live updates stay as they are,
   and you need no [CORS](middleware.md#cors-belongs-on-the-app).
2. **Give the client of the server an address** in place of the `fetch` that calls the app. The cookie of the visitor
   is still needed:

   ```ts no-check
   trackerClient({ baseUrl: process.env.API_URL, headers: { cookie } })
   ```

3. **Keep `APP_URL` the address that visitors use**, and not the one of Hino. better-auth compares it with the origin
   of each sign-in.

With several instances of Hino, live changes have to reach all of them:
see [More than one instance](instances.md).
