# Hino documentation

Hino is an application layer for [Hono](https://hono.dev): controllers, dependency
injection, validation, guards, lifecycle and jobs, with Nest's decorator names on standard
decorators. These pages describe what is implemented today.

The same pages are in the npm package, in `node_modules/hinojs/docs`, next to one small app
per feature in [`examples`](../examples/README.md). `llms.txt` in this folder lists both
for a coding agent.

## Get started

- [Getting started](getting-started.md): install Hino and write the first app.
- [Examples](examples.md): which example app to copy for what.
- [Hino and other frameworks](comparison.md): a comparison with NestJS, Fastify, Express and Hono.
- [Hino for agents](for-agents.md): the rules a coding agent needs to write correct Hino code.

## Migrate to Hino

- [Plan a migration](migrating.md): run the old app and the new one together, and move a route at a time.
- [From NestJS](coming-from-nest.md): the same names, what differs, what is not there and how to move.
- [From Express](coming-from-express.md): what replaces `req`, `res`, routers and middleware.
- [From Fastify](coming-from-fastify.md): plugins, hooks and JSON Schema in Hino.
- [From Hono](coming-from-hono.md): add controllers to the Hono app you have.

## Build an app

### Fundamentals

- [Controllers and routes](controllers.md): routes, handlers, answers and API versions.
- [Dependency injection](dependency-injection.md): services, `inject()`, providers and scopes.
- [Validation](validation.md): schemas for what a route takes and what it returns.
- [Middleware](middleware.md): Hono middleware for the app, a controller or one route.
- [Errors](errors.md): what a client sees when something fails, and how to change it.
- [Configuration](configuration.md): typed settings from the environment, checked at the start.
- [Lifecycle and shutdown](lifecycle.md): start, health checks and a clean stop.
- [Writing a plugin](plugins.md): extend Hino with decorators, providers and routes of your own.

### APIs and real time

- [OpenAPI](openapi.md): an API description generated from the routes.
- [Typed client](client.md): call the API with the types of its controllers.
- [GraphQL](graphql.md): an endpoint with services as resolvers, and limits on a query.
- [MCP](mcp.md): routes as tools for AI agents.
- [Webhooks](webhooks.md): check the signature of a webhook that you receive.
- [Streaming](streaming.md): server-sent events and answers sent in parts.
- [WebSockets](websockets.md): messages both ways, rooms, sign-in and limits.

### Pages, files and mail

- [Views](views.md): pages rendered on the server with BraceML.
- [Translations](i18n.md): messages with typed keys, in the language of each request.
- [Uploads](uploads.md): receive small files as a field and large ones as they arrive.
- [File storage](storage.md): keep files on disk or in an S3-compatible store.
- [Mail](mail.md): send mail through a queue, with retries.

### Web frameworks

- [One app with a web framework](web-frameworks.md): how Hino works inside one, and when to run two apps.
- [Next.js](nextjs.md): server components, server actions and one route for the API.
- [SvelteKit](sveltekit.md): `load` functions, form actions and one route for the API.
- [Nuxt](nuxt.md): the typed client in pages, on the server and in the browser.
- [Angular](angular.md): Hino in Angular's server, and pages that call it through torioki.
- [re-runes and torioki](re-runes.md): the data of a React, Vue or Angular front end, written once, and when to take `query` or `resource`.

## Access and data

### Sign-in and access

- [Authentication](auth.md): find out who the caller is.
- [Guards](guards.md): decide which requests reach a handler, and list the public routes.
- [Permissions](permissions.md): decide who may do what.
- [better-auth](better-auth.md): sign-up, sign-in and sessions with better-auth.
- [brace-auth](brace-auth.md): sign-up, sign-in and sessions with brace-auth.

### Database

- [Drizzle and Drizzle Kit](database.md): tables, migrations and transactions.
- [Kysely, Prisma and MongoDB](orms.md): the same without Drizzle.
- [Repositories](repositories.md): a layer over Drizzle for the reads and writes of a table.
- [Concurrency](concurrency.md): two requests that change the same row.
- [Batching](batching.md): turn many reads of one request into one.

## Background work and reliability

### Background work

- [Scheduled jobs](jobs.md): run work at a time or at an interval.
- [Queues](queues.md): hand work to a consumer that retries it.
- [Events](events.md): let one service announce something and others react.
- [Outbox](outbox.md): store a job in the same transaction as the data it is about.
- [Command-line tasks](tasks.md): run a seed, a backfill or a repair with your services.

### Reliability

- [Cache](cache.md): keep an answer or a value, and drop it when the data changes.
- [Rate limiting](rate-limiting.md): limit how often a caller may ask.
- [Idempotency keys](idempotency.md): do the work once when a client sends a request again.
- [Retries and timeouts](resilience.md): calls to other services that hang or fail, and circuit breakers.
- [Locks](locks.md): one caller at a time, over all instances of the app.

## Run in production

### Test and observe

- [Testing](testing.md): test routes, services, jobs and sockets without a server.
- [OpenTelemetry](opentelemetry.md): traces and metrics.

### Deploy

- [Security](security.md): what to switch on before production, and what stays your work.
- [Containers and cloud](deployment.md): images, Kubernetes, AWS and Azure.
- [More than one instance](instances.md): what copies of the app must share.
- [Other runtimes](runtimes.md): Bun, Deno, AWS Lambda and Azure Functions.
- [Cloudflare Workers](cloudflare.md): run on Workers, and what is different there.
- [Stability](stability.md): which entries are stable or experimental, how a name is retired, which versions get fixes.

## Reference

- [Build tools](build-tools.md): which tools compile standard decorators, and how to set them up.
- [Performance](performance.md): what Hino adds to a request, and what costs something.
- [Benchmarks](benchmarks.md): measurements of Hino, Hono, Express, Fastify and NestJS.
