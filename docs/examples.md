# Examples

Hino comes with 39 small apps, one per feature, in [`examples`](../examples/README.md).
Each is complete, type-checked and tested with the package, so it matches the version it
comes with. They are in the npm package too, in `node_modules/hinojs/examples`.

A guide explains a feature and shows fragments. The example is the same feature as an app
that starts, with its imports and a test. Read the guide to understand, and copy from the
example to write.

This page says what each example shows. To find one by what you want to do ("return a
`201`", "check roles"), use the [index by task](../examples/README.md).

## What is in an example

Every folder has the same three files, and no folder needs another, so one can be copied
alone:

| File | What it is |
| --- | --- |
| `app.ts` | The code. A comment at the top says what it shows, which guide explains it, and what Nest would have had in its place. It exports the app's `options` and `buildApp()`. |
| `main.ts` | Starts the app with `listen()`, on port 3000. |
| `app.test.ts` | Calls the routes through `createTestApp`, so it also shows how to test the feature. |

Eight examples have more files, which the tables below name: `site`, `drizzle`,
`repository`, `outbox`, `better-auth`, `opentelemetry`, `websockets` and `tasks`.

## Run one

From a clone of the repository, after `pnpm install`:

```powershell
npx tsx examples/controllers/main.ts
```

```powershell
pnpm exec vitest run examples/controllers
```

The first starts the app on `http://localhost:3000`, and the second runs its test. No test
needs a server, a database or Redis. Most apps start with nothing else; the ones that need
something say so in the "To start it" column below.

In a project of your own, copy the folder from `node_modules/hinojs/examples` and change it.
The imports are the ones an application writes (`hinojs`, `hinojs/node`, `hinojs/testing`), so
they work as they are.

## Start here

| Example | What it shows |
| --- | --- |
| [basic-api](../examples/basic-api/app.ts) | The features together in one small API: configuration, a service, a global guard with a public route, validated routes, a health endpoint, shutdown and OpenAPI. Guide: [Getting started](getting-started.md). |

The other examples show one feature each.

## Routes and requests

| Example | What it shows | Guide |
| --- | --- | --- |
| [controllers](../examples/controllers/app.ts) | Paths, what a handler returns, status codes such as `201` and `204`, headers and redirects. | [Controllers and routes](controllers.md) |
| [versioning](../examples/versioning/app.ts) | Two versions of a controller side by side, and one route that both share. | [Controllers and routes](controllers.md#api-versions) |
| [validation](../examples/validation/app.ts) | One set of schemas per route that checks the body, the path parameters, the query string and the cookies, types the handler and filters the response. Also several response statuses and a limit on the body's size. | [Validation and contracts](validation.md) |
| [uploads](../examples/uploads/app.ts) | A picture checked by the schema and by its first bytes, a video streamed to disk without holding it in memory, and both sent back as downloads. | [Uploads](uploads.md) |
| [storage](../examples/storage/app.ts) | An upload streamed into a folder of the disk under a key of the application, given back as a download and removed. With S3 the same code. | [File storage](storage.md) |
| [errors](../examples/errors/app.ts) | Exceptions as RFC 9457 problem documents, and `mapError`, which turns the errors of your own services into HTTP errors in one place. | [Errors](errors.md) |
| [middleware](../examples/middleware/app.ts) | Hono's middleware for CORS, security headers, request ids and ETags, and a middleware class of your own that uses a service. | [Middleware](middleware.md) |
| [rate-limiting](../examples/rate-limiting/app.ts) | A default limit for the app, a stricter one for signing in, none for a status route, and callers counted by user. Counts in Redis with `REDIS_URL`. | [Rate limiting](rate-limiting.md) |
| [idempotency](../examples/idempotency/app.ts) | A payment that a client may send again and that is made once, an error that frees its key, and keys that belong to their caller. Keeps the answers in Redis with `REDIS_URL`. | [Idempotency keys](idempotency.md) |
| [webhooks](../examples/webhooks/app.ts) | Signed webhooks of a Standard Webhooks sender and of GitHub, behind a global login, with their work queued under the id of the delivery. | [Webhooks received](webhooks.md) |
| [tasks](../examples/tasks/app.ts) | A seed command with typed arguments and a console, run with the app's services and without its server. | [Tasks from the command line](tasks.md) |
| [streaming](../examples/streaming/app.ts) | A route that sends server-sent events from an async generator. | [Streaming](streaming.md) |
| [websockets](../examples/websockets/app.ts) | A chat with rooms behind a cookie login, with a schema for each event, a service that sends to a room, a sign-out that closes the sockets, and a page to try it in. | [WebSockets](websockets.md) |

## Services and configuration

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [dependency-injection](../examples/dependency-injection/app.ts) | Services, tokens, the four provider shapes, a list of providers under one token, scopes, and two services that need each other. | | [Dependency injection](dependency-injection.md) |
| [config](../examples/config/app.ts) | Environment variables checked against a schema at boot and injected with their types. | Set `PUBLIC_URL`. Without it the app does not start, which is the point. | [Configuration](configuration.md) |
| [lifecycle](../examples/lifecycle/app.ts) | Code at startup and at shutdown, health endpoints, a graceful shutdown, and logs with the request id. | | [Lifecycle, health and shutdown](lifecycle.md) |
| [cache](../examples/cache/app.ts) | Single products and searches kept for a minute with `getOrSet`, dropped by the write that changes them, with tags. Keeps them in Redis with `REDIS_URL`. | | [Cache](cache.md) |
| [testing](../examples/testing/app.test.ts) | The test file is the example: routes called without a server, with a fake for a service, for a value behind a token and for the configuration. | | [Testing](testing.md) |

## Who may call a route

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [guards](../examples/guards/app.ts) | A guard of your own, public routes, roles, and the signed-in user passed from the guard to the handler. | | [Guards and access rules](guards.md) |
| [auth-jwt](../examples/auth-jwt/app.ts) | Sign-in with a JSON Web Token: `jwtAuth()` reads the token, and the guards of `hinojs/auth` decide. Its test calls a guarded route without a token. | | [Authentication](auth.md) |
| [permissions](../examples/permissions/app.ts) | `@Permission()` in front of a route and the check of one record in its handler, both answered by one plain function, with a test that no route gives a record to a stranger. | | [Permissions](permissions.md) |
| [better-auth](../examples/better-auth/README.md) | A small project in several files: accounts, a user's own notes and an admin area. better-auth keeps the users, passwords and sessions. | PostgreSQL with the migrations applied, and `DATABASE_URL`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`. It needs two more packages, `better-auth` and `@better-auth/drizzle-adapter`. | [Sign-in with better-auth](better-auth.md) |

## Database

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [drizzle](../examples/drizzle/README.md) | Drizzle on PostgreSQL: a provider for the connection, tables that give the routes their schemas, a transaction, and migrations by Drizzle Kit. | PostgreSQL with the migrations applied, and `DATABASE_URL`. | [Database](database.md) |
| [repository](../examples/repository/README.md) | The same app on `hinojs/drizzle`: services that extend `Repository`, a transaction across services, an event after commit, a page with a cursor, and a note with a version, so two edits cannot undo each other. | PostgreSQL with the migrations applied, and `DATABASE_URL`. | [Repositories](repositories.md), [Concurrency](concurrency.md) |
| [outbox](../examples/outbox/README.md) | An order whose receipt job and event are stored in its transaction and sent after the commit, and a consumer that does a message once though it comes twice. | PostgreSQL with the migrations applied, and `DATABASE_URL`. Set `REDIS_URL` for a queue that outlives the process. | [Outbox](outbox.md) |

Each of the three has its tables in `schema.ts`, the connection in `database.ts`, a
`drizzle.config.ts` and a `migrations` folder. Their tests run on PGlite, PostgreSQL in
memory, so they need no database server.

## Work outside a request

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [jobs](../examples/jobs/app.ts) | Methods that run on a clock (cron, interval), with injected services. | | [Scheduled jobs](jobs.md) |
| [events](../examples/events/app.ts) | One provider says that something happened and others react, in one process. | | [Events](events.md) |
| [queues](../examples/queues/app.ts) | A handler stores a job and answers, and a consumer runs it afterwards, with retries. | | [Queues](queues.md) |
| [mail](../examples/mail/app.ts) | Mail sent through a queue: a service that sends a welcome mail, and a test that reads it. | With Mailpit on your machine; see the header of `app.ts`. | [Mail](mail.md) |
| [i18n](../examples/i18n/app.ts) | Messages in the caller's language: typed keys, plurals, validation messages, and a cached value for each language. | | [Translations](i18n.md) |
| [instances](../examples/instances/app.ts) | The app as several processes: a cron job that one of them runs, and an event that all of them hear. | Runs as one process as it is. To see two share, set the same `REDIS_URL` and start it on `PORT=3000` and `PORT=3001`. | [More than one instance](instances.md) |
| [locks](../examples/locks/app.ts) | A slow report that one caller at a time builds, over all instances, and an order that the data lets be paid once. | Runs as one process as it is. Set `REDIS_URL` for locks that instances share. | [Locks](locks.md) |
| [opentelemetry](../examples/opentelemetry/app.ts) | One trace from a request through a queue to the consumer, a span of the app's own, and the trace's id in the log. `telemetry.ts` starts the SDK. | It sends to a collector on `http://localhost:4318`; `OTEL_TRACES_EXPORTER=console` prints instead. It needs `@opentelemetry/api` and `@opentelemetry/sdk-node`. | [OpenTelemetry](opentelemetry.md) |

## Pages, documents and clients

| Example | What it shows | Guide |
| --- | --- | --- |
| [site](../examples/site/app.ts) | Server-rendered pages with BraceML views (a layout, a form, error pages) beside a JSON API in the same app. The views are in its `views` folder. | [Views](views.md) |
| [openapi](../examples/openapi/app.ts) | An OpenAPI document generated from the routes' schemas, with a Swagger UI page. | [OpenAPI](openapi.md) |
| [client](../examples/client/app.ts) | The API called from TypeScript through the controllers' own types, with no generated code. | [Typed client](client.md) |
| [mcp](../examples/mcp/app.ts) | Routes that an AI agent calls as tools, over the Model Context Protocol, with their guards. The endpoint is `http://localhost:3000/mcp`. | [MCP](mcp.md) |

## Extending Hino

| Example | What it shows | Guide |
| --- | --- | --- |
| [plugin](../examples/plugin/app.ts) | A plugin of your own: a decorator, the plugin that collects the decorated methods, an event, a middleware, an error mapper and a clean stop. | [Writing a plugin](plugins.md) |
