# Plan: Hino, an application layer for Hono

Status on 2026-12-23: M0 to M5 are done (core, HTTP, contracts, guards, lifecycle, Node,
testing, config, schedule, events), with docs and the site section. Next is M6 (OpenAPI).
Nothing is published to npm; the version stays 0.1.0 until the first release.

## Context

Hono is small and fast but gives a growing backend no structure: no services, no
lifecycle, no jobs, no single contract per route. Nest gives all of that but is heavy and
tied to legacy decorators with type reflection. HonestJS tried "Nest on Hono" by copying
Nest exactly (`experimentalDecorators` + `emitDecoratorMetadata` + `reflect-metadata`); it
is MIT, stuck at 0.1.22, last commit 2026-05-07. We reuse nothing from it but the idea.

**Hino** makes a Hono app introspectable (routes and dependencies exist as data) and
builds the application layer on that. Work is done at boot; the request path stays one
closure per route.

Decisions already made:

- **Syntax:** Nest's decorator names and structure, on standard (TC39) decorators.
  No parameter decorators: inputs are declared on the route, services come from `inject()`.
- **Runtime for v1:** Node.js only. Adapter interfaces are shaped so Workers, Bun and Deno
  can be added later without API changes.
- **Audience:** public open-source release from the start (docs, examples, benchmarks, CI,
  npm publishing).
