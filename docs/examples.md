# Examples

Hino comes with small apps for one feature each, and a few [whole projects](#whole-projects),
in [`examples`](../examples/README.md). Each is complete, type-checked and tested with the
package, so it matches the version it comes with. They are in the npm package too, in
`node_modules/hinojs/examples`.

A guide explains a feature and shows fragments. The example is the same feature as an app
that starts, with its imports and a test. Read the guide to understand, and copy from the
example to write.

This page says what each example shows. To find one by what you want to do ("return a
`201`", "check roles"), use the [index by task](../examples/README.md).

For Hino inside Next.js, SvelteKit, Nuxt or Angular there is a larger app, in a folder of its own that is not part
of the npm package: see [Web frameworks](web-frameworks.md).

## What is in an example

No folder needs another, so one can be copied alone. Each has at least these:

| File | What it is |
| --- | --- |
| `app.ts` | The code, or for a project its root. A comment at the top says what it shows, which guide explains it, and what Nest would have had in its place. It exports the app's `options` and `buildApp()`. |
| `main.ts` | Starts the app, on port 3000. |
| `app.test.ts` | Calls the routes through `createTestApp`, so it also shows how to test the feature. |

Some have more files, which their rows below or their own READMEs name.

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

## Whole projects

Start with `basic-api` for a first app. Take a project when you want to see how the features
live together; for one feature, take its example below.

| Project | What it shows | To start it |
| --- | --- | --- |
| [basic-api](../examples/basic-api/app.ts) | The features together in one small API: configuration, a service, a global guard with a public route, validated routes, a health endpoint, shutdown and OpenAPI. | Nothing else. |
| [better-auth](../examples/better-auth/README.md) | Accounts, a user's own notes and an admin area. better-auth keeps the users, passwords and sessions. | PostgreSQL with the migrations applied, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, and the packages `better-auth` and `@better-auth/drizzle-adapter`. |
| [shop](../examples/shop/README.md) | An API over products, orders and payment: a transaction over several services, sign-in by token, permissions for each order, idempotent payment, a signed webhook, mail through the outbox, a cache and files. | See [its README](../examples/shop/README.md): PostgreSQL, and its settings. |
| [helpdesk](../examples/helpdesk/README.md) | Tickets with server-rendered pages and forms, a JSON API, a WebSocket room per ticket, a feed that resumes, two languages, uploads, a job on one instance and tools for an AI agent, behind one access rule. | See [its README](../examples/helpdesk/README.md). |

## A larger app: a store

The store is in the folder `integrations` of the repository, which is not part of the npm package. Its back end is Hino with
GraphQL, and its front end is SvelteKit with pages in BraceML.

| Project | What it shows | To start it |
| --- | --- | --- |
| [store-api](https://github.com/pavlovt/hino/tree/main/integrations/store-api) and [store](https://github.com/pavlovt/hino/tree/main/integrations/store) | A shop: catalogue, cart, checkout with a fake payment, accounts and an admin. Resolver classes, loaders, guards on fields, limits, a subscription, sign-in with better-auth, photo uploads, and typed operations as objects or with gql.tada. Tests of the back end, and of the pages in a browser. | In `integrations`: `pnpm install`, then `pnpm --filter store dev`. PGlite keeps the database in a folder. The same shop has front ends in [React, Vue and Angular](graphql.md#the-store-in-react-vue-and-angular). See [GraphQL](graphql.md#a-larger-example-the-store) and [SvelteKit](sveltekit.md#a-larger-example-the-store). |

## Routes and requests

| Example | What it shows | Guide |
| --- | --- | --- |
| [controllers](../examples/controllers/app.ts) | Paths, what a handler returns, status codes such as `201` and `204`, headers and redirects. | [Controllers and routes](controllers.md) |
| [inheritance](../examples/inheritance/app.ts) | A base controller for the routes of several resources, and what a subclass keeps of its guards and of `@Public()`. | [Controllers and routes](controllers.md), [Guards](guards.md) |
| [versioning](../examples/versioning/app.ts) | Two versions of a controller side by side, and one route that both share. | [Controllers and routes](controllers.md#api-versions) |
| [validation](../examples/validation/app.ts) | One set of schemas per route that checks the body, the path parameters, the query string and the cookies, types the handler and filters the response. Also several response statuses and a limit on the body's size. Responses filtered by their schema. | [Validation and contracts](validation.md) |
| [uploads](../examples/uploads/app.ts) | A picture checked by the schema and by its first bytes, a video streamed to disk without holding it in memory, and both sent back as downloads. Its routes need a sign-in: `token-of-ada` or `token-of-bob` as a bearer token. | [Uploads](uploads.md) |
| [storage](../examples/storage/app.ts) | An upload streamed into a folder of the disk under a key of the application, given back as a download and removed. With S3 the same code. Its routes need a sign-in: `token-of-ada` or `token-of-bob` as a bearer token. | [File storage](storage.md) |
| [errors](../examples/errors/app.ts) | Exceptions as RFC 9457 problem documents, and `mapError`, which turns the errors of your own services into HTTP errors in one place. A table of every built-in exception, and `renderProblem`. An account is its owner's: sign in as `token-of-ada`. | [Errors](errors.md) |
| [own-server](../examples/own-server/app.ts) | Plain Hono routers mounted behind the guards, a prefix, `@Options()` and `@All()`, and your own Node server with Hino's graceful shutdown. `API_KEY` opens the guarded routes. | [Guards and access rules](guards.md), [Lifecycle](lifecycle.md) |
| [middleware](../examples/middleware/app.ts) | Hono's middleware for CORS, security headers, request ids and ETags, and a middleware class of your own that uses a service. Secrets kept out of the log. | [Middleware](middleware.md) |
| [graphql](../examples/graphql/app.ts) | Resolver classes with guards and roles on their fields and an open `login`, errors that are logged and hidden, limits on the depth and the cost of a query, JSON only, a subscription that ends when the user signs out, a front end with typed queries, and GraphiQL in development. Needs one more package, `graphql`. | [GraphQL](graphql.md) |
| [rate-limiting](../examples/rate-limiting/app.ts) | A default limit for the app, a stricter one for signing in, none for a status route, and callers counted by user. Counts in Redis with `REDIS_URL`. The client's address behind a proxy. | [Rate limiting](rate-limiting.md) |
| [idempotency](../examples/idempotency/app.ts) | A payment that a client may send again and that is made once, an error that frees its key, and keys that belong to their caller. Keeps the answers in Redis with `REDIS_URL`. | [Idempotency keys](idempotency.md) |
| [webhooks](../examples/webhooks/app.ts) | Signed webhooks of a Standard Webhooks sender and of GitHub, behind a global login. Each delivery is worked on once: through a queue under its id, or with `once`. The raw body kept beside a validated one. | [Webhooks received](webhooks.md) |
| [tasks](../examples/tasks/app.ts) | A seed command with typed arguments and a console, run with the app's services and without its server. `task.ts` runs work once with `runTask()`. | [Tasks from the command line](tasks.md) |
| [streaming](../examples/streaming/app.ts) | A route that sends server-sent events from an async generator. Its routes need a sign-in: `token-of-ada` or `token-of-bob` as a bearer token. `EventLog` resumes a feed, and `EventLogs` one for each user. | [Streaming](streaming.md) |
| [websockets](../examples/websockets/app.ts) | A chat with rooms behind a cookie login, with a schema for each event, a service that sends to a room, a sign-out that closes the sockets, and a page to try it in. | [WebSockets](websockets.md) |

## Services and configuration

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [dependency-injection](../examples/dependency-injection/app.ts) | Services, tokens, the four provider shapes, a list of providers under one token, scopes, and two services that need each other. | | [Dependency injection](dependency-injection.md) |
| [config](../examples/config/app.ts) | Environment variables checked against a schema at boot and injected with their types. | Set `PUBLIC_URL`. Without it the app does not start, which is the point. | [Configuration](configuration.md) |
| [lifecycle](../examples/lifecycle/app.ts) | Code at startup and at shutdown, health endpoints, a graceful shutdown, and logs with the request id. | | [Lifecycle, health and shutdown](lifecycle.md) |
| [cache](../examples/cache/app.ts) | Single products and searches kept for a minute with `getOrSet`, dropped by the write that changes them, with tags. Keeps them in Redis with `REDIS_URL`. | | [Cache](cache.md) |
| [batching](../examples/batching/app.ts) | 50 books with their authors, read with 2 calls of the database by a `Loader`, and with 51 without it. The test counts them. | | [Batching](batching.md) |
| [testing](../examples/testing/app.test.ts) | The test file is the example: routes called without a server, with a fake for a service, for a value behind a token and for the configuration. | | [Testing](testing.md) |

## Who may call a route

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [guards](../examples/guards/app.ts) | A guard of your own, public routes, roles, and the signed-in user passed from the guard to the handler. | | [Guards and access rules](guards.md) |
| [decorators](../examples/decorators/app.ts) | Decorators of your own with `createDecorator()` and `SetMetadata`, read by a guard, and `routeOf()`. | | [Guards and access rules](guards.md) |
| [credentials](../examples/credentials/app.ts) | A JWT for people and an API key for machines in one app, with `firstOf()`. | `JWT_SECRET` (32 characters or more) and `PRINTER_API_KEY` (16 or more). | [Authentication](auth.md) |
| [auth-jwt](../examples/auth-jwt/app.ts) | Sign-in with a JSON Web Token: `jwtAuth()` reads the token, and the guards of `hinojs/auth` decide. Its test calls a guarded route without a token. | | [Authentication](auth.md) |
| [permissions](../examples/permissions/app.ts) | `@Permission()` in front of a route and the check of one record in its handler, both answered by one plain function, with a test that no route gives a record to a stranger. | | [Permissions](permissions.md) |
| [brace-auth](../examples/brace-auth/app.ts) | Sign-in, API keys and forced two-factor login with brace-auth, over `node:sqlite`. | Node 22.13 or later (22.12 needs `--experimental-sqlite`). `DATABASE_FILE` keeps the users, `TWO_FACTOR_REQUIRED=true` asks for a second factor. | [Sign-in with brace-auth](brace-auth.md) |
| [better-auth](../examples/better-auth/README.md) | Sign-in with better-auth, as a small project: see [Whole projects](#whole-projects). | As above. | [Sign-in with better-auth](better-auth.md) |

## Database

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [drizzle](../examples/drizzle/README.md) | Drizzle on PostgreSQL: a provider for the connection, tables that give the routes their schemas, a transaction, and migrations by Drizzle Kit. Its routes need a sign-in: `token-of-ada` or `token-of-bob` as a bearer token. | PostgreSQL with the migrations applied, and `DATABASE_URL`. | [Database](database.md) |
| [repository](../examples/repository/README.md) | The same app as drizzle on `hinojs/drizzle`, with sign-in: services that extend `Repository`, a transaction across services, an event after commit, pages by cursor and by number, and each note only for its owner, with a version against lost edits. | PostgreSQL with the migrations applied, `DATABASE_URL` and `JWT_SECRET` (32 characters or more). | [Repositories](repositories.md), [Concurrency](concurrency.md) |
| [outbox](../examples/outbox/README.md) | An order whose receipt job and event are stored in its transaction and sent after the commit, and a consumer that does a message once though it comes twice. | PostgreSQL with the migrations applied, and `DATABASE_URL`. Set `REDIS_URL` for a queue that outlives the process. | [Outbox](outbox.md) |
| [orders](../examples/orders/README.md) | Products, customers and orders with lines: a list with filters and a cursor, an order with its relations in one query, an order placed in a transaction with its job in the outbox, a cached read and a rate limit for each customer. | `JWT_SECRET` (32 characters or more). The database is in memory; with `DATABASE_URL` it is PostgreSQL with the migrations applied. Set `REDIS_URL` for several processes. | [Repositories](repositories.md), [Outbox](outbox.md), [Cache](cache.md) |
| [sqlite](../examples/sqlite/README.md) | Workshops and bookings on SQLite: a transaction that gives the last seat once, a version against lost edits, pages by cursor, a job in the outbox, and what a transaction that waits does to the rest. | Node 22.16, 24 or Bun. The database is in memory; with `DATABASE_FILE` it is that file, with the migrations applied. | [Repositories](repositories.md#sqlite), [Outbox](outbox.md) |
| [kysely](../examples/kysely/README.md) | The same app as drizzle on Kysely: a provider for the connection, a transaction that methods share, and `databaseErrors()` of `hinojs/postgres`. | PostgreSQL with the migrations applied, and `DATABASE_URL`. | [Kysely, Prisma and MongoDB](orms.md) |
| [prisma](../examples/prisma/README.md) | The same app as drizzle on Prisma 7: a provider for the client, an interactive transaction, and a mapper for Prisma's error codes. | `prisma generate`, PostgreSQL with the migrations applied, and `DATABASE_URL`. | [Kysely, Prisma and MongoDB](orms.md) |

Each of the first five has its tables in `schema.ts`, the connection in `database.ts`, a
`drizzle.config.ts` and a `migrations` folder. Their tests run on PGlite, PostgreSQL in
memory, or on SQLite in memory, so they need no database server.

## Work outside a request

| Example | What it shows | To start it | Guide |
| --- | --- | --- | --- |
| [jobs](../examples/jobs/app.ts) | Methods that run on a clock (cron, interval), with injected services. | | [Scheduled jobs](jobs.md) |
| [events](../examples/events/app.ts) | One provider says that something happened and others react, in one process. | | [Events](events.md) |
| [queues](../examples/queues/app.ts) | A handler stores a job and answers, and a consumer runs it afterwards, with retries. A listener for a job that failed for good, and a limit by address. | | [Queues](queues.md) |
| [mail](../examples/mail/app.ts) | Mail sent through a queue: a service that sends a welcome mail, and a test that reads it. A failure of the server handled, and a limit by address. | With Mailpit on your machine; see the header of `app.ts`. | [Mail](mail.md) |
| [i18n](../examples/i18n/app.ts) | Messages in the caller's language: typed keys, plurals, validation messages, and a cached value for each language. | | [Translations](i18n.md) |
| [instances](../examples/instances/app.ts) | The app as several processes: a cron job that one of them runs, a slow one that no two run at once, and an event that all of them hear. | Runs as one process as it is. To see two share, set the same `REDIS_URL` and start it on `PORT=3000` and `PORT=3001`. | [More than one instance](instances.md) |
| [locks](../examples/locks/app.ts) | A slow report that one caller at a time builds, over all instances, and an order that the data lets be paid once. Its routes need a sign-in: `token-of-ada` or `token-of-bob` as a bearer token. | Runs as one process as it is. Set `REDIS_URL` for locks that instances share. | [Locks](locks.md) |
| [resilience](../examples/resilience/app.ts) | A bank that is sometimes away: a rate that is asked for again, a transfer that is made once though its answer was lost, and a circuit breaker that stops asking. `TimeoutError` as a `504` and an open circuit as a `503`. | Its own bank fails every second time. Set `BANK_URL` for another. | [Retries, timeouts and circuit breakers](resilience.md) |
| [deployment](../examples/deployment/README.md) | One image as a server, a worker and a migration, with its Dockerfile, its Kubernetes manifests and a shutdown that loses no request and no job. | PostgreSQL with the migrations applied, `DATABASE_URL` and `REDIS_URL`. | [Deployment](deployment.md) |
| [cloudflare](../examples/cloudflare/README.md) | A Worker: a notice that goes through a Cloudflare Queue to a board and to open WebSockets, a Cron Trigger, and a rate limit, a lock and a cache in Durable Objects. | `npx wrangler dev` in its folder, not `tsx`; in a clone, after `pnpm build`. No account. | [Cloudflare Workers](cloudflare.md) |
| [opentelemetry](../examples/opentelemetry/app.ts) | One trace from a request through a queue to the consumer, a span of the app's own, and the trace's id in the log. `telemetry.ts` starts the SDK. | It sends to a collector on `http://localhost:4318`; `OTEL_TRACES_EXPORTER=console` prints instead. It needs `@opentelemetry/api` and `@opentelemetry/sdk-node`. | [OpenTelemetry](opentelemetry.md) |

## Pages, documents and clients

| Example | What it shows | Guide |
| --- | --- | --- |
| [site](../examples/site/app.ts) | Server-rendered pages with BraceML views (a layout, a form, error pages) beside a JSON API in the same app. The views are in its `views` folder. | [Views](views.md) |
| [openapi](../examples/openapi/app.ts) | An OpenAPI document generated from the routes' schemas, with a Swagger UI page. Security per route, routes left out, and the document as a value. | [OpenAPI](openapi.md) |
| [client](../examples/client/app.ts) | The API called from TypeScript through the controllers' own types, with no generated code. | [Typed client](client.md) |
| [mcp](../examples/mcp/app.ts) | Routes that an AI agent calls as tools, over the Model Context Protocol, with their guards. The endpoint is `http://localhost:3000/mcp`. Resources and prompts too. | [MCP](mcp.md) |

## Extending Hino

| Example | What it shows | Guide |
| --- | --- | --- |
| [plugin](../examples/plugin/app.ts) | A plugin of your own: a decorator, the plugin that collects the decorated methods, an event, a middleware, an error mapper and a clean stop. A decorator that stops the boot without its plugin. | [Writing a plugin](plugins.md) |
