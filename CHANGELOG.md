# Changelog

## 0.1.0 (unreleased)

- Controllers and routes on a plain Hono instance: `@Controller`, `@Get`, `@Post`, `@Put`,
  `@Patch`, `@Delete`, `@Options`, `@All`, `@Use`, `@HttpCode`, `@Header`, `@Redirect`.
- Dependency injection: `@Injectable`, `inject()`, tokens, value, class, factory and alias
  providers, singleton, request and transient scopes, with cycle and missing-provider
  errors at boot.
- Contracts: Standard Schema validation for params, query, headers and body, handler types
  checked against the schemas at compile time, and response filtering.
- Guards: `@UseGuards`, `@Public`, `@Roles`, `@SetMetadata`, `createDecorator`, global
  guards, and `requireGuards`.
- Errors as RFC 9457 `application/problem+json`, with the `HttpException` family.
- `createConfig`: schema-validated configuration as an injectable token.
- Lifecycle hooks, a health endpoint, a `Logger`, and a route table from `app.routes()`.
- `hino/schedule`: `@Cron`, `@Interval`, `@Timeout`, overlap protection, and a `Scheduler` to
  list and run jobs. Running jobs are awaited on shutdown.
- `hino/events`: `EventBus`, `@OnEvent` and typed events with `createEvent`.
- `hino/node`: `listen()` with graceful shutdown.
- `hino/testing`: `createTestApp` with provider overrides.
- `hino/vite`: plugin that compiles standard decorators under Vite 8 and Vitest 5.
