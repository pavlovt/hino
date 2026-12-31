# Bun, Deno, AWS Lambda and Azure Functions

Hino is made for Node, and it runs where a `Request` goes in and a `Response` comes out.
This page says what was tried, and how to start an app on each runtime.
`pnpm check:runtimes` runs the examples below and the checks behind the table against the
packed library, on Bun 1.5.0, Deno 2.9.10, Node 24 and the Node 24 image of Lambda. Azure
Functions has no column: its handler was called on Node, not on an Azure host. Cloudflare
Workers has its own page: [Cloudflare Workers](cloudflare.md).

## What works

| | |
|---|---|
| **yes** | it was used in the check and did what it should. For Node, the package's own tests |
| **loads** | it can be imported. Nothing more was tried |
| **limit** | it works, with the limit that the row or the section says |
| **no** | it has nothing to run on there |
| **not tried** | nothing is known |

| Entry | Node | Bun | Deno | Lambda |
|---|---|---|---|---|
| `hinojs`: routes, validation, guards, body limit, `@Sse()`, shutdown hooks | yes | yes | limit: [the signal](#deno-the-signal-of-an-answered-request) | limit: a stream comes whole |
| `hinojs/node`: `listen()` | yes | yes | yes | no |
| `hinojs/testing` | yes | yes | yes | not tried |
| `hinojs/ws`, with `listen()` | yes | yes | yes | no |
| `hinojs/schedule` | yes | yes | yes | no |
| `hinojs/events` | yes | yes | yes | limit: in the request |
| `hinojs/queue`, in memory | yes | yes | yes | no consumers |
| `hinojs/queue/bullmq` | yes | yes | yes | no consumers |
| `hinojs/outbox` | yes | yes, on PostgreSQL | yes, on PostgreSQL | no relay |
| `hinojs/cache` | yes | yes | yes | not tried; memory is per instance |
| `hinojs/lock` | yes | yes | yes | not tried; memory is per instance |
| `hinojs/resilience` | yes | yes | yes | not tried |
| `hinojs/loader` | yes | yes | yes | not tried |
| `hinojs/rate-limit` | yes | yes, in memory | yes, in memory | not tried; memory is per instance |
| `hinojs/idempotency` | yes | yes, in memory | yes, in memory | not tried; memory is per instance |
| `hinojs/storage`: memory and disk | yes | yes | yes | not tried |
| `hinojs/storage/s3` | yes | yes, on RustFS | yes, on RustFS | not tried |
| `hinojs/upload` and forms | yes | yes | yes | not tried |
| `hinojs/openapi` | yes | yes | yes | not tried |
| `hinojs/mcp` | yes | yes | yes | not tried |
| `hinojs/client`, `hinojs/client/manifest` (HTTP) | yes | yes | yes | not tried |
| `hinojs/auth`, `hinojs/auth/jwt` | yes | yes | yes | not tried |
| `hinojs/better-auth`, `hinojs/brace-auth` | yes | loads | loads | not tried |
| `hinojs/webhooks` | yes | yes | yes | not tried |
| `hinojs/mail`, with `memoryMail()` | yes | yes | yes | not tried |
| `hinojs/mail/smtp` | yes | loads | loads | not tried |
| `hinojs/i18n` | yes | yes | yes | not tried |
| `hinojs/graphql` | yes | yes | yes | not tried |
| `hinojs/drizzle`, on PGlite | yes | yes | yes | not tried |
| `hinojs/drizzle/sqlite`, with `nodeSqlite()` of `hinojs/drizzle/node-sqlite` | yes, 22.16 or later | yes | yes | not tried |
| `hinojs/drizzle/sqlite`, with libSQL | yes | not tried | not tried | not tried |
| `hinojs/drizzle/zod`, `hinojs/drizzle/factory` | yes | loads | loads | not tried |
| `hinojs/braceml` | yes | limit: boot tried, no page | limit: boot tried, no page | not tried |
| `hinojs/tasks`: `runCommand()` | yes | yes | yes | not tried |
| `hinojs/otel`, without an SDK | yes | yes | yes | not tried |
| `hinojs/vite` | yes | loads | loads | not tried |

With Redis, the check used the BullMQ adapter and the Redis stores of `cache`, `lock` and
`events` on Node, Bun and Deno. The outbox ran there on PostgreSQL 17, and `s3Storage()` against
RustFS 1.1.0, not against AWS S3. Last run on 2026-12-31, with Hino 0.65.0.

The examples on this page import `options` from the file of your app, a function that
returns what `createApp()` takes.

## Bun

Bun runs the TypeScript as it is, standard decorators included.

```ts no-check
import { createApp } from 'hinojs'
import { options } from './app.ts'

const app = await createApp(options())
// Bun closes a connection that is silent for 10 seconds. An EventLog stream says something every 15.
const server = Bun.serve({ port: 3000, idleTimeout: 30, fetch: app.fetch })
console.log(`listening on ${server.port}`)

async function shutDown(signal: string) {
  app.beginShutdown() // the readiness endpoint answers 503 from here on
  const stopped = server.stop() // no new connections; the requests that run go on
  await app.endStreams() // an open stream would hold the server
  // A client that never finishes its request must not hold the process.
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 10_000))])
  await app.close(signal)
  console.log('closed')
  process.exit(0)
}
process.once('SIGTERM', () => void shutDown('SIGTERM'))
process.once('SIGINT', () => void shutDown('SIGINT'))
```

`Bun.serve` closes a connection that sends nothing for `idleTimeout` seconds, 10 by default,
which cuts a slow handler or a quiet `@Sse()` stream. Set it above the longest silence, such as
the 15 seconds between the heartbeats of an [`EventLog`](streaming.md) stream. It is at most
255, and 0 turns it off. For one request, a handler calls
`(c.env as { timeout(r: Request, s: number): void }).timeout(c.req.raw, 0)`.

A request that is not over 10 seconds after `SIGTERM`, here and on Deno, is cut.

`clientAddress()` knows the other end of the connection, so `trustProxy` and the rate limit
work as on Node.

## Deno

Deno runs the TypeScript as it is too. Name the files as they are (`./app.ts`). The server
needs `--allow-net --allow-env --allow-read`:

```ts
import { createApp } from 'hinojs'
import { options } from './app.ts'

const app = await createApp(options())
const server = Deno.serve({ port: 3000 }, app.fetch)

async function shutDown(signal: string) {
  app.beginShutdown() // the readiness endpoint answers 503 from here on
  const stopped = server.shutdown() // no new connections; the requests that run go on
  await app.endStreams() // an open stream would hold the server
  // A client that never finishes its request must not hold the process.
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 10_000))])
  await app.close(signal)
  console.log('closed')
  process.exit(0)
}
process.once('SIGTERM', () => void shutDown('SIGTERM'))
process.once('SIGINT', () => void shutDown('SIGINT'))
```

The check installs the packages with npm into `node_modules`. `deno add` and `npm:`
specifiers without a `package.json` are not tried.

### Deno: the signal of an answered request

`Deno.serve` aborts `request.signal` also when a request was answered well, and prints a
warning that says so. The `signal` of a handler is that signal. So do not give it to work
that goes on after the answer, or run Deno with `--unstable-no-legacy-abort`. A client that
leaves aborts the signal, as on Node and Bun.

## `listen()` on Bun and Deno

`listen()` of `hinojs/node` runs on the Node compatibility of both. It does the
[shutdown](lifecycle.md#serving-on-node) for you, and it is what WebSockets need. It needs
`@hono/node-server`. A request that runs at `SIGTERM` is answered, and the process ends with
code 0. HTTPS, HTTP/2, its timeouts and its speed are not tried there.

```ts
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { options } from './app.js'

const app = await createApp(options())
await listen(app, { port: 3000 })
console.log('listening on 3000')
```

On Deno the import is `./app.ts`.

## AWS Lambda

Hono 5 has its Lambda adapter in a package of its own, `@hono/aws-lambda`. Give its
`handle()` the Hono instance of your app, `app.hono`. Lambda runs JavaScript: compile the
TypeScript first. The check compiles each file with esbuild; a bundle is not tried.

```ts
import { handle } from '@hono/aws-lambda'
import { type App, createApp } from 'hinojs'
import { options } from './app.js'

let booting: Promise<App> | undefined

/** One app for each instance of the function, outside the handler. A boot that failed is tried again. */
function boot(): Promise<App> {
  booting ??= createApp({
    ...options(),
    serve: false, // no schedule, consumer or relay: the instance is frozen between invocations
    trustProxy: 1, // the gateway or balancer adds the client's address to X-Forwarded-For
  }).catch((error: unknown) => {
    booting = undefined
    throw error
  })
  return booting
}

// Boots while Lambda starts the instance. When that fails, the first invocation boots again.
await boot().catch((error: unknown) => console.error('The app did not boot', error))

// Without a registered extension Lambda gives no time to shut down, so no hook can be counted on.
process.once('SIGTERM', () => {
  void booting?.then((app) => app.close('SIGTERM')).finally(() => process.exit(0))
})

export const handler = async (event: Parameters<ReturnType<typeof handle>>[0], context?: any) =>
  handle((await boot()).hono)(event, context)
```

Tried with events of an HTTP API (payload 2.0), a function URL and an Application Load
Balancer with and without multi-value headers, and in Lambda's runtime interface emulator.
Not tried on AWS, and not with a REST API (payload 1.0) or VPC Lattice.

- **Cookies.** A balancer without multi-value headers takes one value for each header name,
  so of two `Set-Cookie` headers one arrives. Turn multi-value headers on.
- **The client's address.** It comes from `X-Forwarded-For`, so keep `trustProxy`. With
  CloudFront in front it is `trustProxy: 2`, which is not tried. Then refuse who comes past
  CloudFront, straight to the gateway, the function URL or the balancer: such a caller can write
  the address that the app reads.
- **Sizes.** Lambda takes [6 MB for a request and 6 MB for a response](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html),
  and a balancer in front of it [1 MB each](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/lambda-functions.html).
  Binary data travels in base64, a third larger. Send large files to [storage](storage.md), and
  not through the function.
- **Streams.** `handle()` collects the answer and sends it whole. An `@Sse()` stream that
  does not end holds the invocation until its timeout (not tried). The adapter's
  `streamHandle()` is not tried.
- **Shutdown.** AWS gives a function without a registered extension
  [0 ms to shut down](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html),
  so do not count on `onApplicationShutdown`. A function with an extension was not tried.
- **Work after the answer** stops when the instance is frozen. Await it before you answer.
  `callbackWaitsForEmptyEventLoop` is about handlers with a callback, and this one is
  `async` (AWS's documentation, not tried).

## Azure Functions

The Node model v4 takes one function for every path. This is the whole adapter:

```ts
import { type Cookie, app as functions, type HttpRequest, type HttpResponseInit } from '@azure/functions'
import { type App, createApp } from 'hinojs'
import { options } from './app.js'

let booting: Promise<App> | undefined

/** One app for each instance, made by its first request. A boot that failed is tried again. */
function boot(): Promise<App> {
  booting ??= createApp({ ...options(), serve: false, trustProxy: 1 }).catch((error: unknown) => {
    booting = undefined
    throw error
  })
  return booting
}

/** The value as it was: Hono has encoded it, and the host encodes it once more. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** `Set-Cookie` lines as Azure's cookies: in `headers` it keeps only one of them. */
function cookiesOf(headers: Headers): Cookie[] {
  return headers.getSetCookie().map((line) => {
    const [pair = '', ...attributes] = line.split(';')
    const cookie: Cookie = {
      name: pair.slice(0, pair.indexOf('=')),
      value: decoded(pair.slice(pair.indexOf('=') + 1)),
    }
    for (const attribute of attributes) {
      const [key = '', value = ''] = attribute.trim().split('=')
      const name = key.toLowerCase()
      if (name === 'path') cookie.path = value
      else if (name === 'domain') cookie.domain = value
      else if (name === 'max-age') cookie.maxAge = Number(value)
      else if (name === 'expires') cookie.expires = new Date(value)
      else if (name === 'samesite') cookie.sameSite = value as Cookie['sameSite']
      else if (name === 'secure') cookie.secure = true
      else if (name === 'httponly') cookie.httpOnly = true
    }
    return cookie
  })
}

export async function hino(request: HttpRequest): Promise<HttpResponseInit> {
  const { method, url } = request
  const body = method === 'GET' || method === 'HEAD' ? null : request.body
  const init = { method, headers: [...request.headers], body, duplex: 'half' }
  const response = await (await boot()).fetch(new Request(url, init as RequestInit))
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  return {
    status: response.status,
    headers: [...headers],
    cookies: cookiesOf(response.headers),
    body: response.body as HttpResponseInit['body'],
  }
}

functions.http('hino', {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  authLevel: 'anonymous', // the app's guards decide
  route: '{*path}',
  handler: hino,
})

functions.hook.appTerminate(async () => {
  await (await booting)?.close()
})
```

The routes are under `/api` unless `host.json` says
`{ "extensions": { "http": { "routePrefix": "" } } }`.

Tried: the function `hino` with requests made by `@azure/functions` 4.17.1, on Node. Not
tried: an Azure host, so neither the registration, the hook, how the host writes the cookies,
the address in `X-Forwarded-For`, nor HTTP streaming. Without streaming the answer is
collected and sent whole.

## What does not fit Lambda and Azure Functions

An instance runs when a request arrives, and there may be none, one or many of them. With
`serve: false` the app starts nothing of its own.

| Not there | Use instead |
|---|---|
| `@Cron()`, `@Interval()` | a schedule of the platform (EventBridge Scheduler, a timer trigger) that calls a function which runs the work with [`runTask()`](tasks.md) |
| consumers of `hinojs/queue` | a queue of the platform with a function of its own (SQS, Service Bus), or a worker in a container that consumes BullMQ |
| the [outbox](outbox.md) relay | the relay in a worker in a container, on the same database |
| [WebSockets](websockets.md) | a service that holds the connections (API Gateway WebSockets, Web PubSub), or a container |
| stores in memory: cache, locks, rate limit, idempotency, events | the Redis stores, or a limit of the gateway |

**A job or a mail that is added is lost without a sign.** With `queues()` in memory, `add()`
resolves and nothing runs the job, and a mail goes through the queue, so `send()` resolves and no
mail is sent. Use the BullMQ adapter, with a worker elsewhere that consumes and sends.

None of the replacements is tried. A container is the other way: see
[Deployment](deployment.md).
