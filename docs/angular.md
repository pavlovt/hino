# Angular

Hino runs inside Angular's server and answers everything under `/api`. One process serves the pages, the files of
the build and the API. While Angular renders a page on the server, the page calls Hino in the same process. In the
browser, the same calls go over HTTP. [torioki](https://pavlovt.github.io/projects/torioki/), an HTTP client with a
cache, makes them in both places.

Read [Web frameworks](web-frameworks.md) first: it explains the parts and why the API is a package of its own.
The code here is from the
[example app](https://github.com/pavlovt/hino/tree/main/integrations/angular), which was made with Angular 22,
`@angular/ssr` and torioki 0.31.1. The `README` one folder up says how to start it.

## Set up

Add the package with the API, torioki and Hono's server for Node to the web app:

```json
{
  "dependencies": {
    "tracker-api": "workspace:*",
    "hinojs": "^0.66.0",
    "hono": "^5.0.6",
    "@hono/node-server": "^2.2.0",
    "@electric-sql/pglite": "^0.6.4",
    "@angular/ssr": "^22.3.2",
    "torioki": "^0.31.1"
  }
}
```

The API is compiled by `tsc` before Angular sees it, since Hino uses the decorators of the standard and the tsconfig
of an Angular app has `experimentalDecorators`. In `angular.json`, render on a server and leave PGlite out of the
bundle. You need the second line only if you use PGlite:

```ts no-check
// angular.json, under "options" of the build
"outputMode": "server",
"ssr": { "entry": "src/server.ts" },
"externalDependencies": ["@electric-sql/pglite"]
```

## The server

`src/server.ts` is the process. It is a Hono app of its own: `/api` goes to Hino, a path with a file's ending to the
files of the build, and everything else to Angular.

```ts no-check
// src/server.ts, shortened
import { join, relative } from 'node:path'
import { AngularAppEngine, createRequestHandler } from '@angular/ssr'
import { isMainModule } from '@angular/ssr/node'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { gracefulShutdown } from 'hinojs/node'
import { Hono } from 'hono'
import { tracker } from 'tracker-api'

const url = process.env['APP_URL']
// Angular renders pages for these hosts only, and answers any other with a 400.
const pages = new AngularAppEngine({ allowedHosts: url ? [new URL(url).hostname] : [] })
const files = relative(process.cwd(), join(import.meta.dirname, '../browser'))

const server = new Hono()
server.all('/api/*', async (c) => (await tracker()).fetch(c.req.raw))
server.get('/:file{.+\\.\\w+}', serveStatic({ root: files }))
server.all('*', async (c) => (await pages.handle(c.req.raw)) ?? c.notFound())

/** `ng serve` answers with this. */
export const reqHandler = createRequestHandler((request) => server.fetch(request))

// `ng build` loads this file too, to find the routes, and must not start anything.
if (isMainModule(import.meta.url)) {
  const app = await tracker()
  const port = Number(process.env['PORT'] ?? 3000)
  const listening = serve({ fetch: server.fetch, port }, () => console.log(`Listening on port ${port}`))
  // On SIGTERM and SIGINT: requests in flight finish, open streams end, and the database closes.
  gracefulShutdown(app, listening)
}
```

- **Set `APP_URL` to the address that visitors use.** Without the host in `allowedHosts`, every page is a `400`.
- The [whole file](https://github.com/pavlovt/hino/blob/main/integrations/angular/src/server.ts) also answers a path
  that Angular cannot read with `400`, sends the files with a hash in their name as `immutable`, and logs its errors.

### The address of the visitor

For a [rate limit](rate-limiting.md) or `clientAddress(c)`, Hino needs the address of the connection, which a
`Request` does not have. The example has no rate limit, and passes none. To add one, set `trustProxy` in the API, `1`
for Angular's server alone and one more for each proxy in front, and add the address to `X-Forwarded-For`, as a proxy
does. The calls of a page on the server need it too, so keep it for the time of the render. `ng build` can put a
module of its own into two bundles, one for `server.ts` and one for the app, so both find the store on `globalThis`:

```ts no-check
// src/visitor.ts
import { AsyncLocalStorage } from 'node:async_hooks'

const KEY = Symbol.for('visitor')
const all = globalThis as { [KEY]?: AsyncLocalStorage<string> }

/** The address of the visitor whose page is being rendered. */
export const visitor = (all[KEY] ??= new AsyncLocalStorage<string>())
```

```ts no-check
// src/server.ts, in place of the routes above
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import { visitor } from './visitor' // in app.config.server.ts it is '../visitor'

const addressOf = (c: Context) =>
  // `ng serve` calls the app with a `Request` alone, which has no connection to ask.
  [c.req.header('x-forwarded-for'), c.env?.incoming && getConnInfo(c).remote.address].filter(Boolean).join(', ')

server.all('/api/*', async (c) => {
  const request = new Request(c.req.raw)
  request.headers.set('x-forwarded-for', addressOf(c))
  return (await tracker()).fetch(request)
})
server.all('*', async (c) => (await visitor.run(addressOf(c), () => pages.handle(c.req.raw))) ?? c.notFound())
```

```ts no-check
// src/app/app.config.server.ts, in place of the `fetch` of the server that is shown below
fetch: async (request) => {
  const from = visitor.getStore()
  if (from) request.headers.set('x-forwarded-for', from)
  return (await tracker()).fetch(request)
},
```

Keep the check for `c.env?.incoming`: without it every page is a `500` under `ng serve`, where `reqHandler` passes the
request on without a connection. There the address is only what the request says, so this is for development alone.

## The client

The app has one client of torioki, and Hino's [typed client](client.md) says what a call sends:

```ts no-check
// src/app/api.ts
import { createClient, ToriokiError } from 'torioki'
import { CHANGING, ClientError, trackerClient } from 'tracker-api/client'

export const api = createClient({
  // Kept for as long as this because the pages of a project follow its changes: see "Live updates".
  cache: { staleTime: 60_000 },
  // What a change in a project makes old: ['/api/projects', '/api/tasks'].
  invalidates: CHANGING,
  // The event of a write of this page then loads nothing a second time.
  writeId: true,
  // The errors of Hino's client, so that `messageOf` of tracker-api reads them.
  mapError: (error) => {
    if (!(error instanceof ToriokiError) || !error.response) return error
    const problem = error.data as { message?: string } | undefined
    return new ClientError(error.response.status, { detail: problem?.message, ...problem }, error.response)
  },
})

/** Makes the calls, typed by the controllers, and sends nothing: `calls.tasks.get.request(…)`. */
export const calls = trackerClient()
```

`request()` needs Hino 0.62.0 or newer. It gives a call without sending it, with the type of the answer: a
`query` takes it as it is, and `send()` of torioki's client sends it. Calls through
`api.fetch`, such as `trackerClient({ fetch: api.fetch })`, are cached too, but are never handed from the server to the
browser: use them for writes and for what only the server draws.

The app gets the client in its providers, and the server gets one more line:

```ts no-check
// src/app/app.config.ts
export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes, withComponentInputBinding()),
    provideClientHydration(withEventReplay()),
    provideTorioki({ client: api }),
  ],
}
```

```ts no-check
// src/app/app.config.server.ts
// Every page is rendered for the one who asks, so no cache on the way may keep it.
const headers = { 'cache-control': 'private, no-store' }

export const serverConfig: ApplicationConfig = mergeApplicationConfig(appConfig, {
  providers: [
    provideServerRendering(withRoutes([{ path: '**', renderMode: RenderMode.Server, headers }])),
    provideTorioki({
      client: api,
      // Each request has a client of its own, with the visitor's cookie. Its calls go straight to Hino in
      // this process, without a network request.
      server: {
        fetch: async (request) => {
          const answer = await (await tracker()).fetch(request)
          // 400 is an id in the URL that is none, so there is no such page.
          return answer.status === 400 ? new Response(answer.body, { status: 404, headers: answer.headers }) : answer
        },
      },
      // A page whose query was refused has that status, such as 404.
      status: true,
    }),
  ],
})
```

`provideTorioki` makes a client of its own for each request on the server, with that visitor's cookie, and hands the
answers to the browser in Angular's `TransferState`. So the browser shows the page without asking again.

## What a signed-in page needs

- **Only the clients of one request.** Use `injectClient(api)`, `query(api, …)` and `action(api, …)` of
  `torioki/angular`, never `api` itself on the server: it is one for all visitors. A client of a module whose `fetch`
  adds the visitor's cookie gives one user the answers of another. No `scope` is needed with the clients of a request,
  and an answer with one is not handed to the browser.
- **Which answers reach the browser.** An answer of a call with headers other than `accept`, such as one with a body
  or with headers of your own, is not handed over, and the browser asks for it itself.
- **A `staleTime`.** Without one, a guard and its page each ask `/api/me`. The example keeps an answer for a minute, since
  its pages [hear of a change](#live-updates). Its list of projects, which follows nothing, is kept for five seconds, and
  `/api/me` for one: another tab may [sign somebody else in](#sign-in).
- **`Cache-Control`.** Angular does not set it for a page that is rendered for one person: give `private, no-store`, as
  above. The API answers with `private, no-cache`, set once for the whole app. Not `no-store`: torioki would then keep
  nothing.
- **The cookies of the API's answers.** better-auth renews a session once a day, by whichever request comes first, and
  the answer has a new cookie. While a page is rendered that request is a call of the server, and no later one that day
  sends the cookie. `provideTorioki` passes it on with the page (torioki 0.26), when it came for the visitor's own cookie. Without
  that, a person who loads a page every day is signed out seven days after the sign-in.
- **Drop the answers when somebody signs in or out**, as [below](#sign-in).

## Load data in a page

A component declares queries, and reads them as signals in its template. The source runs again when the inputs it
reads change:

```ts no-check
export class ProjectPage {
  readonly id = input.required<string>()

  protected readonly project = query(api, () => calls.projects.get.request({ params: { id: this.id() } }))
  // Another filter shows the tasks of the last one until its own are there.
  protected readonly tasks = query(
    api,
    () =>
      calls.projectTasks.list.request({
        params: { projectId: this.id() },
        query: { search: this.search() || undefined, assignee: this.assignee() || undefined },
      }),
    { keepPrevious: true },
  )
}
```

`search` and `assignee` are inputs from the URL's query, which `withComponentInputBinding()` sets. A template reads
`project.current`.

With `status: true` the page of the server has the status of a query that was refused: `404` for a project that is not
there, and `503` when the API failed. The page itself shows what is wrong by the `error` of its queries: `failureOf` of
the example's [`page.ts`](https://github.com/pavlovt/hino/blob/main/integrations/angular/src/app/page.ts) gives the
status, and leads to the sign-in page on a `401`. A failure that may pass, such as a `500`, is not an `error` on the
server: the page says "Loading", and the browser asks again.

[`loading.ts`](https://github.com/pavlovt/hino/blob/main/integrations/angular/src/app/loading.ts) guards the routes: a visitor who is not signed in is sent to `/sign-in`. That is for convenience. What
somebody may see is decided by the guards of the API, for each request.

## Change data

A write is a call through the client of the request, and `action` gives a form its `pending` and `error`:

```ts no-check
private readonly client = injectClient(api)

protected readonly add = (form: FormData) =>
  this.client.send(
    calls.projectTasks.create.request({
      params: { projectId: this.id() },
      body: { title: String(form.get('title')) },
    }),
  )
```

A successful write drops what `invalidates` of the client names, here `CHANGING`, and the queries on the screen then
ask again. Without that option it would drop the answers at and below its own path and those of its parent path. The example's forms use one
[component](https://github.com/pavlovt/hino/blob/main/integrations/angular/src/app/action-form.ts) that shows the
message of the API when it refuses.

A page that is open does not leave it when one reload fails. Only an answer of `401`, `403` or `404` shows the failure:
what is shown is gone, or is not this visitor's any more.

## Sign-in

better-auth runs in Hino, as [its guide](better-auth.md) explains, and the server above already reaches it. The pages
post to it with the client, so that the answer can set the cookie:

```ts no-check
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  /** The user whose answers are kept. `undefined`: nothing is kept yet, or nothing any more. */
  private whose: string | null | undefined
  readonly me = query(api, () => calls.account.me.request(), { staleTime: 1000 })
  readonly user = computed(() => this.me.current?.user)

  /** Who is signed in, for the guard of a page. `undefined` when it is not known. */
  async visitor() {
    const { me } = this
    // For the first page it has just come: with the page of the server, or after a sign-in or a sign-out.
    const isNew = this.whose === undefined && me.current && !me.loading && !me.error
    const answer = isNew ? me.current : await me.load()
    if (me.error || !answer) return undefined
    const id = answer.user?.id ?? null
    const changed = this.whose !== undefined && this.whose !== id
    this.whose = id
    if (changed) void this.client.invalidate()
    return answer
  }

  /** better-auth sets the cookie in its answer. Nothing that was loaded for somebody else stays. */
  async enter(kind: 'sign-in' | 'sign-up', values: Record<string, FormDataEntryValue>) {
    await this.client.post(`/api/auth/${kind}/email`, values, { invalidates: false })
    this.whose = undefined
    await this.client.invalidate()
  }

  async leave() {
    await this.client.post('/api/auth/sign-out', {}, { invalidates: false })
    await this.ended()
  }

  /** The page that is open is left first, or it would ask for its data in vain. */
  async ended() {
    this.whose = undefined
    await this.client.invalidate('/api/me')
    await this.router.navigateByUrl('/sign-in')
    await this.client.invalidate()
  }
}
```

**Call `invalidate()` at every sign-in and sign-out**: the answers are kept for a minute, and nothing in them says whose
they are. A sign-in in another tab is not heard of, so the guard of each page asks who is here with `visitor()`, which drops
the answers when it is another person. When that is not known, since the API failed, let the page be shown, and do not lead
to `/sign-in`: its own queries say what is wrong, and the server answers with `503`. `leave()` throws when the API refuses or cannot be reached, so the steps after it do not run. The example makes
it an `action`, and shows its `error` in the header.

## Files

The client sends a `File` from a form as it is, and the limit is the one of the [upload](uploads.md) route in Hino.
For a download, link to the route of the API with a normal `<a href>`. A `routerLink` would look for a page.

## Live updates

```ts no-check
export function follow(projectId: () => string | undefined) {
  const client = injectClient(api)
  // Computed, so that a task that is loaded again does not connect again.
  const id = computed(projectId)
  effect((onCleanup) => {
    const project = id()
    if (project) onCleanup(followChanges(client, ...changesOf(project)))
  })
}
```

`followChanges` of `torioki/browser` listens to an event stream of the API, one for all that follow the same address, and
drops what each event makes old, so that the queries on the screen ask again. `changesOf` of the example's client says
which stream that is and what it drops. An event has the id that the browser sent with its write (the header
`x-torioki-write`), and one of its own drops nothing a second time. A form keeps what is typed if its fields take only their first value from the data
(`[attr.value]`), and a new version of the record starts a new form.

## Deploy

```powershell
pnpm --filter tracker-api build
pnpm --filter tracker-angular build
pnpm --filter tracker-angular start
```

- The server is `dist/tracker-angular/server/server.mjs`, and `start` runs it with `node --env-file-if-exists=.env`.
- PGlite is not in the bundle, so its package has to be installed where the server runs.
- Set `APP_URL` to the address that visitors use.
- The server closes Hino itself when it is told to stop, with `gracefulShutdown`.

## Mistakes and what they look like

| What you see | Why |
| --- | --- |
| Every page is a `400` | The host is not in `allowedHosts` of `AngularAppEngine`. |
| The build starts the server, or waits for a database | `serve` is not inside `if (isMainModule(import.meta.url))`. |
| A page stays at "Loading", with the status `200` | The API refused a query on the server. Set `status: true` of `provideTorioki`, and show the `error` of the query. |
| The server asks itself over the network | `provideTorioki` has no `server.fetch` in the config of the server. |
| The browser asks again for what the server rendered | The call has headers other than `accept`, a `scope` or no `staleTime`, or went through `api.fetch`. |
| Signed out after a week, by a person who came every day | The cookie of a renewed session is lost: torioki is still 0.24, or a `fetch` of your own gives an answer without its headers. |
| One user sees the data of another | A client shared by all requests adds the cookie. Use only `provideTorioki`'s clients. |