- **Name:** Hino, npm package `hino` (unpublished on npm on 2026-12-23; trademarks not
  checked, and Hino is also a truck maker's brand).

## Target API

```ts
import { Controller, Get, Post, Injectable, UseGuards, Public, inject, createApp, type Input } from 'hino'
import { listen } from 'hino/node'

@Injectable()
class UserService {
  private db = inject(Db)
}

const createNote = { params: IdParams, body: CreateNote, response: Note } // any Standard Schema

@Controller('users')
@UseGuards(AuthGuard)
class UserController {
  private users = inject(UserService)

  @Post(':id/notes', createNote)
  create({ params, body }: Input<typeof createNote>, c: Context) {
    return this.users.addNote(params.id, body) // plain value -> JSON, filtered by `response`
  }

  @Public()
  @Get('health')
  health() { return { ok: true } }
}

const app = await createApp({ controllers: [UserController], guards: [], providers: [] })
await listen(app, { port: 3000 }) // app.hono is a plain Hono instance
```

### Nest names kept, and where Hino differs

| Area | Same name as Nest | Different from Nest |
|---|---|---|
| Routing | `@Controller`, `@Get/@Post/@Put/@Patch/@Delete/@All`, `@HttpCode`, `@Header`, `@Redirect` | Schemas are the route decorator's 2nd argument; handler is `(input, c)` instead of `@Body()/@Param()/@Query()` |
| DI | `@Injectable({ scope })`, `Scope`, provider shapes `useValue/useFactory/useClass/useExisting` | `inject(Token)` in field initialisers instead of constructor injection; no `@Module` (decorated classes are provided automatically) |
| Guards | `@UseGuards`, `CanActivate`, `ExecutionContext`, `@SetMetadata` | `ExecutionContext` exposes the Hono `Context`; `@Use(mw)` attaches raw Hono middleware; `@Public()` is built in and skips guards |
| Errors | `HttpException`, `NotFoundException`, `BadRequestException`, ... | Rendered as RFC 9457 `application/problem+json`; no exception-filter classes |
| Lifecycle | `OnApplicationBootstrap`, `OnApplicationShutdown` | No module-level hooks |
| Jobs | `@Cron`, `@Interval`, `@Timeout`, `@OnEvent` | Queue consumers are method decorators (`@Consume`) |
| OpenAPI | `@ApiTags`, `@ApiOperation`, `@ApiResponse` | Document is built from the route schemas, not from DTO classes |

Not in v1: modules, pipes, interceptors, parameter decorators, ORM, CLI generators,
WebSockets, OpenTelemetry, non-Node adapters.

## Architecture

- **Metadata** (`src/metadata.ts`): decorators write to `context.metadata`
  (`Symbol.metadata`, TS 5.2+). `src/polyfill.ts` defines `Symbol.metadata` before any
  user class is evaluated. No `reflect-metadata`.
- **Type-checked routes:** route decorators are typed so the decorated method must accept
  `Input<S>` for the schemas given; a mismatch is a compile error.
- **Container** (`src/di/`): tokens are classes or `createToken<T>(name)`. `inject()` reads
  a module-level injection context set synchronously during construction (no
  `AsyncLocalStorage`). Singletons by default, all resolved in `createApp` so missing
  providers and cycles fail at boot. `Scope.REQUEST` is opt-in, created lazily per
  request; a singleton that injects a request-scoped service is an error.
- **Registration** (`src/http/router.ts`): for each route, build the handler chain once
  and call `hono.on(method, path, ...chain)`. Steps that are not configured (guards,
  validation, response filtering) are not added to the chain at all.
- **Route table:** `app.routes()` returns method, path, controller, handler, guards,
  metadata and schemas. OpenAPI, the route audit and the typed client all read from it.
- **Plugins:** schedule, events, queues and OpenAPI attach through
  `createApp({ plugins: [...] })`, so the core never imports them.
- **Reused from Hono, not rebuilt:** routers, `Context`, `HTTPException` (also honoured by
  the error renderer), `hono/request-id`, all existing middleware via `@Use`,
  `@hono/node-server` for serving, `@hono/swagger-ui` for the docs page.
- **Schemas:** `@standard-schema/spec` types only, so zod, valibot and arktype all work.
  JSON Schema for OpenAPI comes from the library's Standard JSON Schema support where it
  exists, else from a converter the user passes.

## Repository layout

Single package, ESM only, Node >= 22, `hono` as a peer dependency, subpath exports.

```
package.json  tsconfig.json  biome.json  vitest.config.ts  README.md  CHANGELOG.md  LICENSE
src/
  index.ts            public exports
  polyfill.ts         Symbol.metadata
  metadata.ts
  app.ts              createApp, App (hono, fetch, routes(), get(), close())
  config.ts           createConfig(schema): env validated at boot
  di/                 container.ts  inject.ts  tokens.ts  decorators.ts
  http/               decorators.ts  router.ts  input.ts  response.ts  guards.ts  exceptions.ts
  vite/               decorators() plugin for Vite 8 / Vitest 5      -> hino/vite
  node/               listen(), graceful shutdown, health            -> hino/node
  testing/            createTestApp({ overrides })                   -> hino/testing
  schedule/           @Cron/@Interval/@Timeout, ScheduleAdapter       -> hino/schedule
  events/             EventBus, @OnEvent                              -> hino/events
  openapi/            createOpenApiDocument, @Api* decorators         -> hino/openapi
  queue/              createQueue, @Consume, memory + BullMQ          -> hino/queue
  client/             createClient<Controllers>                       -> hino/client
test/                 mirrors src/, plus types/ and toolchains/
examples/             basic-api/  jobs/
bench/                plain Hono vs Hino vs Nest
docs/                 guides in Markdown
.github/workflows/ci.yml
```

Tooling: pnpm 12, TypeScript 7, `tsc` build, Vitest 5, Biome 2. Work happens on `main`.
Version starts at 0.1.0 in `package.json`, with a `CHANGELOG.md` line per version.

## Milestones

Each milestone ends with tests green, docs for what it added, and a commit.

**M0. Scaffold and toolchain check. Done.** `pnpm test:toolchains` compiles and runs one
decorated class under five tools. Result: tsc, esbuild, tsx and SWC work as they are.
Vitest 5 / Vite 8 does not: its Oxc transformer compiles only legacy decorators and
passes standard ones through. `hino/vite` exports a `decorators()` plugin that lowers
them with esbuild first. Node's own type stripping cannot run decorators at all.

**M1. Metadata and DI. Done.** `metadata.ts`, container, `inject`, tokens, provider shapes,
`@Injectable`, three scopes, the `CONTEXT` token, boot-time cycle, missing-provider and
async-factory errors.

**M2. HTTP core.** `@Controller`, method decorators, `@Use`, `@HttpCode/@Header/@Redirect`,
registration onto Hono, return-value handling (Response passes through, value becomes
JSON, POST defaults to 201 as in Nest), exception classes and problem+json renderer.

**M3. Contracts and guards.** Schemas on routes, `Input<S>` type checking, validation
errors as problem+json, response filtering through the `response` schema, `@UseGuards`,
global guards, `@SetMetadata`, `@Public`, `@Roles`, `app.routes()`, and a
`requireGuards` option that fails boot when a route has neither a guard nor `@Public()`.

**M4. Lifecycle, Node, testing, config.** Bootstrap and shutdown hooks (reverse order,
with timeout), `listen()` with graceful shutdown on SIGTERM/SIGINT, health endpoint
collected from services, logger interface, request id, `createTestApp` with provider
overrides, `createConfig`. Example `examples/basic-api`, first benchmark, README and
guides. **Release 0.1.0** to npm (publishing waits for a go-ahead).

**M5. Schedule and events.** `@Cron` (via `croner`), `@Interval`, `@Timeout`, overlap
protection, jobs stopped and awaited on shutdown; in-process `EventBus` and `@OnEvent`.
`ScheduleAdapter` interface kept runtime-neutral. **0.2.0.**

**M6. OpenAPI.** OpenAPI 3.1 document from the route table, built lazily and cached;
`@ApiTags/@ApiOperation/@ApiResponse`; docs page via `@hono/swagger-ui`. **0.3.0.**

**M7. Queues.** `createQueue<T>(name, schema)`, `@Consume`, in-memory adapter for dev and
tests, BullMQ adapter as an optional peer dependency. **0.4.0.**

**M8. Typed client.** `createClient<[typeof UserController]>()`: types come from the
controller classes via `import type`; paths and methods come from a small manifest
written from `app.routes()`. Least certain part of the design; prototype first, and fall
back to generating the client from the OpenAPI document if the types prove fragile.
**0.5.0.**

## Performance rules

- No scanning and no reflection: controllers are listed explicitly, metadata is read once.
- Singletons are built at boot; nothing is resolved per request unless a service opts into
  request scope.
- The per-route chain is assembled at registration; an unconfigured feature costs nothing.
- Response filtering can be switched off per app for hot paths.
- `bench/` tracks requests per second against plain Hono for three routes (no schema,
  validated body, guarded). Target: within 10% of plain Hono on the no-schema route.

## Verification

- **Unit and integration tests** (Vitest): each feature through `app.hono.request()`, so
  tests cover the real Hono path. Run `pnpm test`.
- **Type tests** (`test/types/`): `tsc --noEmit` with `@ts-expect-error` cases, e.g. a
  handler whose input type does not match its schemas must fail to compile.
- **Toolchain matrix** (`test/toolchains/`): same fixture under tsc, esbuild, tsx, SWC and
  Vitest; runs in CI.
- **End-to-end smoke** on `examples/basic-api`: start with `listen()`, call a valid route,
  an invalid body (expect 400 problem+json), a guarded route without credentials (expect
  401), then send SIGTERM and check in-flight requests finish and shutdown hooks run.
- **DI checks:** boot fails with a readable error for a missing provider, a cycle, and a
  singleton depending on a request-scoped service; `createTestApp` override replaces a
  real service.
- **Jobs (M5):** fake timers prove a cron fires, does not overlap, and stops on shutdown.
- **OpenAPI (M6):** generated document validates against the OpenAPI 3.1 schema.
- **Benchmark:** `pnpm bench` prints the comparison table; result recorded in the README.
