# Lifecycle, health and shutdown

## Hooks

A provider can take part in startup and shutdown by implementing a method.

```ts
import { Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from 'hinojs'

@Injectable()
class Database implements OnApplicationBootstrap, OnApplicationShutdown {
  private pool = new Pool()

  async onApplicationBootstrap() {
    await this.pool.connect()
  }

  async onApplicationShutdown(signal?: string) {
    await this.pool.end()
  }
}
```

- `onApplicationBootstrap` runs once everything is created, in creation order. A
  dependency is created before what injects it, so it also starts first.
- `onApplicationShutdown` runs on `app.close()`, in reverse order, so a service stops
  before the things it depends on.
- If boot fails part-way, what was already created is shut down before the error is
  reported.

A request-scoped provider has a hook of its own, `onRequestEnd`, for the end of its
request. See [Dependency injection](dependency-injection.md#the-end-of-a-request).

## Serving on Node

For Bun, Deno, AWS Lambda and Azure Functions see [runtimes](runtimes.md).

```ts
import { listen } from 'hinojs/node'

const server = await listen(app, { port: 3000 })
```

On `SIGTERM` or `SIGINT`, `listen`:

1. marks the app as closing, so the [readiness endpoint](#liveness-and-readiness) answers
   `503`, and waits `shutdownDelay` (0 by default) while requests are served as usual,
2. stops accepting connections,
3. tells open [streams](streaming.md) to finish, closes open [WebSockets](websockets.md#the-server)
   with the code 1001, and ends those that are still open after `streamGrace`,
4. lets requests and the message handlers of sockets that are running finish, up to `shutdownTimeout` (10 seconds by default),
5. calls `app.close(signal)`. It waits up to five seconds for [`@Idempotent()`](idempotency.md#when-the-process-dies)
   requests that go on without their client, and for messages that the [outbox](outbox.md#shutdown) is
   sending, stops the plugins, and runs the shutdown hooks.

`server.close()` does the same from code. Options: `port`, `hostname`, `signals`
(`false` to install none), `shutdownTimeout`, `shutdownDelay` and `closeTimeout`. Each time is from
0 to 2147483647 milliseconds, the longest a timer takes. What is no such time is logged as a warning:
a longer one, as `Infinity`, counts as the longest, and what is no number as the default.

After a signal, a shutdown that does not end is cut: the process exits with code 1 once
`shutdownDelay`, `shutdownTimeout` and `closeTimeout` (10 seconds by default, the time step 5
has) have passed. Raise `closeTimeout` for an app whose hooks take longer, a queue consumer
that finishes long jobs for example.

Behind a load balancer or in Kubernetes, set `shutdownDelay`. The balancer learns that an
instance is going away from the readiness endpoint, or from the orchestrator, and that
takes a moment. Without the delay, requests it sends in that moment reach a server that
no longer accepts them.

```ts
const server = await listen(app, { port: 3000, shutdownDelay: 5_000 })
```

A little more than the period of the readiness probe is enough. A second `SIGINT` during
the delay ends the process at once, which is what Ctrl+C twice should do.

A balancer also keeps its connections to an instance open and sends several requests over
each. Node closes a connection that has had no request for 5 seconds (in practice about 6), and
an AWS Application Load Balancer keeps one for 60. The balancer can then send a request on a
connection that the server is just closing, and its client gets a `502`. Make
`keepAliveTimeout`, in milliseconds, longer than the idle time of the balancer:

```ts
const server = await listen(app, { port: 3000, keepAliveTimeout: 65_000 })
```

A shutdown does not wait for it: idle connections are closed at once. A server of your own has
the setting itself, `server.keepAliveTimeout`.

How long an orchestrator must wait for all of that, and which idle times the balancers of AWS and Azure
have, is in [Deployment](deployment.md#the-end-of-a-pod).

### A server of your own

`listen` makes the server. When you make it yourself, because it also serves what is not the
app or has options of its own, `gracefulShutdown` gives it the same shutdown:

```ts
import { createServer } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { gracefulShutdown } from 'hinojs/node'

const api = getRequestListener(app.fetch)
const server = createServer((req, res) => {
  if (req.url?.startsWith('/api')) return void api(req, res)
  res.end('a page that is not the app')
})
server.listen(3000)

const { close } = gracefulShutdown(app, server, { shutdownDelay: 5_000 })
```

It installs the signal listeners at once and returns `close()`, which does the five steps
above from code. The options are those of `listen` without `port` and `hostname`. It works
with any server that has `close()`: `node:http`, `node:https` and `node:http2`. An app with
[WebSockets](websockets.md#the-server) also gives its server `websocket: await websocket(app)`.

A request that arrives on a kept-alive connection at the very moment the server stops can
still be cut off; clients should retry idempotent requests. This is true of every HTTP
server.

## Without a server

A seed, a script or a console boots the same app with `serve: false`: hooks run as above, and no
plugin's `start` is called, so no job is consumed and no schedule runs. `runTask()` of
`hinojs/tasks` does it and closes the app ([Tasks from the command line](tasks.md)).

## Health

```ts
const app = await createApp({ controllers, health: true }) // GET /health
```

Every provider with a `checkHealth()` method is asked. Throwing or returning `false` means
down; anything else is up, and a returned object is included as detail. What a check throws
is logged as `Health check failed` and is not in the answer: the endpoint is open, and a
driver's message names hosts, ports and users. Put in the returned object only what anyone
who can reach the endpoint may read.

```ts
@Injectable()
class Database implements HealthIndicator {
  private pool = new Pool()

  async checkHealth() {
    await this.pool.query('select 1')
    return { pool: this.pool.totalCount }
  }
}
```

```json
{ "status": "ok", "checks": { "Database": { "status": "up", "detail": { "pool": 4 } } } }
```

The endpoint answers `503` when any check is down, and says which:

```json
{ "status": "error", "checks": { "Database": { "status": "down" } } }
```

A check that takes longer than five seconds is down, so a store that does not answer cannot
keep the endpoint from answering; `health: { timeout: 2000 }` sets another limit. Requests that
come while the checks run share their result, so many of them are one query of the database. Two
indicators with one class name are `Database` and `Database#2`. Use
`health: { path: 'healthz' }` for another path, or call `app.health()` yourself.

### Liveness and readiness

An orchestrator asks two questions. "Is the process alive?" decides whether to restart it.
"Can it take requests?" decides whether to send it any. One endpoint for both restarts a
healthy process because its database had a bad minute.

```ts
const app = await createApp({
  controllers,
  health: { live: true, ready: true }, // GET /health/live and GET /health/ready
})
```

| Endpoint | Answers | Use it for |
|---|---|---|
| `live` | `200` whenever the process can answer; runs no check | the liveness probe |
| `ready` | the result of every `checkHealth()`; `503` when one is down, and from the moment the app starts to close | the readiness probe, the load balancer's health check |

A string in place of `true` is the path: `health: { live: 'livez', ready: 'readyz' }`. With
`live` or `ready` the single `/health` endpoint is not added, unless you also give `path`.

The app starts to close when `listen()` gets a signal or `app.close()` is called.
`app.closing` says so, and `app.beginShutdown()` sets it without closing anything, for
when you serve the app another way and stop the server yourself. From then on the readiness
endpoint answers `503` with `{ "status": "closing", "checks": {} }`. `app.endStreams()` ends
the open `@Sse()` streams: call it before you stop such a server, which would otherwise wait
for them. `app.close()` calls both.

A check of something that all instances share takes all of them out of the balancer at once when it
fails: [Deployment](deployment.md#a-database-that-all-pods-share) says when to leave one out.

## Logging

`inject(Logger)` gives the app's logger. The default writes one JSON object per line.

```ts
import { ConsoleLogger, Logger } from 'hinojs'

const app = await createApp({ controllers, logger: new ConsoleLogger({ level: 'debug' }) })
const quiet = await createApp({ controllers, logger: false })
```

The console logger writes an error with its own fields (the `code` of a database error), a
`BigInt` as a string and an object that contains itself as `[Circular]`. A field named
`level`, `time` or `message` is written as `_level`, `_time` or `_message`: those three are
the line's own.

**Secrets.** The console logger writes `[redacted]` for the value of a field whose name has one of
these words: `password`, `passphrase`, `passcode`, `pwd`, `pin`, `otp`, `totp`, `recoveryCode`, `secret`,
`token`, `jwt`, `session`, `sid`, `authorization`, `cookie`, `credential`, and `Key` after `api`, `access`,
`private`, `signing`, `encryption`, `master` or `hmac`. That holds at any depth, in errors, and for a pair
such as `['authorization', 'Bearer …']`. So `accessToken`, `Set-Cookie`, `sessionId` and `password2` are not
written, and neither is a number: `pin: 1234`.

Written are `true`, `false` and `null`, a number under a plural that counts (`inputTokens: 512`,
`sessions: 3`), and a name that is only about a secret (`tokenId`, `cookieName`, `passwordChangedAt`). So are
**`key`, `auth` and `pass`** by themselves, which are often something else. It goes by the names of fields:
a secret in a message, in the query of a URL, as its user name, or in a field called `data` is written.
**The password of a URL** is not, in any text: `redis://[redacted]@cache`.
`new ConsoleLogger({ redact: /email|iban/i })` has a list of your own **in place of** this one, and
`redact: false` none. Another logger redacts by itself, as pino does with its option `redact`.

Very deep or large fields and long texts are cut, and the line says so: `[Too deep]`, `[Too much]`,
`[990000 more characters]`. Bytes are written as their number.

**Errors of a database or of Redis** carry what the statement was given, and that is your users'
data. Where Hino logs an error that it was given, for any logger, it leaves that out: the
parameters of Drizzle, PostgreSQL and postgres.js, the arguments of an ioredis command,
PostgreSQL's `detail` and `where`, mysql2's `sql`, which has the values in it, and what MySQL quotes in a message (`Duplicate entry '…' for key 'users.email'`). There everything between the first quote and the last is cut, except the name of a key, a column or a table in the messages whose form is known: the part of a statement near a syntax error is lost too, and `code` and `errno` stay. The statement with its `$1`, the `code`, the `constraint`, the table and the
stack stay. An error without such data is logged as it is, the same object. One that has it, or that holds
a driver's error (as its cause, in `errors`, or in a field, a list, a `Map`, a `Set` or another object at any depth), is logged as **a copy**: a plain `Error` with the name, the message, the
stack and the fields, and without the class, its getters and its methods. A logger that asks
`error instanceof OrderError` does not know it; `error.name` does. When you need the values, log
them where you catch the error, or use [`queryLogger({ params: true })`](repositories.md) on your machine. Limits: a database may put a
value in the message itself (`invalid input syntax for type integer: "abc"`); what you log with a
logger of your own is not changed; and what an object keeps in private fields or behind a getter of
its class is not looked at, except `cause` and `errors` of an error. An object of a class that holds a
driver's error is logged as a plain one with its fields. Beyond 50 levels or 5,000 objects in one error
the rest is left out.

To use pino or another library, pass an object with the four methods `debug`, `info`,
`warn` and `error`, each taking a message and optional fields. A class that extends
`Logger` works too. It may also have `isLevelEnabled(level)`, as pino and winston do: with `false`,
Hino does not prepare a request's error for the log, and does not call the method of that level.

```ts
import pino from 'pino'

const log = pino()
const app = await createApp({
  controllers,
  logger: {
    debug: (message, fields) => log.debug(fields ?? {}, message),
    info: (message, fields) => log.info(fields ?? {}, message),
    warn: (message, fields) => log.warn(fields ?? {}, message),
    error: (message, fields) => log.error(fields ?? {}, message),
  },
})
```

### Fields on every line

`logger.child(fields)` returns a logger that adds the fields to each line it writes:

```ts
@Injectable()
class ImportService {
  private log = inject(Logger).child({ part: 'import' })

  run(file: string) {
    this.log.info('Import started', { file }) // { part: 'import', file: '...' }
  }
}
```

### The request id

With `requestId()` from `hono/request-id` in the app's middleware, every request has an id,
taken from the `X-Request-Id` header or made up. `logger.forRequest(c)` returns a logger
whose lines carry it as `requestId`, so the lines of one request can be found together:

```ts
import { requestId } from 'hono/request-id'

@Controller('orders')
class OrderController {
  private log = inject(Logger)

  @Post()
  create(_input: Input, c: Context) {
    this.log.forRequest(c).info('Order created') // { requestId: '...' }
  }
}

const app = await createApp({ controllers: [OrderController], middleware: [requestId()] })
```

The lines Hino writes for a request itself, such as an unhandled error, carry the id too.
A service that has no `c` gets the logger, or the id, as an argument: Hino does not keep
the current request in a global.

### The trace id

With [`otel()`](opentelemetry.md) each line written inside a span also has `trace_id` and
`span_id`. Nothing has to be passed on for it: OpenTelemetry knows the active span, so the
lines of a service, of a consumer and of a scheduled job have them too.

### Access log

```ts
const app = await createApp({ controllers, middleware: [requestId()], accessLog: true })
```

```json
{"level":"info","time":"2026-12-23T10:00:00.000Z","message":"Request","requestId":"7f3c…","method":"GET","path":"/orders/5","status":200,"duration":3.42}
```

One line for each request the app answers, written when the handler has answered:
`duration` is in milliseconds, and `path` has no query string, because query strings hold
tokens. A stream's line is written when the stream starts. Leave requests out with `skip`:

```ts
const app = await createApp({
  controllers,
  accessLog: { skip: (c) => c.req.path.startsWith('/health') },
})
```

## Example

The [lifecycle example](../examples/lifecycle/app.ts) has the two hooks, health endpoints and the access log,
and its `main.ts` shuts down without dropping requests.

All the examples are described in [Examples](examples.md).
