# Cloudflare Workers

A Hino app runs on Cloudflare Workers with `hinojs/cloudflare`. The controllers, guards and
services stay as on Node. What changes is who runs them: no process of yours waits for requests.
Cloudflare calls your Worker for a request, a Cron Trigger or a batch of queue messages, and
ends it when it likes.

Everything here ran on `workerd`, Cloudflare's own runtime, on a developer's machine. **Nothing
was deployed to a real account.**

A small app with a queue, a Cron Trigger, a socket and Durable Objects is in
[examples/cloudflare](../examples/cloudflare/README.md).

## The smallest app

```ts
// src/main.ts
import { Controller, Get } from 'hinojs'
import { createWorker } from 'hinojs/cloudflare'

@Controller('hello')
class HelloController {
  @Get()
  hello() {
    return { hello: 'world' }
  }
}

export default createWorker({ controllers: [HelloController] })
```

`createWorker()` takes what `createApp()` takes, or a function that returns it and gets `env`.
Give a function when something needs `env`, a connection, a timer or a random value: outside of
a request Cloudflare allows none of them.

```jsonc
// wrangler.jsonc
{
  "name": "hello",
  "main": "src/main.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "observability": { "enabled": true }
}
```

The flag `nodejs_compat` is required. The date must be 2026-11-17 or later, or add the flag
`enable_request_signal`, so that `input.signal` aborts when the client leaves. `observability` keeps
the logs. Without it Cloudflare stores none, and Hino's warnings, failed jobs and boot errors are
seen only while `npx wrangler tail` runs.

```sh
npm install hinojs hono
npm install --save-dev wrangler
npx wrangler dev        # http://127.0.0.1:8787/hello, on your machine, no account
npx wrangler login
npx wrangler deploy
```

`wrangler deploy` puts the app on a public `workers.dev` address at once.

**Decorators.** `wrangler` bundles with esbuild, which compiles standard decorators. You need no
`tsconfig.json` for it, and no plugin. Do not set `experimentalDecorators`.

## Bindings and configuration

Secrets, variables and services come with `env`. `inject(Bindings)` gives it to a service.
Plain values go into `vars` of `wrangler.jsonc`, which is in git. A secret never does: set it with
`npx wrangler secret put NAME`, and for `wrangler dev` write it into `.dev.vars`, which belongs in
`.gitignore`.

```ts
import { inject, Injectable } from 'hinojs'
import { Bindings } from 'hinojs/cloudflare'

@Injectable()
export class Greeter {
  private env = inject(Bindings)

  greet() {
    return this.env.GREETING
  }
}
```

`npx wrangler types` writes the types of `env` from the configuration. To check them with `tsc`,
install `@types/node` and take the settings of the example's
[tsconfig.json](../examples/cloudflare/tsconfig.json). Text variables and secrets are in `process.env` too, so
`createConfig()` reads them as on Node (compatibility date 2025-04-01 or later). A test that
makes the app without `createWorker()` gives its own: `{ provide: Bindings, useValue: { ... } }`.

## What "on demand" means

The app is made with the first request of an isolate, not at the start of a process. Requests
that come meanwhile wait for it. When the boot fails, they fail with its error, and the next
request tries again. An isolate ends without a word. So:

- No `listen()` and no timers that keep running. `@Interval()`, `@Timeout()` and consumers in
  memory have nothing that would run them.
- No shutdown: `onApplicationShutdown()` is never called. `onRequestEnd()` is.
- Nothing in memory is shared. Each isolate has its own, and comes and goes.
- One request may not use a connection, stream or body that another one opened. A singleton must
  not keep one. Open it in a provider with `scope: Scope.REQUEST` and close it in
  `onRequestEnd()`, or use a binding. Hino logs a hint when it sees this error.
- What goes on after an answer, such as an event listener that nobody awaited, is given to
  `waitUntil`. Cloudflare allows 30 seconds for it after the answer.
- The health endpoint is open to the internet, and no orchestrator asks for it. Its result is kept
  for one second in each isolate. Leave `health` out when nobody uses it, or put a rate limiting
  rule in front.

Hino refuses at boot what it can see would silently never happen:

