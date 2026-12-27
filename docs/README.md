# Hino documentation

Hino is an application layer for [Hono](https://hono.dev): controllers, dependency
injection, validation, guards, lifecycle and jobs, with Nest's decorator names on standard
decorators. These pages describe what is implemented today.

The same pages are in the npm package, in `node_modules/hinojs/docs`, next to one small app
per feature in [`examples`](../examples/README.md). `llms.txt` in this folder lists both
for a coding agent.

## Start

- [Getting started](getting-started.md)
- [Coming from Nest](coming-from-nest.md)
- [Hino and other frameworks](comparison.md)
- [Hino for agents](for-agents.md)
- [Examples](examples.md)

## Guides

- [Controllers and routes](controllers.md)
- [Dependency injection](dependency-injection.md)
- [Validation and contracts](validation.md)
- [Uploads](uploads.md)
- [File storage](storage.md)
- [Mail](mail.md)
- [Translations](i18n.md)
- [Guards and access rules](guards.md)
- [Webhooks received](webhooks.md)
- [Tasks from the command line](tasks.md)
- [Authentication: who the caller is](auth.md)
- [Permissions: who may do what](permissions.md)
- [Sign-in with better-auth](better-auth.md)
- [Sign-in with brace-auth](brace-auth.md)
- [Errors](errors.md)
- [Middleware](middleware.md)
- [Rate limiting](rate-limiting.md)
- [Cache](cache.md)
- [Batching: many reads as one](batching.md)
- [Idempotency keys](idempotency.md)
- [Streaming](streaming.md)
- [WebSockets](websockets.md)
- [GraphQL](graphql.md)
- [Views: pages with BraceML](views.md)
- [MCP: routes as tools for AI agents](mcp.md)
- [Configuration](configuration.md)
- [Database: Drizzle and Drizzle Kit](database.md)
- [Repositories: a layer over Drizzle](repositories.md)
- [Concurrency: two requests and one row](concurrency.md)
- [Lifecycle, health and shutdown](lifecycle.md)
- [Scheduled jobs](jobs.md)
- [Events](events.md)
- [Queues](queues.md)
- [Outbox: a job with the data](outbox.md)
- [Locks](locks.md)
- [Retries, timeouts and circuit breakers](resilience.md)
- [OpenTelemetry](opentelemetry.md)
- [More than one instance](instances.md)
- [Deployment: containers, Kubernetes, AWS and Azure](deployment.md)
- [Bun, Deno, AWS Lambda and Azure Functions](runtimes.md)
- [Cloudflare Workers](cloudflare.md)
- [OpenAPI](openapi.md)
- [Typed client](client.md)
- [Testing](testing.md)
- [Writing a plugin](plugins.md)

## Reference

- [Build tools](build-tools.md)
- [Performance](performance.md)
- [Benchmarks: Hino, Hono, Express, Fastify and NestJS](benchmarks.md)