| Refused | Instead |
|---|---|
| `createWorker({ hono })` with the object form | `createWorker(() => ({ hono: new Hono() }))` |
| `@Interval()`, `@Timeout()` | `@Cron()` |
| a `@Cron()` that Cloudflare cannot run as Node does | see [Schedules](#schedules) |
| `events({ transport })` | leave `transport` out |
| `@Socket()` without `socketObjects` | see [WebSockets](#websockets) |
| `sockets({ transport })` | leave `transport` out |
| `@Consume()` with a queue adapter that needs a process (memory, BullMQ) | `cloudflareQueues()` |
| `locks()` without a `store` | `durableStores(env.HINO).locks` |
| `@Idempotent()` routes without a `store` | `durableStores(env.HINO).idempotency` |

It warns, and goes on, about what works worse than it looks:

- `rateLimit()` without a `store`: each isolate counts alone, so the limit protects nothing.
- `cache()` without a `store`: each isolate keeps its own entries, and a delete in one does not
  reach the others. Give it `durableStores(env.HINO).cache`.
- A `@Cron()` job with `lock` and no `schedule({ lock })`.
- A plugin of your own with `start` and no `startOnDemand`: its `start` is not called.
- A provider with `onApplicationShutdown()`: it is not called. The warning names the classes.

## Every module

| Module | On Workers |
|---|---|
| `hinojs`: routes, DI, validation, guards, body limit, errors, `@Sse()`, config, the health endpoint | works, without shutdown hooks |
| `hinojs/upload` and forms | works |
| `hinojs/openapi` | works |
| `hinojs/webhooks` | works; `once` with `durableStores(env.HINO).idempotency` |
| `hinojs/events` | works in one isolate; no `transport` |
| `hinojs/cloudflare`, `hinojs/cloudflare/objects` | this page |
| `hinojs/schedule` | works with Cron Triggers: `@Cron()` only |
| `hinojs/queue` | works with `cloudflareQueues()` |
| `hinojs/queue/bullmq` | does not: its consumers need a process |
| `hinojs/ws` | works with `socketObjects`, see [WebSockets](#websockets) |
| `hinojs/outbox` | works with a `@Cron()` job that calls `flush()` |
| `hinojs/cache`, `hinojs/lock`, `hinojs/rate-limit`, `hinojs/idempotency` | work with `durableStores()`, see [Shared state](#shared-state) |
| Redis stores with your own `ioredis` client | make the client for each request; `durableStores()` is simpler |
| `hinojs/drizzle` | works on PostgreSQL through Hyperdrive; on D1 use Drizzle itself, see [Database](#database) |
| `hinojs/drizzle/sqlite` | works with libSQL over HTTP; not with D1. `hinojs/drizzle/node-sqlite` does not |
| `hinojs/drizzle/zod` | works |
| `hinojs/drizzle/factory` | works, tried on D1 |
| `hinojs/auth` | works: a guard with a bearer token or a session cookie |
| `hinojs/auth/jwt` | works, with a `secret` or `jwks` |
| `hinojs/better-auth` | works, with its Drizzle adapter: sign-up, sign-in, sessions, sign-out |
| `hinojs/brace-auth` | works on PostgreSQL through Hyperdrive. Not on D1: it needs transactions, which D1 refuses |
| `hinojs/storage` | works with `r2Storage()` or `hinojs/storage/s3`; disk does not; memory is per isolate |
| `hinojs/mail` | works with `queues()` and `cloudflareQueues()`, `max_retries` 7 |
| `hinojs/mail/smtp` | works, one pool for each invocation; tried without TLS only |
| `hinojs/mcp` | works: a tool called over HTTP |
| `hinojs/i18n` | works |
| `hinojs/graphql` | works: a query is answered, and one that asks for the schema is refused |
| `hinojs/resilience` | works: a call that hangs is ended and made again. It uses timers and `AbortSignal` alone. A circuit breaker counts for one isolate |
| `hinojs/loader` | works: the keys of a request are asked for in one call |
| `hinojs/otel` | works with an SDK of your own, see [Traces](#traces) |
| `hinojs/client`, `hinojs/client/manifest` | work: to call a Worker, and inside one |
| `hinojs/braceml` | does not: it compiles views to code at run time, which Workers forbid |
| `hinojs/node`: `listen()` | does not |
| `hinojs/tasks`: `runCommand()` | does not: a command is a process. Run it with Node |
| `hinojs/testing` | for your tests on Node |
| `hinojs/vite` | not needed: `wrangler` compiles the decorators |

## Traces

`otel()` uses the OpenTelemetry API, so the app brings the SDK. The exporter for OTLP over HTTP
(`@opentelemetry/exporter-trace-otlp-http`) works. A Worker may end what is still being sent when
it has answered, and then the span is lost, so give each export to `waitUntil`:

```sh
npm install @opentelemetry/api @opentelemetry/context-async-hooks @opentelemetry/exporter-trace-otlp-http @opentelemetry/sdk-trace
```

```ts
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { waitUntil } from 'cloudflare:workers'
import { createWorker } from 'hinojs/cloudflare'
import { otel } from 'hinojs/otel'

class KeptSpans extends SimpleSpanProcessor {
  override onEnd(span: Parameters<SimpleSpanProcessor['onEnd']>[0]) {
    super.onEnd(span)
    waitUntil(this.forceFlush())
  }
}

export default createWorker(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  const exporter = new OTLPTraceExporter({ url: 'https://collector.example.com/v1/traces' })
  trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new KeptSpans({ exporter })] }))
  return { plugins: [otel()] }
})
```

This sends each span by itself. A batch would wait in memory for a timer that a Worker may never
run. The clock of a Worker moves only when it waits for something, so a span with no I/O in it
lasts 0 ms.

## Shared state

Isolates share no memory, so what must be shared lives in Durable Objects. `durableStores()`
gives a store for each plugin, and `HinoStore` is the class behind them.

```ts
import { createWorker, durableStores } from 'hinojs/cloudflare'
import { cache } from 'hinojs/cache'
import { idempotency } from 'hinojs/idempotency'
import { locks } from 'hinojs/lock'
import { rateLimit } from 'hinojs/rate-limit'
import { schedule } from 'hinojs/schedule'

export { HinoStore } from 'hinojs/cloudflare/objects'

export default createWorker((env) => {
  const stores = durableStores(env.HINO)
  return {
    plugins: [
      locks({ store: stores.locks }),
      rateLimit({ limit: 100, window: 60_000, store: stores.rateLimit }),
      // `CurrentUser` is your app's own key for the signed-in user.
      idempotency({ store: stores.idempotency, caller: (c) => CurrentUser.find(c)?.id }),
      cache({ store: stores.cache }),
      schedule({ lock: stores.schedule }),
    ],
  }
})
```

Add the binding and the class to `wrangler.jsonc`:

```jsonc
"durable_objects": { "bindings": [{ "name": "HINO", "class_name": "HinoStore" }] },
"exports": { "HinoStore": { "type": "durable-object", "storage": "sqlite" } }
```

A Worker that has a `migrations` list already adds
`{ "tag": "hino", "new_sqlite_classes": ["HinoStore"] }` to it, in the place of `exports`.

- `stores.locks` is also the `ids` of `cloudflareQueues()`, and `stores.idempotency` the `once`
  of `webhookSignature()`.
- `stores.schedule` is needed only when two Workers have the same Cron Triggers, and then only for
  jobs with `lock`.
- Each lock, rate-limit client, idempotency key, cache key and cache tag has an object of its own.
  One object answers some hundreds of requests a second (Cloudflare's soft limit is 1,000). A
  limit that all clients share, or a tag that every request reads, is held up by that.
- A cache entry lives 30 days at most. One above about 8 MB is not kept: `set` leaves the key empty.
- Every operation is a request to an object, and most write a row: see
  [What costs money](#what-costs-money). A rate limit stops writing when a client is over it.
- `durableStores(env.HINO, { prefix: 'app:' })` keeps two apps that share a binding apart.

## Schedules

`@Cron()` runs from [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).
Write each expression in `wrangler.jsonc` too. **A job whose expression is not there never runs, and
nothing tells you:** Hino cannot see the configuration, so compare the two in a test, as below. A
change takes up to 15 minutes to arrive. To remove all triggers write `"crons": []`; without the
key the old ones stay.

```jsonc
"triggers": { "crons": ["0 3 * * mon-fri"] }
```

```ts
import { inject, Injectable } from 'hinojs'
import { Cron } from 'hinojs/schedule'

@Injectable()
export class Reports {
  private builder = inject(ReportBuilder)

  @Cron('0 3 * * mon-fri')
  nightly() {
    return this.builder.build()
  }
}
```

`schedule()` goes into `plugins`, as on Node. The Worker does not need `croner`: Cloudflare is the clock.

Compare the two in a test with `cronTriggers(app)`, so that they cannot drift:

```ts
import { cronTriggers } from 'hinojs/cloudflare'

const app = await createApp({ ...options, serve: false })
expect(wranglerConfig.triggers.crons.toSorted()).toEqual(cronTriggers(app))
```

Locally, `curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled?cron=0+3+*+*+mon-fri"` calls the
job. It does not ring by itself.

Differences from Node:

- **UTC only.** A time zone other than UTC is refused. Write the time in UTC, or run each hour and
  look at the local time.
- **Weekday names only.** Cloudflare counts 1 as Sunday and Node counts 1 as Monday, so write
  `mon-fri`, not `1-5`. A week begins on `sun`: write `sun,mon-sat`.
- Five fields, no seconds. Not a day of the month and a weekday in one expression.
- A run has 15 minutes. Its CPU time is 30 seconds by default for intervals under an hour
  (`limits.cpu_ms` raises it to 5 minutes) and 15 minutes for longer ones. On the free plan it is 10 ms.
- A job that failed is not run again before its next time, as on Node.
- `lock: true` is not needed for one Worker: Cloudflare calls it once for each time. When two Workers
  have the same triggers, keep it and give `schedule({ lock: stores.schedule })`. `'exclusive'` needs
  `locks()` too.

## Queues

`cloudflareQueues()` is an adapter for [Cloudflare Queues](https://developers.cloudflare.com/queues/).
The keys are the names of `createQueue()`.

```ts
import { createWorker, cloudflareQueues, durableStores } from 'hinojs/cloudflare'
import { queues } from 'hinojs/queue'

export { HinoStore } from 'hinojs/cloudflare/objects'

export default createWorker((env) => ({
  providers: [EmailConsumer],
  plugins: [
    queues({
      adapter: cloudflareQueues(
        { emails: env.EMAILS, 'hinojs.mail': env.EMAILS },
        { ids: durableStores(env.HINO).locks, maxRetries: 7, failed: env.FAILED },
      ),
    }),
  ],
}))
```

```jsonc
"queues": {
  "producers": [
    { "binding": "EMAILS", "queue": "emails" },
    { "binding": "FAILED", "queue": "emails-failed" }
  ],
  "consumers": [
    { "queue": "emails", "max_retries": 7, "dead_letter_queue": "emails-dead" }
  ]
}
```

Create the queues before the first deploy: `npx wrangler queues create emails`,
and the same for `emails-failed` and `emails-dead`.

- **Attempts.** `max_retries` of the consumer and `maxRetries` of the adapter are the same
  number, 3 by default. A job may have one attempt more. More is refused at `add`, or at boot for
  a consumer's defaults. Mail needs 7, for it has 8 attempts.
- **`ids`.** Cloudflare has no job ids, so two jobs with one `id` are two jobs. Give a lock store
  that all isolates share, or `false` when a job that is added twice may run twice. The outbox and
  the mailer add jobs with an id.
- **`idTtl`.** How long an id stays taken when Hino is not told how its job ended. Default 4 days,
  in milliseconds. Set it to the queue's retention: 24 hours on the free plan, up to 14 days on the
  paid one.
- **`failed`.** A queue for jobs that failed for the last time, as `{ job, error }`. Without it
  they are only in the log and in `JobFailed`.
- **Delays** are whole seconds, rounded up, 24 hours at most. A longer one is refused: keep the
  time in a table and look for it in a `@Cron()` job.
- **Size:** 128 KB for a job.
- **A batch has 14 minutes.** A job that still runs then is cut off and comes again, also with one
  attempt. Those that had no time to begin come again too. Each uses one of `max_retries`.
- **At least once.** A job may be delivered twice. Make it safe to run twice.
- **Cloudflare drops messages** after their last delivery, also while the Worker cannot start.
  Give each queue a `dead_letter_queue`: it is the only trace of such a job. That queue and the
  `failed` one lose their messages too, after 4 days (24 hours on the free plan) when nothing
  consumes them. So consume them, or look at them in time.
- `concurrency` of `@Consume()` counts within one batch. Cloudflare may run several batches at
  once: `max_concurrency` of the consumer limits them.

A Worker that also consumes its `failed` queue gets messages that no `createQueue()` sent. Handle
them before `worker.queue`:

```ts
const worker = createWorker((env) => ({ plugins: [queues({ adapter: makeAdapter(env) })] }))

export default {
  ...worker,
  queue(batch, env, ctx) {
    if (batch.queue !== 'emails-failed') return worker.queue(batch, env, ctx)
    for (const message of batch.messages) console.error('A job failed for good', message.body)
    return Promise.resolve()
  },
} satisfies typeof worker
```

`socketObject()` takes `worker` itself, not the wrapper.

## Outbox

`outbox()` writes its message in the transaction of your data. Nothing waits to send it, so a
`@Cron()` job does:

```ts
import { inject, Injectable } from 'hinojs'
import { Outbox } from 'hinojs/outbox'
import { Cron } from 'hinojs/schedule'

@Injectable()
export class SendOutbox {
  private outbox = inject(Outbox)

  @Cron('* * * * *')
  run() {
    return this.outbox.flush()
  }
}
```

A message waits up to a minute. See [Outbox](outbox.md).

## Database

**PostgreSQL** goes through [Hyperdrive](https://developers.cloudflare.com/hyperdrive/), with
`defineDatabase()` as on Node:

```ts
import { inject, Injectable } from 'hinojs'
import { Bindings } from 'hinojs/cloudflare'
import { defineDatabase } from 'hinojs/drizzle'
import { drizzle } from 'drizzle-orm/node-postgres'

export const { Database } = defineDatabase(relations, () =>
  drizzle(inject(Bindings).HYPERDRIVE.connectionString, { relations }),
)

@Injectable()
export class Users {
  private db = inject(Database).db // may be kept, as on Node

  all() {
    return this.db.select().from(users)
  }
}
```

```jsonc
"hyperdrive": [
  { "binding": "HYPERDRIVE", "id": "<from the create command>",
    "localConnectionString": "postgres://user:password@localhost:5432/app" }
]
```

`connect` runs again for each request, Cron Trigger and batch of messages, so the handle belongs
to it. A prepared statement may not be kept. Outside of a request the database is refused. Run
migrations with `drizzle-kit` from your machine, against the database itself.

> **Warning: turn Hyperdrive's query cache off.**
> By default Hyperdrive answers a `select` from its cache for 60 seconds, and for 15 more while it
> asks anew. A write does not purge it. So reads after writes are old, optimistic locking
> (`{ version }`) fails again and again, and a revoked session or a removed role stays valid for
> more than a minute. Make the configuration with `--caching-disabled`:
>
> ```sh
> npx wrangler hyperdrive create app --connection-string="postgres://..." --caching-disabled
> ```
>
> There is no documented way to keep single queries out of the cache, and SQL comments do not do
> it. For reads that may be old, add a second binding with the cache and a second
> `defineDatabase()`.

**SQLite** is libSQL over HTTP, such as a `libsql-server` or Turso, with `hinojs/drizzle/sqlite`
and `pnpm add @libsql/client`:

```ts
import { drizzle } from 'drizzle-orm/libsql/web'
import { createConfig, inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle/sqlite'
import { z } from 'zod'

export const Env = createConfig(z.object({ LIBSQL_URL: z.url(), LIBSQL_TOKEN: z.string() }), {
  name: 'environment',
})

export const { Database, Repository } = defineDatabase(relations, () => {
  const { LIBSQL_URL: url, LIBSQL_TOKEN: authToken } = inject(Env)
  return drizzle({ connection: { url, authToken }, relations })
})
```

The server decides about transactions there: see [libSQL](repositories.md#libsql).

**D1** is SQLite too, and `hinojs/drizzle/sqlite` refuses it: D1 has `batch()` and no
transaction that stays open across `await`, so `transaction()`, `afterCommit()` and the outbox
could not keep what they promise. Use Drizzle itself with D1. The binding is no connection, and a
singleton may keep it.

```ts
import { inject, Injectable } from 'hinojs'
import { Bindings } from 'hinojs/cloudflare'
import { drizzle } from 'drizzle-orm/d1'

@Injectable()
export class Notes {
  private db = drizzle(inject(Bindings).DB)

  all() {
    return this.db.select().from(notes)
  }
}
```

## Files

`r2Storage()` keeps files in an R2 bucket through its binding, without keys:

```ts
import { createWorker, r2Storage } from 'hinojs/cloudflare'
import { storage } from 'hinojs/storage'

export default createWorker((env) => ({
  plugins: [storage({ adapter: r2Storage(env.FILES) })],
}))
```

```jsonc
"r2_buckets": [{ "binding": "FILES", "bucket_name": "files" }]
```

A large stream is sent as a multipart upload, part by part, with three retries. A binding cannot
sign a URL, so `signDownload` and `signUpload` throw. For signed URLs use `s3Storage` with R2's S3
address and keys, set as secrets with `npx wrangler secret put`. Both can use one bucket.
`s3Storage` needs a package: `npm install aws4fetch`.

```ts
import { createWorker } from 'hinojs/cloudflare'
import { storage } from 'hinojs/storage'
import { s3Storage } from 'hinojs/storage/s3'

export default createWorker((env) => ({
  plugins: [
    storage({
      adapter: s3Storage({
        url: 'https://<account>.r2.cloudflarestorage.com/files',
        region: 'auto',
        accessKeyId: env.R2_KEY_ID,
        secretAccessKey: env.R2_SECRET,
      }),
    }),
  ],
}))
```

## WebSockets

`@Socket()` routes run in a Durable Object, one for all sockets of the app:

```ts
import { createWorker } from 'hinojs/cloudflare'
import { socketObject } from 'hinojs/cloudflare/objects'
import { sockets } from 'hinojs/ws'

const worker = createWorker((env) => ({
  controllers: [ChatController],
  plugins: [sockets()],
  socketObjects: env.SOCKETS,
}))

export default worker
export class HinoSockets extends socketObject(worker) {}
```

```jsonc
"durable_objects": { "bindings": [{ "name": "SOCKETS", "class_name": "HinoSockets" }] },
"exports": { "HinoSockets": { "type": "durable-object", "storage": "sqlite" } }
```

With `HinoStore` too, both bindings are in one list and both classes in one `exports`:

```jsonc
// wrangler.jsonc
{
  "name": "chat",
  "main": "src/main.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "durable_objects": {
    "bindings": [
      { "name": "HINO", "class_name": "HinoStore" },
      { "name": "SOCKETS", "class_name": "HinoSockets" }
    ]
  },
  "exports": {
    "HinoStore": { "type": "durable-object", "storage": "sqlite" },
    "HinoSockets": { "type": "durable-object", "storage": "sqlite" }
  },
  "observability": { "enabled": true }
}
```

The Worker hands each handshake for a `@Socket()` route to the object. Middleware, guards and
validation run there, and `Sockets` reaches it from a request, a `@Cron()` job and a `@Consume()`
method. The jobs themselves run in the Worker.

Differences from Node:

- The object makes the app a second time. A singleton there is not the one of the HTTP routes.
- One object holds all sockets, so this is for one app's sockets, not for millions.
  `socketObject(worker, { maxSockets })` limits them, 2000 by default. One more gets 503. An object
  has 128 MB; an idle socket takes 10 to 20 KB, besides what your method keeps.
- A plain Hono handler in front of a `@Socket()` route, on the same path, runs in the object too when it takes
  `next`, as that of Hono's `upgradeWebSocket()` does: it cannot be told from middleware. Its sockets do not
  count for `maxSockets`. Give it a path of its own, and it stays in the Worker.
- No ping frames: an object cannot send one. A connection on which nothing moved gets the text
  `{}` about every half minute, so that Cloudflare does not close it as idle. Hino's client ignores
  it. A client of your own must ignore a message without an `event`.
- A client that vanished, without closing, counts until Cloudflare notices or `maxAge` comes, also
  against `maxPerCaller`.
- A list of `origins`, or the default, is checked before the object is asked, so a foreign origin
  costs no request to it. A function is not, and neither is a guard: put a
  [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) in front. That needs a
  [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) in a zone
  of yours. Then also set `"workers_dev": false` and `"preview_urls": false`, or the `workers.dev`
  address goes around the rule.
- The object keeps one database pool for all its handlers. Use a driver that closes idle
  connections; `pg` does after 10 seconds.
- No `transport`: all sockets are in one place.
- No hibernation. A socket method keeps state and handlers in memory, which a hibernating object
  would lose. So the object stays in memory, and is paid for, while one socket is open.
- A deployment ends all sockets without a close frame and without `onClose`. The client sees 1006;
  Hino's client connects again.

An object that is always open uses about 336,000 GB-s a month. The paid plan includes 400,000, so
one app with sockets fits it. More objects of yours that stay awake add to the bill.

## What costs money

Figures from Cloudflare's price pages, read on 2026-12-26. They change: look at the pages.

| Service | Paid plan includes (per month), then | Free plan | Price page |
|---|---|---|---|
| Workers | $5 minimum. 10 million requests, then $0.30 per million. 30 million CPU ms, then $0.02 per million | 100,000 requests a day, 10 ms CPU each | [Workers](https://developers.cloudflare.com/workers/platform/pricing/) |
| Durable Objects | 1 million requests, then $0.15 per million. 400,000 GB-s, then $12.50 per million. 50 million rows written, then $1 per million. 5 GB stored, then $0.20 per GB-month | 100,000 requests, 13,000 GB-s and 100,000 rows written a day | [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| Queues | 1 million operations, then $0.40 per million. A message is 3 (write, read, delete), per 64 KB | 10,000 operations a day, 24 hours of retention | [Queues](https://developers.cloudflare.com/queues/platform/pricing/) |
| Hyperdrive | included, no query limit | 100,000 queries a day | [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/) |
| D1 | 25 billion rows read, then $0.001 per million. 50 million rows written, then $1 per million. 5 GB, then $0.75 per GB-month | 5 million rows read and 100,000 written a day | [D1](https://developers.cloudflare.com/d1/platform/pricing/) |
| R2 | 10 GB-month free, then $0.015 per GB-month ($0.0185 from 2027-01-01 for new subscriptions, and from 2027-03-15 for older ones). 1 million class A operations, then $4.50 per million. 10 million class B, then $0.36 per million. No egress fee | the same free amounts | [R2](https://developers.cloudflare.com/r2/pricing/) |

For a lock: a request to take it and one to give it back, and each writes a row. A rate-limit check
is one request and one row. The first use of a name (a client, a lock, a key) writes one row more,
for the alarm that removes it, and the alarm is a request. A socket message that comes in costs a
twentieth of a request; one that goes out is free.

**An attack costs money.** `rateLimit()` protects your app and not your bill: a refused request is
still a request to the Worker and one to an object, and each new address makes a new object. Put a
rate limiting rule of Cloudflare in front (it needs your own domain), and set a
[spending limit](https://developers.cloudflare.com/workers/platform/spend-management/). That limit
covers requests and CPU time of Workers, not Durable Objects, R2 or other products.

The free plan has 10 ms of CPU for a request. Making the app is CPU time too, and it was not
measured. The example Worker bundles to 1,193 KiB (233 KiB gzipped), the smallest app above to
214 KiB (58 KiB).

## Not tried

No part was deployed to a real account. The tests run on `workerd` with local Durable Objects,
queues, D1 and R2, and with a local PostgreSQL in the place of Hyperdrive, so no query cache, no
limits and no prices were seen. Cold start time was not measured.
