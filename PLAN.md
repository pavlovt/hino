# Plan: Hino, an application layer for Hono

**Hono 5. Done on 2026-12-23, as 0.6.0.** The peer range is `hono ^5.0.0` and
`engines.node` is `>=22.12`, Hono 5's own minimum. Hono 4 is not in the range: only one
major version is tested, and an application on Hono 4 stays on Hino 0.5. No source file
changed. `@hono/node-server` 2.1 and `@hono/swagger-ui` 0.6 already accept Hono 5. On Hono
5.0.4: `pnpm typecheck`, `pnpm test` (57 tests), `pnpm test:toolchains`, `pnpm test:e2e` and
`pnpm bench` pass; the BullMQ test needs Redis and was not run. Every `hono/*` module named
under "Hono middleware for what Hino does not build" exists in Hono 5.

Status on 2026-12-26, at 0.48.0: every milestone from M0 to M26 is done. M27 to M37 are done:
what a comparison with NestJS, AdonisJS and Fastify found missing. 0.23.1 and 0.24.0 are the
fixes and the additions that a second audit and a review named (`AUDIT.md`, `REVIEW.md`); what
of them was left alone is under 0.24.0 in "Open items from finished milestones". 0.25.0 to
0.29.0 came from moving brace-cms onto Hino and have no milestone. M37 fixed what the
audit of 0.41.0 found (`AUDIT-0.41.0.md`), and M39 is running in the cloud. M40 is Cloudflare. M38 (performance), M41 (against other
frameworks), M43 (the repository layer and the outbox on SQLite), M45 (`hinojs/graphql` past its core; its
example project is the store of M49) and M46 (performance of error answers, uploads and events) were
finished on 2026-12-27, and M49 (a store with SvelteKit, BraceML and GraphQL) and M50 (the audit of 0.58.1,
`AUDIT-0.58.1.md`) on 2026-12-28. Open: M47 (ready for 1.0) and M48 (other ORMs).
Both packages are on npm since 2026-12-26, from 0.47.0 on. The list is under "Open items from finished milestones".

When each milestone was added, on 2026-12-23 after M0 to M8 unless a line says otherwise:

- M9 to M12: docs for coding agents, streaming, BraceML views, MCP.
- M13 to M19: gaps found in a review of the code.
- M20: examples for coding agents.
- M21: a guide and an example for Drizzle and Drizzle Kit.
- M22 and M23: plugin additions with a guide for writing a plugin, and `hino/drizzle`, a
  repository layer for Drizzle.
- M24 and M25: `hino/auth` (who the caller is) and `hino/better-auth`.
- M26: database additions (concurrency, writes by filter, batches).
- M27 to M36, on 2026-12-25: gaps found in a comparison with other frameworks.
- M37, on 2026-12-26: the audit of 0.41.0.
- M38, on 2026-12-26: performance, measured on Brace CMS and on an example application.
- M39, on 2026-12-26: what is missing for several pods on AWS, Azure or Kubernetes.
- M40, on 2026-12-26: Cloudflare Workers, and Cloudflare's own services as adapters.
- M41, on 2026-12-26: a benchmark against NestJS, Express, Fastify and Hono, and a page that compares them.
- M42 and M43, on 2026-12-26: what of "What Hino does not have" in `docs/comparison.md` is worth
  building: retries, timeouts and a circuit breaker, and the repository layer and the outbox on SQLite.
- M44, on 2026-12-26: the core of `hinojs/graphql`, after `@hono/graphql-server` was tried for
  `docs/graphql.md`.
- M45, on 2026-12-26: what M44 left out, types for the front end and a whole project as an example,
  each part a release of its own.
- M46, on 2026-12-27: what the benchmark of M41 shows that can be made faster.
- M47, on 2026-12-27: what has to be true before the interface is frozen as 1.0.
- M48, on 2026-12-27: a guide for Prisma and Kysely, and the outbox for applications without Drizzle.
- M49, on 2026-12-27: a store with SvelteKit and BraceML that takes its data through GraphQL, with the
  types of its queries from Hino. It takes parts 7 and 8 of M45.
- M50, on 2026-12-28: the audit of 0.58.1, with what of it is not taken over and why.
- M51, on 2026-12-29: the tracker with Angular, and torioki as the HTTP client of the trackers with React,
  Vue and Angular. Steps 1 and 2 are done.
- M52, on 2026-12-29: the store's front end again with re-runes. A trial in React comes first, in the
  repository of re-runes; Vue and Angular follow when what it found is fixed. The trial is built.

The version follows the milestones:

| Version | What it holds |
| --- | --- |
| 0.5.0 | M0 to M8: core, HTTP, contracts, guards, lifecycle, Node, testing, config, schedule, events, OpenAPI, queues, typed client |
| 0.6.0 | Hono 5 |
| 0.7.0 | M13 |
| 0.8.0 | M10 |
| 0.9.0 | M9 and M20 |
| 0.10.0 | M14 |
| 0.11.0 | M15 |
| 0.12.0 | M16 |
| 0.13.0 | M22 |
| 0.14.0 | `Plugin.middleware`, added to M22 afterwards |
| 0.15.0 | M17 |
| 0.16.0 | M19 |
| 0.17.0 | M23 |
| 0.18.0 | M11 |
| 0.19.0 | M12 |
| 0.20.0 | M24 |
| 0.21.0 | M25 |
| 0.21.1, 0.21.2, 0.22.0 | Fixes from a review, a security review and an audit of the whole project |
| 0.23.0 | M26 |
| 0.23.1, 0.24.0 | Fixes and additions from a second audit and a review of the whole project |
| 0.25.0 | `renderProblem`, found while moving brace-cms onto Hino |
| 0.26.0 | The package is `hinojs`, the starter `create-hinojs` |
| 0.27.0 | `routeOf`, `guardUnknownPaths`, `mount`, `plainRoutes`, `gracefulShutdown` |
| 0.28.0, 0.29.0 | `hinojs/brace-auth`, and routers in `mount` that are made at boot |
| 0.30.0 | M27, and API keys in `hinojs/brace-auth` |
| 0.31.0, 0.31.1 | M28, and a fix for connections after an early answer |
| 0.32.0 | M29 |
| 0.33.0 | M30 |
| 0.34.0 | M31 |
| 0.35.0 | M34 |
| 0.36.0 | M32 |
| 0.37.0 | M33 |
| 0.38.0 | M35 |
| 0.39.0 | Mail and translations of M36 |
| 0.40.0 | Streams, MCP, test rows and the audit in CI, of M36 |
| 0.41.0 | Permissions, authenticators, inherited guards and log redaction, the end of M36 |
| 0.42.0 | Step 1 of M37, the serious findings of the audit, and the examples |
| 0.43.0 | Step 2 of M37, and what the first evaluation found |
| 0.44.0 | Step 3 of M37 |
| 0.45.0 | Step 4 of M37, which ends it |
| 0.46.0 | M39, and step 1 of M38 |
| 0.47.0 | Steps 3 and 4 of M38 |
| 0.48.0 | M40 |
| 0.49.0 | The small open items of finished milestones |
| 0.50.0 | M42 |
| 0.51.0 | M44 |
| 0.52.0 | Part 2 of M45, request batching |
| 0.53.0 | Parts 1 and 3 of M45, GraphiQL and query cost |
| 0.54.0 | M43 |
| 0.55.0 | Parts 4 and 5 of M45, guards on GraphQL fields and subscriptions |
| 0.56.0 | Part 7 of M45, GraphQL types for the front end |
| 0.56.1 | M46, the rest of M38, and fixes that the store of M49 asked for |
| 0.57.0 | M45 part 7: the client sends typed documents of gql.tada and other tools, and clearer messages for queries as objects |
| 0.58.0 | `createGraphqlClient` without the file of the schema, for a project that only sends documents |
| 0.58.1 | A fix: options in the place of a document's variables are refused |
| 0.59.0 | The wishes of the store of M49: pages by an expression, a loader from a function, `checkValue`, `graphqlCost` and `scalars` |
| 0.60.0 | Step 1 of M50, the high findings of the audit of 0.58.1 |
| 0.61.0 | Step 2 of M50, its medium findings |
| 0.61.1 | Step 3 of M50, its low findings and `docs/security.md` |
| 0.62.0 | `request()` of the typed client: a call that is not sent, for torioki |
| 0.63.0 | What the trial of M52 found: `GraphqlExtensions`, a type for an application's own fields of `extensions` |

M21 has no version of its own.

The site section was generated at 0.23.0 on 2026-12-23: every guide, the examples, the
changelog and the llms files are on the site.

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
- **AI support:** three things, chosen because routes already exist as data with schemas
  and guards: docs that coding agents can read (M9), streamed responses (M10), and an MCP
  plugin that exposes chosen routes as tools (M12). No model client, agent framework,
  vector search or retrieval: the provider SDKs do that, and a client is one `useFactory`
  provider.
- **Views:** server-rendered HTML with [BraceML](https://github.com/pavlovt/braceml),
  through Nest's `@Render` (M11). The core knows only a one-method renderer interface, so
  another engine can be plugged in.
- **Authentication:** Hino stores no users, passwords or sessions and issues no tokens. It
  has the guards and one interface that says who the caller is (M24). Sign-in itself is a
  library's: better-auth through a plugin (M25), or tokens checked with `hono/jwt`.
  Decided on 2026-12-23.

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

Streams, views and tools (M10 to M12):

```ts
import { Render, Sse } from 'hino'
import { braceml } from 'hino/braceml'
import { mcp, Tool } from 'hino/mcp'

@Controller('posts')
class PostController {
  private posts = inject(PostService)

  @Get()
  @Render('posts/list') // views/posts/list.braceml; the returned value is the view's data
  list() {
    return { posts: this.posts.all() }
  }

  @Tool({ description: 'Find a post by id' }) // the same route, also an MCP tool
  @Get(':id', byId)
  get({ params }: Input<typeof byId>) {
    return this.posts.find(params.id)
  }

  @Sse()
  @Post(':id/summary', byId)
  async *summary({ params }: Input<typeof byId>) {
    for await (const text of this.posts.summarise(params.id)) yield { text } // one event per value
  }
}

const app = await createApp({
  controllers: [PostController],
  plugins: [braceml({ views: './views' }), mcp({ path: '/mcp' })],
})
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
| Streaming | `@Sse` | Goes with any method decorator; the handler returns an async iterable, not an Observable |
| Views | `@Render` | The engine is a plugin (`hino/braceml`), not `app.setViewEngine`; view names are checked at boot |
| AI tools | (none in Nest) | `@Tool` exposes a route over MCP (`hino/mcp`) |

Not in v1: modules, pipes, interceptors, parameter decorators, ORM, CLI generators,
WebSockets, OpenTelemetry, non-Node adapters.

Three later milestones come close to this list without changing it. Injectable middleware
(M13) does the work of an interceptor but is Hono middleware, not a new kind of class. The
starter (M19) is a template to copy, not a generator. Other runtimes (M18) are after v1.
The database guide (M21) shows Drizzle as one provider and adds no code to `src/`, so
"ORM" stays on the list. Two things on the list are planned since 2026-12-25: OpenTelemetry
(M29) and WebSockets (M33).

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
- **Response kinds:** a route sends JSON unless it says otherwise. `@Sse()` and
  `@Render()` each replace the last step of the chain at registration, so a route without
  them pays nothing. `@Render` needs a `ViewRenderer` (`render(name, data, globals)`),
  which a plugin provides under the `VIEW_RENDERER` token; boot fails when a route names
  a view and no renderer is provided.
- **Route table:** `app.routes()` returns method, path, controller, handler, guards,
  metadata and schemas. OpenAPI, the route audit, MCP tools and the typed client all read
  from it.
- **Plugins:** schedule, events, queues, OpenAPI, MCP and the BraceML renderer attach
  through `createApp({ plugins: [...] })`, so the core never imports them.
- **Reused from Hono, not rebuilt:** routers, `Context`, `HTTPException` (also honoured by
  the error renderer), `hono/request-id`, all existing middleware via `@Use`,
  `@hono/node-server` for serving and for a site's static files, `hono/streaming` under
  `@Sse`, `@hono/swagger-ui` for the docs page.
- **Reused from BraceML, not rebuilt:** `createRenderer` from `@braceml/html/node` already
  has the shape `render(name, data, globals)`, with layouts, components and a compile
  cache. `hino/braceml` wraps it and adds nothing to the language.
- **Schemas:** `@standard-schema/spec` types only, so zod, valibot and arktype all work.
  JSON Schema for OpenAPI and MCP comes from the library's Standard JSON Schema support
  where it exists, else from a converter the user passes. One module does the conversion
  for both.

## Hono middleware for what Hino does not build

Hino builds no CORS, CSRF, security headers, compression, ETag, timeouts or token checks,
and it will not. Hono has middleware for all of them, and `@Use()` attaches any Hono
middleware to a controller or a route. This section says how, and what to watch for. It
was checked against Hono 4.13 on 2026-12-23, and its module names against Hono 5.0.4. Since
M9 it is the guide `docs/middleware.md`, because an agent that knows Nest will look for a
Nest package first. The guide is the current text; where it differs from this section, the
guide is right. One thing here was wrong and is corrected below: `cors()` on a controller.

### Where middleware goes

```ts
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { timeout } from 'hono/timeout'

@Controller('reports')
@Use(etag()) // every route of this controller
class ReportController {
  @Post('import', importReport)
  @Use(bodyLimit({ maxSize: 5 * 1024 * 1024 }), timeout(30_000)) // this route only
  import({ body }: Input<typeof importReport>) {}
}

const app = await createApp({
  controllers: [ReportController],
  // every request
  middleware: [requestId(), secureHeaders(), cors({ origin: 'https://app.example.com' })],
})
```

- **Order:** app middleware, controller middleware, route middleware, then guards, then
  the handler. Several in one `@Use()` run left to right.
- **App middleware** runs for every request the app answers: controllers, the health
  endpoint, plugin routes such as the OpenAPI document, and a 404.
- **CORS goes on the app.** A browser's preflight is an `OPTIONS` request, and no
  controller route matches `OPTIONS`, so `cors()` in `@Use()` on a controller never
  answers it (found while writing `examples/middleware`). For some paths only, wrap it:
  `except((c) => !c.req.path.startsWith('/public/'), cors())`.
- **`@Public()` skips guards, not middleware.** A token check attached with `@Use()` on a
  controller also rejects that controller's public routes.
- **Middleware is not a guard.** `requireGuards` and `app.routes()` do not see it, so a
  route protected only by `jwt()` fails boot under `requireGuards`, and the route audit
  shows it as unprotected.
- **Middleware that needs a service** is a class with `use(c, next)` (M13). A check that
  decides whether a request may pass is still a guard.
- **Errors.** Middleware that throws Hono's `HTTPException` with its own response
  (`basicAuth`, `bearerAuth`, `jwt`, `csrf`, `bodyLimit`, `ipRestriction`) sends that
  response as it is, usually plain text. One that throws without a response (`timeout`)
  is rendered as problem+json. Where the body must be problem+json, pass the
  middleware's own error option, for example `bodyLimit({ maxSize, onError })`.

### Which middleware for which need

| Need | Middleware | Attach to | Notes |
|---|---|---|---|
| CORS | `cors()` from `hono/cors` | app | not a controller: the preflight matches no controller route |
| CSRF | `csrf()` from `hono/csrf` | app | for cookie sessions and HTML forms (M11) |
| Security headers | `secureHeaders()` from `hono/secure-headers` | app | |
| Request id | `requestId()` from `hono/request-id` | app | read it with `c.get('requestId')` |
| Access log | `logger()` from `hono/logger` | app | until M15 adds `accessLog` |
| Body size limit | none: `createApp({ bodyLimit })` and `@BodyLimit()` (M14) | app, controller or route | |
| Time limit | `timeout(ms)` from `hono/timeout` | controller or route | answers 504 |
| Compression | `compress()` from `hono/compress` | app | |
| ETag | `etag()` from `hono/etag` | controller or route | for `GET` routes |
| JWT | `jwt({ secret, alg })` or `jwk()` from `hono/jwt`, `hono/jwk` | controller or route | sets `c.get('jwtPayload')`; `alg` is required |
| Fixed token or password | `bearerAuth()`, `basicAuth()` from `hono/bearer-auth`, `hono/basic-auth` | controller or route | enough for an admin page or the docs page |
| Allow or deny addresses | `ipRestriction()` from `hono/ip-restriction` | app or controller | needs `getConnInfo` from `@hono/node-server/conninfo` |
| `Server-Timing` header | `timing()` from `hono/timing` | app | |
| Static files | `serveStatic()` from `@hono/node-server/serve-static` | `app.hono.use()` | for a site (M11) |
| One of several, or all but some paths | `some()`, `every()`, `except()` from `hono/combine` | anywhere | `except('/health', jwt(...))` at app level |
| The context outside a handler | `contextStorage()` from `hono/context-storage` | app | uses `AsyncLocalStorage`; Hino itself does not |

Two needs have no answer in Hono on Node:

- **Rate limiting.** Hono has no rate limiter. A third-party one such as
  `hono-rate-limiter` attaches the same way; it has not been tried with Hino.
- **Response caching.** `cache()` from `hono/cache` uses the Cache API
  (`globalThis.caches`), which Node does not have, so on Node it does nothing. Send
  `Cache-Control` with `@Header()` and add `etag()`.

### Authentication: middleware and a guard together

Middleware reads the token, a guard decides. This keeps `@Public()`, `@Roles()`,
`requireGuards` and the route audit working.

```ts
const tokens = jwt({ secret: process.env.JWT_SECRET!, alg: 'HS256' })

// Reads the token on every path but the public ones.
const app = await createApp({
  controllers: [LoginController, UserController],
  middleware: [except(['/login', '/health'], tokens)],
  guards: [SignedInGuard], // every route that is not @Public()
  requireGuards: true,
})

@Injectable()
class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    return context.c.get('jwtPayload') !== undefined
  }
}
```

The list of public paths in `except()` repeats what `@Public()` already says. To avoid
that, verify the token inside the guard with `verify()` from `hono/jwt` and use no
middleware. M13's injectable middleware and typed request values remove the need to
choose.

M24 takes this pair out of the application: an authenticator reads the credentials when a
guard asks, so there is no middleware and no list of public paths. M25 is an authenticator
over better-auth.

## Repository layout

Single package, ESM only, Node >= 22.12, `hono` 5 as a peer dependency, subpath exports.

```
package.json  tsconfig.json  biome.json  vitest.config.ts  README.md  CHANGELOG.md  LICENSE
src/
  index.ts            public exports
  polyfill.ts         Symbol.metadata
  metadata.ts
  app.ts              createApp, App (hono, fetch, routes(), get(), close())
  config.ts           createConfig(schema): env validated at boot
  json-schema.ts      Standard Schema -> JSON Schema, for openapi/ and mcp/
  di/                 container.ts  inject.ts  tokens.ts  decorators.ts
  http/               decorators.ts  router.ts  input.ts  response.ts  guards.ts  exceptions.ts
                      sse.ts  render.ts  middleware.ts  request-scope.ts  context-key.ts
  vite/               decorators() plugin for Vite 8 / Vitest 5      -> hino/vite
  node/               listen(), graceful shutdown, health            -> hino/node
  testing/            createTestApp({ overrides })                   -> hino/testing
  schedule/           @Cron/@Interval/@Timeout, ScheduleAdapter       -> hino/schedule
  events/             EventBus, @OnEvent                              -> hino/events
  openapi/            createOpenApiDocument, @Api* decorators         -> hino/openapi
  queue/              createQueue, @Consume, memory + BullMQ          -> hino/queue
  client/             createClient<Controllers>                       -> hino/client
  braceml/            braceml() plugin over @braceml/html             -> hino/braceml
  mcp/                mcp() plugin, @Tool, tools(app)                 -> hino/mcp
  drizzle/            defineDatabase, Repository, databaseErrors (M23) -> hino/drizzle
  auth/               auth(), SignedIn, RolesGuard, callerKey (M24)   -> hino/auth
                      jwt.ts: jwtAuth()                               -> hino/auth/jwt
  better-auth/        betterAuthPlugin(), sessionKey (M25)            -> hino/better-auth
test/                 mirrors src/, plus types/ and toolchains/
examples/             README.md (index by task), basic-api/, and one folder per feature (M20):
                      controllers/  validation/  dependency-injection/  guards/  auth-jwt/
                      middleware/  errors/  config/  lifecycle/  testing/  jobs/  events/
                      queues/  openapi/  client/  streaming/  site/  mcp/
                      and drizzle/ (M21), with its schema, Drizzle Kit config and migrations
                      shipped in the npm package; better-auth/ (M25)
bench/                plain Hono vs Hino vs Nest
docs/                 guides in Markdown, llms.txt and llms-full.txt, shipped in the npm package
.github/workflows/ci.yml
```

Tooling: pnpm 12, TypeScript 7, `tsc` build, Vitest 5, Biome 2. Work happens on `main`.
Version starts at 0.1.0 in `package.json`, with a `CHANGELOG.md` line per version.

## Milestones

Each milestone ends with tests green, docs for what it added, and a commit. From M20 on,
it also ends with an example for what it added, in the shape M20 sets.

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
`@ApiTags/@ApiOperation/@ApiResponse`; docs page via `@hono/swagger-ui`. The Standard
Schema to JSON Schema conversion goes in its own module, because M12 uses it too.
**0.3.0.**

**M7. Queues.** `createQueue<T>(name, schema)`, `@Consume`, in-memory adapter for dev and
tests, BullMQ adapter as an optional peer dependency. **0.4.0.**

**M8. Typed client.** `createClient<[typeof UserController]>()`: types come from the
controller classes via `import type`; paths and methods come from a small manifest
written from `app.routes()`. Least certain part of the design; prototype first, and fall
back to generating the client from the OpenAPI document if the types prove fragile.
**0.5.0.**

M9 to M12 were added on 2026-12-23. Their numbers are not their order: M9 to M11 need
only what is already built, so any of them can be done before M6 to M8, and M9 should be
in the first release; M12 needs the JSON Schema module from M6. They have no version
numbers of their own: each is a minor version once 0.1.0 is released.

**M9. Docs for coding agents. Done, 0.9.0, together with M20.** Agents know Nest and will
write `@Body()`, constructor injection and `@Module`, because Hino uses Nest's names.
Built as listed below, with these points settled in the work:

- `docs/llms.txt` is written by `scripts/llms.mjs` and committed; a test fails when it is
  stale. `docs/llms-full.txt` is written by `pnpm build` (and so by `prepack`) and is not
  committed. `scripts/website.mjs` builds the site's copies with the same functions, and
  writes each example to the site as one markdown page.
- The page is `docs/for-agents.md`. Its boot errors are tested in
  `test/nest-habits.test.ts` and its compile errors in `test/types/nest-habits.types.ts`.
- Two errors are new checks, not only new wording: a constructor that takes parameters,
  and a class with `@Controller()` listed in `providers`. Both stop the boot.
- `files` lists `docs/*.md` and `docs/*.txt`, not all of `docs/`: the banner image is
  630 KB and is of no use in `node_modules`.

- `docs/llms.txt`, also written to the website by `scripts/website.mjs`. It links the
  guides and every example (M20).
- A "Hino for agents" page that lists every difference from Nest, built on
  `docs/coming-from-nest.md`.
- The guides included in the npm package (`files` in `package.json`), so an agent can read
  them in `node_modules`.
- Error messages for the mistakes a Nest habit causes (a class injected without
  `@Injectable()`, `inject()` called outside construction, a controller not passed to
  `createApp`) that say what to write instead.

**M10. Streaming. Done, 0.8.0.** Built as proposed below, with these points settled in the
work:

- The abort signal reaches the handler as `input.signal`. It is on every route's input; on
  a route that does not stream it is the request's own signal.
- The first event is read before the status is sent, so an error before the first
  `yield` is an ordinary HTTP error. A later error ends the stream with an `error` event
  that carries the problem document. Hono's own `streamSSE` error path is not used: it
  sends the error's message to the client.
- The grace period is `createApp({ streamGrace })`, 2000 ms by default. `app.endStreams()`
  is public, for servers other than `listen()`. A stream asked for during shutdown is a
  503.
- `listen()` also closes connections that become idle during shutdown. Without that, the
  kept-alive connection of a stream that had ended held the server for seconds.
- A generator is stopped with `return()`, which cannot interrupt a pending `await`. Its
  `finally` runs when that settles. The stream itself ends at once.
- Added beyond the proposal: the typed client reads a stream as an async iterable,
  OpenAPI documents it as `text/event-stream` with `x-event-schema`, and
  `RouteInfo.kind` is `json` or `sse` (M11 adds a kind for views).
- Not built: a heartbeat, and replay from `Last-Event-ID`.
- `examples/streaming` comes with M20.

The proposal as written before the work: `@Sse()` on a route of any method. The handler returns an async
iterable, usually an async generator; each yielded value is sent as one JSON `data:`
event, and `sse({ event, id, data })` yields a named one. The status is 200, also for
POST. The `response` schema, when given, is applied to each event. A client that
disconnects ends the iteration, so the generator's `finally` runs. On shutdown, open
streams get an abort signal when `close()` starts and are ended after a short grace
period; today an open stream holds `listen()`'s shutdown for the whole `shutdownTimeout`
and is then cut. A handler can still return a `Response` built with `hono/streaming`.

**M11. Views with BraceML.** In the core: `@Render('posts/list')` makes the handler's
return value the view's data and the response `text/html`, plus the `ViewRenderer`
interface and the `VIEW_RENDERER` token. In `hino/braceml`:
`braceml({ views, components, globals })` wraps `createRenderer` from
`@braceml/html/node`, with `@braceml/html` as an optional peer dependency.

- `globals` may be a function of the Hono `Context`, for per-request values such as the
  signed-in user.
- Every view named by `@Render` is compiled at boot, so a missing view or a syntax error
  fails boot, not the first request. This needs a call in BraceML's renderer that
  compiles a view without rendering it; add it there if it is missing.
- Errors render a view (`errorViews: { 404: 'not-found', default: 'error' }`) with the
  problem details as data, when the route has `@Render` or no route matched and the
  request accepts `text/html`. API routes keep problem+json.
- HTML routes are left out of OpenAPI, the typed client and MCP.
- Limits that come from BraceML: output is one string (no streaming), templates are
  trusted code, and the renderer reads files, so it is Node-only until views are
  precompiled.
- Example `examples/site`, and a Hino section in BraceML's server guide.

Done, 0.18.0, except the section in BraceML's guide, which is in another repository. What
was decided while building it:

- **The renderer interface has three methods, two of them optional:**
  `render(view, data, c)`, `check(view)` for the boot, and `errorView(status)`. The core
  knows no template language. `@Render`, the check at boot and the error pages are in the
  core, so another engine gets all three by providing `VIEW_RENDERER`.
- **No change to BraceML was needed.** `compileHtmlFile` of `@braceml/html/node` compiles
  a view without rendering it, and `braceml()` calls it at boot for every view that a
  `@Render` or `errorViews` names. The view is compiled once more on its first request,
  by the renderer's own cache.
- **What the boot check does not find:** a component that is missing, because a component
  may also come with the data, and a mistake in an expression. Both are a logged 500 when
  the page is rendered. `strict` is passed on to BraceML for names that are not defined.
- **Which errors are pages.** "The route has `@Render`" is decided from Hono's matched
  routes for the request (`matchedRoutes` of `hono/route`), not from a mark the handler
  sets. So an error thrown by app middleware or a guard on the way to a page is a page
  too, and the routes that are not pages pay nothing. With no route matched, the
  `Accept` header decides, as planned.
- **An error view that fails** sends the problem document and is logged. A status with
  no view and no `default` is a problem document.
- **A page is a 200**, also after a POST; `@HttpCode` changes it. A handler that returns
  a string, a number or an array is a logged 500. A `Response` is sent as it is, which
  is how a form answers with a redirect.
- **Boot errors:** `@Render` with `@Sse`, `@Render` with a `response` schema, and
  `@Render` in an app without a view renderer.
- **`resolveError()`** is new and public: what `renderError()` decides before it makes a
  response. The error page is made from it.
- **The client manifest** says that a controller has only pages, where it said that the
  controller has no routes.
- **Not built:** CSRF protection and static files are Hono's (`hono/csrf`,
  `serveStatic`); the guide shows the second.

**M12. MCP.** `hino/mcp`: `mcp({ path: '/mcp', name, version })` serves a Model Context
Protocol endpoint (Streamable HTTP) with the routes marked
`@Tool({ name?, description })`.

- Opt-in per route: nothing is exposed by default.
- A tool call is turned into a request and sent through `app.fetch` with the caller's
  `Authorization` header, so middleware, guards, validation and the response filter run
  exactly as over HTTP, and `requireGuards` covers tools.
- Input schema: `params`, `query` and `body` merged into one object; a name used in two of
  them fails boot. `headers` are not tool input. `response` becomes the output schema.
- Annotations come from the method: `GET` is read-only, `DELETE` is destructive.
- A failed call comes back as a tool error that carries the problem details.
- `tools(app)` returns the same list (name, description, JSON Schema, `execute`) for an
  LLM SDK's tool runner in the same process.
- Transport: check `@hono/mcp` and the official `@modelcontextprotocol/sdk` first, as an
  optional peer dependency; write one only if neither fits.
- Example `examples/mcp`.

Done, 0.19.0. What was decided while building it:

- **Transport: the official SDK's**, `WebStandardStreamableHTTPServerTransport` of
  `@modelcontextprotocol/sdk` (optional peer, `>=1.32.0`, the version it was tested with). It takes a `Request` and
  returns a `Response`, so nothing of our own was written. `@hono/mcp` was not used: it
  wraps the same thing and adds peers (`hono-rate-limiter`) that an app does not need.
- **Stateless.** A server and a transport are made for each request, as the SDK asks of
  an endpoint without sessions, and the answer is JSON, not a stream. So several
  instances need no shared state. `GET` and `DELETE` are a 405. Not served then (resources and prompts came in 0.40.0): resources,
  prompts, progress, the notice that the list of tools changed.
- **Default name:** the controller without `Controller`, and the method:
  `TicketController.search` is `ticket_search`. Two tools with one name fail boot.
- **Also boot errors:** a `params`, `query` or `body` schema that is not an object, a
  schema with no JSON Schema, and `@Tool` on `@Sse`, `@Render`, `@All` or a `*` path.
  OpenAPI leaves an unconvertible schema empty; a tool cannot, the model would guess.
- **Hints:** `PUT` and `DELETE` are also idempotent; `annotations` in `@Tool` replaces
  what the method says.
- **Output schema** only when `response` is an object, because MCP's structured result
  is an object. A list goes back as text.
- **Headers:** `forward` (default `['authorization']`) names what goes to the route.
  The endpoint's own list of tools is open unless `middleware` closes it.
- **A handler with several versions is one tool**, for the first version; the call
  carries that version in the header or the media type.
- **The JSON Schema call is repeated, not shared with OpenAPI:** the shared part is six
  lines, and the rest differs (OpenAPI moves `$defs` to `components`, a tool keeps them).
- **Known cost:** app middleware runs for the request to `/mcp` and again for the request
  to the route. The guide says so.

M13 to M19 were added on 2026-12-23, from a review of what the code does today against
what an application needs. Like M9 to M12 they have no version numbers of their own: each
is a minor version. Every design below is a first proposal; where it says "prototype
first", the shape is not settled.

**M13. Core extension points. Done, 0.7.0.** Four small changes to the core, each one
something a real application needs before it needs queues or a client. What was built
differs from the proposals below in these points:

- `mapError` is synchronous, and a mapper that throws is logged and leaves the error a 500.
- The middleware interface is `Middleware`, and `RouteInfo.middleware` holds what was
  given (functions and classes), not compiled handlers.
- Typed request values: typing the handler's `c` as `Context<Env>` was not enough. It types
  the read, but a guard's `context.c.set()` stays unchecked and a value that was never set
  reads as its type. So `createContextKey` was added. The value is stored as the Hono
  variable of that name, so a key also reads what Hono middleware set (`jwtPayload`).
- `onRequestEnd` runs at the outermost place Hino controls: the first app middleware when
  the app has middleware, else the route's first middleware, else the handler. So it runs
  after middleware has finished, and the response waits for it. With middleware it costs
  one promise continuation per request; without, a lookup. Hono has no end-of-request
  hook, so a plain Hono route in an app without middleware is not covered.
- On an `@Sse` route (M10) the request ends when the stream ends.

The proposals as written before the work:

- **Error mapping.** Today `renderError` is fixed: an error that is not an `HttpException`
  is a 500. `createApp({ mapError })` takes a function `(error, c) => HttpException |
  Response | undefined`, called only for errors that are not already an `HttpException` or
  Hono's `HTTPException`. So `UserNotFound` becomes a 404 in one place, not in every
  handler. `undefined` keeps the 500. The result is still rendered as problem+json, and by
  M11's error views on HTML routes.
- **Injectable middleware.** Today `@Use()` takes plain Hono handlers, which cannot use a
  service. `@Use()` and `createApp({ middleware })` also accept a class with
  `use(c, next)`, resolved from the container the way guards are. This covers timing,
  caching, audit and transactions around a handler. A plain handler is registered as it
  is today and costs nothing more.
- **Typed request values.** Today a guard calls `c.set('user', user)` and a handler reads
  `c.get('user')` with no type. `createContextKey<T>(name)` returns a key with
  `set(c, value)`, `get(c)` (throws when not set) and `find(c)`. Prototype first: check
  whether typing the handler's `c` as `Context<Env>` is enough before adding an API.
- **End of request for request-scoped providers.** Today nothing tells a request-scoped
  instance that the request is over. `onRequestEnd(error?)` is called in reverse creation
  order when the response is finished, and when the stream ends on a `@Sse` route (M10).
  A request that created no request-scoped instance pays nothing.

**M14. Contract and routing additions.**

- **Cookies:** a `cookies` schema next to `params`, `query`, `headers` and `body`, read
  with `hono/cookie`, in `Input<S>` and in the OpenAPI document.
- **More than one response:** `responses: { 200: A, 202: B }` as well as the single
  `response`. The handler picks the status with a small helper whose value is checked
  against that status's schema. OpenAPI and the typed client (M8) read the map. Prototype
  first; errors stay thrown exceptions, not entries in the map.
- **415:** a route with a `body` schema answers `415 Unsupported Media Type` when the
  content type is neither JSON nor a form. Today any other type is parsed as JSON. This
  changes behaviour, so it is a minor version before 1.0 and gets a changelog line.
- **Body size:** `createApp({ bodyLimit })` and the same option on a route, through
  `hono/body-limit`, answered as a 413 problem+json.
- **Versioning:** Nest's names: `@Controller({ path, version })`, `@Version('2')` on a
  route, and `createApp({ versioning: { type: 'path' | 'header' | 'media-type' } })`. Path
  versions are resolved at registration and cost nothing per request. Header and media
  type versions need one dispatching closure per path. The version is in `app.routes()`
  and in the OpenAPI document.

Done, 0.10.0. What was decided while building it:

- **Cookies** are a fifth request part. `input.cookies` is there on every route, read on
  first access; the typed client sends the part as a `Cookie` header, which a browser
  ignores.
- **Responses:** the helper is `reply(status, value)`, which returns a `Reply`. The route
  decorator's handler type is `HandlerResult<S>`: with `responses` a handler may return
  only a reply for a declared status, a `Response`, or nothing, so a wrong status, a wrong
  value and a plain value are compile errors. `null` in the map declares a status without
  a body. `response` together with `responses` stops the boot. At run time an undeclared
  status is a logged 500, like a value that breaks its schema. `reply()` also works
  without `responses`, to choose a status at run time. The typed client resolves such a
  route to `{ status, data }`, a union that the status narrows; the manifest marks the
  route with `withStatus`, because the client cannot see schemas at run time.
- **415:** only a content type that is present and is neither a form nor JSON
  (`application/json`, `application/*+json`). No content type is still read as JSON, so a
  quick `curl -d` without a header would be the only case to break, and that one sends a
  form type anyway.
- **Body size:** `bodyLimit` on the app applies to `POST`, `PUT`, `PATCH`, `DELETE` and
  `@All`; `@BodyLimit(bytes)` on a controller or route wins and applies to any method. It
  calls Hono's `bodyLimit` inside the route's last handler, after the route's middleware
  and before guards and validation. A route without a limit has no extra code.
- **Versioning:** a version is a string compared exactly; `@Version` on a route replaces
  the controller's; an array gives one row of the route table for each version. A route
  without a version is not versioned (Nest's `VERSION_NEUTRAL`), and `defaultVersion`
  gives such routes one. With header and media-type versioning there is no dispatcher
  object: each versioned route's handlers pass on (`next()`) when the request names
  another version, and unversioned routes of the same path are registered last, so they
  answer what is left. No route for the version is a 404. A version without
  `versioning` stops the boot. The duplicate-route check includes the version.
- **OpenAPI and versions:** with header and media-type versioning two versions share a
  path and method, which one document cannot hold. `apiVersion` in the options, or
  `?version=` on the served document, gives the document of one version.
- **Not done:** a custom version extractor (Nest's `type: CUSTOM`), and version ranges.
  Nobody asked; a route can list its versions.

**M15. Operations.**

- **Health:** `health: { live, ready }` gives two endpoints. Liveness answers 200 without
  running any check. Readiness runs every `checkHealth()` and answers 503 from the moment
  `close()` starts. `listen()` gets `shutdownDelay`, a wait between that moment and
  closing the server, so a load balancer stops sending requests first. `health: true`
  keeps today's single endpoint.
- **Logging:** `Logger.child(fields)`; a logger bound to the request, carrying the request
  id when `hono/request-id` is in use; and `createApp({ accessLog: true })`, one line per
  request with method, path, status and duration.

Done, 0.11.0. What was decided while building it:

- **Health:** `live` and `ready` are `true` (`/health/live`, `/health/ready`) or a path.
  With either of them the single `/health` endpoint is not added unless `path` is given
  too. The single endpoint behaves as before, also while the app closes. A closing app's
  readiness answers `{ status: 'closing', checks: {} }` without running the checks, because
  what they check may already be gone.
- **"The moment close() starts"** needed a state of its own, because `listen()` must make
  the app not ready before it stops the server, and long before it calls `app.close()`:
  `app.beginShutdown()` sets it, `app.closing` reads it, and `close()` sets it as well.
- **`shutdownDelay`** defaults to 0, so nothing changes for a process that is not behind a
  load balancer. The last-resort exit timer counts it in.
- **`Logger.child`** is a method of the `Logger` class with a default that wraps the parent,
  so a subclass with the four methods gets it for free and a library with real child
  loggers can override it. Because the class grew, the `logger` option now takes
  `LoggerLike` (the four methods) and wraps a plain object; that is the one breaking
  change, at the type level, for a plain object annotated as `Logger`.
- **The request's logger** is `logger.forRequest(c)`: a child with `requestId` when
  `hono/request-id` set one, and the logger itself otherwise. It needs the context: Hino
  keeps no current request in a global (no AsyncLocalStorage), so a service that has no
  `c` gets the logger or the id as an argument. Hino's own error lines use it.
- **Access log:** an app middleware in front of the application's own, added only with the
  option. Level `info` for every status; the path without the query string; `duration` in
  milliseconds with two decimals. No default `skip`: probes are left out with
  `skip: (c) => c.req.path.startsWith('/health')`.

**M16. Dependency injection additions.**

- **Multi-providers:** `{ provide, useValue, multi: true }` and `injectAll(Token)`, for
  lists that several parts of an application add to (health checks, error mappers).
- **Lazy injection:** `inject.lazy(Token)` returns a getter that resolves on first use, to
  break a cycle on purpose. Boot still checks that the provider exists. An ordinary cycle
  stays a boot error.

Done, 0.12.0. What was decided while building it:

- **A token is one provider or a list, never both.** Mixing `multi: true` with a plain
  provider for the same token is an error at registration; so are `inject()` of a list and
  `injectAll()` of a single provider. A list nobody added to is an empty array, because
  "no plug-ins" is a normal state.
- **Each entry is an ordinary provider** under an internal token of its own
  (`Token(Name[0])`), so scopes, async factories, lifecycle hooks and `checkHealth()` need
  no second code path. `app.getAll(Token)` reads the list outside a class.
- **A test cannot replace a list with `overrides`**: an override without `multi` is the
  mixing error, and one with `multi` adds to the list. A test that needs another list
  passes its own `providers`. Nobody has asked for more.
- **`mapError` and health checks stay as they are.** The plan named them as uses of a
  list; health checks already have a simpler way (a `checkHealth()` method), and several
  error mappers are M22's first step, as an array.
- **`inject.lazy(Token)`** returns `() => T`. It checks at once that a provider exists and
  that a singleton does not reach into request scope, resolves on the first call and
  keeps the result. Called during construction it is the same cycle and reports it.
  `inject` became a function with a `lazy` property; the injection context is now an
  object with `resolve`, `resolveAll` and `lazy`.

**M17. More than one instance. Done, 0.15.0.** Built as the two points below, with the
decisions that follow them.

- **Cron lock:** `@Cron(expr, { lock: true })` with a `LockAdapter`
  (`acquire(name, ttl)`), so one instance runs the job. In-memory by default; a Redis
  adapter beside the BullMQ one in `hino/queue/bullmq`, on the same connection.
- **Events between instances:** an `EventBus` transport adapter that publishes an event to
  every instance. Work that must run once belongs in a queue (M7), and the events guide
  says so.

What was decided while building it:

- **The lock is per tick, and it is never given back.** Its name is the job and the
  moment the schedule gave, `Reports.sendDaily@2026-01-01T07:00:00.000Z`, and it lasts a
  minute. So `acquire(name, ttl)` answers `true` or `false` and that is the whole
  adapter: no release, no renewal, no owner token. A lock by job name alone, held for the
  run, would have needed all three, and a minimum time to hold it for clocks that differ.
  The default adapter takes the moment from croner (`nextRun()` before the timer fires),
  so a late timer still asks for the right tick; an adapter that does not pass it gets
  the time of the call, rounded to a second.
- **What the per-tick lock does not do:** stop a run on one instance while the run before
  it is still going on another. `overlap` stays a count in each instance. The guide says
  so.
- **`lock` is on `@Cron` only.** Interval timers of two instances do not fire together,
  so there is no tick to share.
- **No shared lock given:** the lock is in memory, as planned, and the app warns at boot
  when a job asks for a lock, because that lock stops nothing between two processes.
  Passing `memoryLock()` says it is meant.
- **A lock that fails or does not answer in ten seconds:** the tick is not run, and the
  error is logged.
- **Events:** a second method, `broadcast`, and not an option of the event or of the
  plugin. Sending every `emit` to every instance would run each listener once per
  instance, which is wrong for most of them; the caller knows which events are for all.
  Without a transport `broadcast` is `emit`. The bus puts an instance id in the message
  and skips its own, so a transport only moves strings: `publish` and `subscribe`.
- **Where the Redis adapters are:** `redisLock` in `hino/schedule` and `redisTransport`
  in `hino/events`, not in `hino/queue/bullmq` as planned. They take the application's
  ioredis instance and are typed by the two or three methods they call, so they import
  nothing. In `hino/queue/bullmq` an app with a cron lock and no queue would have had to
  install BullMQ. BullMQ 6 also no longer hands out a client with `SET NX` or pub/sub.
  The transport opens one more connection to subscribe (`duplicate()`) and closes that
  one; the application closes its own.
- **Tests:** in memory for both, with fake clients for the Redis adapters, and
  `test/redis` against a real Redis when `REDIS_URL` is set, which the `redis` job of CI
  now runs with `test/queue`.
- **Docs:** a guide of its own, `docs/instances.md`, with the table of what each instance
  has for itself; short parts in the jobs and events guides that link to it;
  `examples/instances`.

**M18. Other runtimes. After v1.** `createApp` and `app.fetch` are expected to work on Bun,
Deno and Cloudflare Workers, but nothing tests it.

- A smoke test under each runtime in CI: build the app, call a route, a validated route
  and a guarded route.
- The smoke test on Workers is the start of M40, which has the rest of Cloudflare, Cron Triggers included.
- A page that lists what is Node-only: `hino/node`, `hino/braceml`, `hino/queue/bullmq`.
- AWS Lambda and Azure Functions, added on 2026-12-26 from the check behind M39: a smoke test of
  `app.fetch` behind an adapter of each, and on the page what does not fit there: schedules,
  consumers, WebSockets, and stores in memory.

Done on 2026-12-26, before v1 as the owner decided, and without a version of its own: `src/` did not have to
change. `pnpm check:runtimes` runs the packed library on Bun, Deno, Node and Lambda's emulator, and
`docs/runtimes.md` has a table of every entry. Azure Functions was tried only by calling the handler on Node; no real account of
AWS or Azure was used. Hono 5 has no `hono/aws-lambda`, so the guide uses `@hono/aws-lambda`.

**M19. Starter.** `create-hino`, so `pnpm create hino` copies a working project: a
`tsconfig.json` set up for standard decorators, Vitest with `hino/vite`, one controller,
one service and one test. It is a second package in the workspace. A template only: no
generators.

Done, 0.16.0. What was decided while building it:

- **Where:** `packages/create-hino`, with `packages/*` in `pnpm-workspace.yaml`. It is
  one file of plain JavaScript with no dependencies and no build, and a `template` folder.
- **What it does:** `create-hino <folder>` copies the template to a new or empty folder,
  names the project after the folder and writes the version of Hino into its
  `package.json`. It prints the next commands for the package manager that ran it. It
  asks nothing and takes no options.
- **Versions:** `create-hino` has the version of `hino`, and the project asks for
  `^` that version. The template's other dependencies are the ranges this repository is
  tested with. A test fails when either falls behind.
- **The template:** `src/app.ts` (the options, as in the examples), `main.ts`, one
  controller with a schema, one service, and a test file with three tests, one of which
  replaces the service. Two TypeScript files, one for the type check and one for
  `build`. `AGENTS.md` with the block from the getting-started guide, which a test
  compares, and a `CLAUDE.md` that points to it.
- **`pnpm-workspace.yaml` in the template:** pnpm 12 fails an install for a package whose
  install script it was not told about, and esbuild has one. The file says the script is
  not needed. Found by the check below; without it the first `pnpm install` fails.
- **Checks:** the template's own tests run in `pnpm test`, against the source, and it is
  in the type check, so it cannot fall behind the API. `pnpm check:starter` is the check
  of the plan: it packs `hino`, makes a project, installs it with the tarball, runs its
  type check, tests and build, starts the built app and calls it. CI runs it.
- **Not done:** nothing is published, so `pnpm create hino` does not work until both
  packages are on npm.

M20 was added on 2026-12-23. Like M9 it needs only what is built and belongs in the first
release.

**M20. Examples for coding agents. Done, 0.9.0, together with M9.** Built as listed below,
with these points settled in the work:

- Seventeen folders: the fifteen named below, `streaming`, and `basic-api`, which now has
  the same three files and exports as the others.
- Each `app.ts` exports `options` (checked with `satisfies AppOptions`) and `buildApp()`.
  The test passes `options` to `createTestApp`, so it can add `overrides`.
- The guides' code blocks are compiled by `scripts/check-guides.mjs` (`pnpm check:guides`,
  also run by `pnpm test` through `test/docs.test.ts`). A block is a fragment, so the
  script imports for it the names that Hino, Hono (`Context`, `Next`, `Hono`) and zod
  (`z`) export, takes every other unknown name as the application's own, and wraps a
  block of class members in a class. Everything else the compiler says is an error. A
  block that shows Nest code or a mistake is fenced as `ts no-check`; a block that shows
  a compile error of Hino's keeps it under `@ts-expect-error`, so the claim is checked.
  TypeScript 7 has no compiler API in JavaScript, so the script runs `tsc` and reads its
  output; 90 blocks take about a second.
- The first run found blocks that mixed statements with class members, declared one class
  twice or used a field they did not declare; they were rewritten. It also found
  `@Sse('path')` in a block written the same day: `@Sse()` takes no path.
- `test/docs.test.ts` also checks that every example and guide is in its index and in
  `llms.txt`, and that every relative link and anchor in the guides leads somewhere.
- The check by hand before a release (an agent with three tasks, see "Verification") has
  not been done.

An agent writes what it has seen. It has seen a great
deal of Nest and no Hino, so for each task it needs working Hino code to copy, in the
place where it looks: the installed package. Today there is one example,
`examples/basic-api`, and it is not in the package.

- **One example per feature**, each a folder in `examples/` that is short enough to read
  whole (about 100 lines): `controllers`, `validation`, `dependency-injection`, `guards`,
  `auth-jwt` (the `hono/jwt` middleware and a guard together), `middleware`, `errors`,
  `config`, `lifecycle`, `testing`, `jobs`, `events`, `queues`, `openapi` and `client`.
  `basic-api` stays as the one that uses them together.
- **One shape for all of them.** `app.ts` exports a function that builds the app,
  `main.ts` calls `listen()`, and `app.test.ts` calls the routes through `createTestApp`,
  so every example also shows how to test what it does. Imports are written as a user
  writes them (`hino`, `hino/node`), never from `src/`. No file is shared between
  examples, so a folder can be copied alone.
- **A header comment** in each `app.ts`: what the example shows, which guide explains it,
  and what a Nest habit would have written in its place.
- **Wrong and right pairs** on the "Hino for agents" page (M9). For each Nest habit
  (`@Body()` and `@Param()`, constructor injection, `@Module`, exception filters, DTO
  classes for OpenAPI, `experimentalDecorators` in `tsconfig.json`): the code an agent
  writes, the error it gets, and the code to write. The wrong half is checked too, by a
  type test where it fails to compile and by a boot test where it fails at boot, so a
  pair stays true.
- **Kept true by CI.** A wrong example is worse than none, because an agent copies it.
  `tsc` already includes `examples/`; `pnpm test` also runs `examples/**/*.test.ts`
  (Vitest needs the `hino` path alias that `tsc` and `tsx` already have). The TypeScript
  blocks in the guides are compiled as well: a script extracts them, and a block that
  shows Nest code or a mistake is marked and skipped. Prototype the extraction first.
- **Where an agent finds them.** `examples/` goes in the npm package (`files`), beside the
  guides. `examples/README.md` is an index by task ("validate a request body" points to
  `validation/`). `llms.txt` links every example. `docs/llms-full.txt` holds every guide
  and every example in one file; it is generated at build, not edited, and is also
  written to the website.
- **In the project that uses Hino.** A short block for the project's `AGENTS.md` or
  `CLAUDE.md`: this is Hino, not Nest, and the guides and examples are in
  `node_modules/hino`. The getting-started guide has it, and `create-hino` (M19) writes
  it into a new project.
- **Milestones built before this one** (M13 and M10, by the order below) get their
  examples here: `streaming`, and error mapping and middleware classes in `errors` and
  `middleware`.
- **Later milestones add their own:** `site` (M11), `mcp` (M12), and one for each of M14
  to M17, added to an existing folder when the feature belongs to it (cookies in
  `validation`, multi-providers in `dependency-injection`).

M21 was added on 2026-12-23. It needs M20's shape for examples and one part of M13, so it
comes right after M20. It adds no feature, so it has no version of its own.

**M21. Database: Drizzle and Drizzle Kit. Done.** Built as proposed below, on
`drizzle-orm` and `drizzle-kit` 1.0.0-rc.6, with these points settled in the work:

- A migration in 1.0 is a folder, `migrations/<timestamp>_<name>/`, with `migration.sql`
  and `snapshot.json`. Biome leaves `examples/drizzle/migrations` alone.
- `scripts/check-migrations.mjs` (`pnpm check:migrations`, a CI step) runs
  `drizzle-kit check`, then `drizzle-kit generate`, and fails if that wrote a migration.
  Neither needs a database.
- The test double is a class of its own on PGlite, put in place with
  `overrides: [{ provide: Database, useClass: TestDatabase }]`. It applies the migrations
  in `onApplicationBootstrap`. The real `Database` is not constructed in those tests; one
  test checks that it stops the boot without `DATABASE_URL`.
- A method takes part in a caller's transaction through an argument typed
  `Db | Parameters<Parameters<Db['transaction']>[0]>[0]`. The example does this.
- The transaction per request is described in the guide with its cost and without code:
  it was not built and tested, so the guide does not show one.
- `mapError` reads the PostgreSQL code from the error's `cause` chain, because Drizzle 1.0
  wraps the driver's error. `23505` is a 409 and `23503` a 404.
- `pg` and `@types/pg` are development dependencies too, for the example's real provider.
- pnpm reports `drizzle-kit` as "awaiting approval" for the agent skills it ships. They
  were not approved; nothing here needs them.

A guide (`docs/database.md`) and an example (`examples/drizzle`). No code in `src/` and no `hino/drizzle`: a database is one provider,
and Drizzle needs nothing from Hino. What is missing is the answer to "where does the
database go". An agent that knows Nest looks for `TypeOrmModule.forRoot()` and
`@InjectRepository()`, finds nothing, and invents a module.

Checked on 2026-12-23: on npm, `drizzle-orm` 0.45.4 and `drizzle-kit` 0.31.11 are `latest`
and 1.0.0-rc.6 is `rc`; Drizzle's own documentation already describes 1.0. The guide and
the example are written for 1.0, and the example pins the `rc` versions until 1.0 is
`latest`. The guide ends with a short section for 0.x, where three things differ: the
migrations folder (`meta/_journal.json` and numbered `.sql` files; `drizzle-kit up`
converts it), the Zod schemas (the `drizzle-zod` package, not `drizzle-orm/zod`), and
relations. Drizzle 1.0 needs Node 22.12 or later within Node 22, the same minimum that
the move to Hono 5 gives Hino.

The parts, as a sketch that has not been compiled:

```ts
// schema.ts: tables only. Drizzle Kit loads this file by itself, outside the application.
export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})

// drizzle.config.ts: read by Drizzle Kit only.
export default defineConfig({
  dialect: 'postgresql',
  schema: './schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL! },
})

// database.ts: the one provider. A class, so that it has the health and shutdown hooks.
@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db = drizzle(inject(Env).DATABASE_URL)

  async checkHealth() {
    await this.db.execute(sql`select 1`)
  }

  onApplicationShutdown() {
    return this.db.$client.end()
  }
}

// app.ts: the table gives the route its schemas.
const User = createSelectSchema(users).omit({ passwordHash: true })
const createUser = { body: createInsertSchema(users).pick({ email: true, name: true }), response: User }

@Injectable()
class UserService {
  private db = inject(Database).db
}
```

- **The example, `examples/drizzle`.** PostgreSQL, with users and their notes, so there is
  one relation and one transaction. It keeps M20's three files (`app.ts`, `main.ts`,
  `app.test.ts`) and adds `schema.ts`, `database.ts`, `drizzle.config.ts` and
  `migrations/`, which `drizzle-kit generate` writes and which is committed. It is longer
  than M20's 100 lines, and it is the one example with generated files.
- **The database is one provider.** The `Database` class above: created at boot from the
  validated `Env`, so a missing `DATABASE_URL` stops the boot; `checkHealth()` runs
  `select 1`; `onApplicationShutdown()` closes the client, after the services that use it
  have stopped. A service takes `inject(Database).db`. A class and not a token with
  `useFactory`, because hooks are methods of a provider and a Drizzle object has none.
- **One table, four uses.** The table in `schema.ts` gives the migration (Drizzle Kit),
  the query types (`typeof users.$inferSelect`), and through `createSelectSchema`,
  `createInsertSchema` and `createUpdateSchema` from `drizzle-orm/zod` the route's `body`
  and `response` schemas. They are Zod schemas, so validation, the response filter and
  the OpenAPI document work with no adapter. `omit({ passwordHash: true })` on the
  response schema is what keeps the hash on the server.
- **`schema.ts` imports nothing from the application.** Drizzle Kit loads it with its own
  loader, without the application's `tsconfig.json`. A schema file that imports `hino`, a
  service or a path alias can fail there. The guide gives this as a rule, with the reason.
- **Drizzle Kit, by task.** The guide's main table, and scripts in the example's own
  `README.md` (`db:generate`, `db:migrate`, `db:check`, `db:studio`):

  | Task | Command |
  |---|---|
  | The schema changed: write a migration | `drizzle-kit generate --name=add_notes`, then commit `migrations/` |
  | Apply the migrations | `drizzle-kit migrate` |
  | Two branches each added a migration: is the history still consistent? | `drizzle-kit check`, in CI |
  | Try a schema on a local database, with no file | `drizzle-kit push` |
  | A data change, or SQL that Drizzle Kit cannot write | `drizzle-kit generate --custom --name=seed_users` |
  | Start from a database that already exists | `drizzle-kit pull` |
  | Look at the data | `drizzle-kit studio` (127.0.0.1:4983) |
  | Print the schema as SQL | `drizzle-kit export` |
  | Come from Drizzle 0.x | `drizzle-kit up`, once |

- **Migrations at deploy.** One step that runs before the new version starts:
  `drizzle-kit migrate`, or where development dependencies are not installed, a
  ten-line `migrate.ts` that calls `migrate()` from the ORM. Not in
  `onApplicationBootstrap`: several instances that start together would each try to
  migrate. The guide says so, and says that a migration must also work with the version
  that is still running.
- **Tests without a server.** `app.test.ts` replaces `Database` through `overrides` with
  one on PGlite in memory, and applies the committed migrations with `migrate()`. So a
  test runs the SQL that production will run, each test file gets an empty database, and
  CI needs no PostgreSQL. This is Hino's own testing pattern, and the reason the provider
  is a class that can be replaced.
- **Transactions.** `db.transaction(async (tx) => ...)` inside a service method. A method
  that must take part accepts the `tx`. No transaction per request in this milestone. It
  is possible after M13 with a middleware class and a request-scoped provider, but it
  holds one connection for the whole request. The guide shows it only once M13 is built,
  with that cost.
- **Errors.** A unique violation (PostgreSQL code `23505`) becomes a
  `ConflictException` in `mapError` (M13), in one place and not in a `try` in every
  service. If M21 is built before M13, the example catches it in the service and is
  changed when M13 lands.
- **The guide, `docs/database.md`.** Sections in this order: install; the schema file; the
  `Database` provider; schemas from tables; Drizzle Kit by task; migrations at deploy;
  transactions; errors; testing; other databases (MySQL and SQLite: the same parts with
  another import; `drizzle-orm/node-sqlite` needs no driver package); Drizzle 0.x. It is
  listed under Guides in `docs/README.md`, which is all the website script and
  `llms.txt` (M9) read.
- **For an agent that knows Nest.** Rows in `docs/coming-from-nest.md` and a wrong and
  right pair on the "Hino for agents" page (M9, M20):

  | In Nest | In Hino |
  |---|---|
  | `TypeOrmModule.forRoot()`, `forFeature()` | one `Database` provider; nothing to register per table |
  | `@InjectRepository(User)` | `inject(Database).db` and the table from `schema.ts` |
  | entity classes with decorators | tables in `schema.ts`, with no decorators |
  | a DTO class next to the entity | `createInsertSchema(users)` |
  | `synchronize: true` | `drizzle-kit push`, on a local database only |
  | TypeORM's migration commands | `drizzle-kit generate` and `drizzle-kit migrate` |

- **In the repository.** `drizzle-orm`, `drizzle-kit` and `@electric-sql/pglite` become
  development dependencies, not peer dependencies. CI runs the example's tests with the
  others (M20), then `drizzle-kit check`, then `drizzle-kit generate`, and fails when
  that writes a file. None of the three needs a database. `examples/README.md` (M20) gets
  the tasks "store data in a database" and "change the database schema".
- **Settle with a prototype first:**
  - **The driver.** Drizzle 1.0's documentation recommends its own driver,
    `drizzle-orm/postgres`, which needs no driver package and has a PGlite variant,
    `drizzle-orm/postgres/pglite`. Use it if one type covers both, so that the test
    database fits `Database` without a cast. If not, use `drizzle-orm/node-postgres` with
    `drizzle-orm/pglite` and type `db` as their common base.
  - **`migrate()` in code.** The pages read show it for node-postgres only
    (`drizzle-orm/node-postgres/migrator`), with no options. Find the import for the
    chosen driver and for PGlite, the option that names the folder, and whether two
    processes that migrate at once are safe.
  - **Paths in `drizzle.config.ts`.** Whether `schema` and `out` are resolved from the
    config file or from the working directory. The example is not at the repository root,
    so its scripts pass `--config`.
  - **Dates.** A `timestamp` column becomes `z.date()`, which has no JSON Schema, so the
    OpenAPI document may fail to build. Find the override that validates a `Date` and
    documents a string, and put it in the guide. The sketch above has no date column for
    this reason; the example gets one.
  - **The error shape.** Whether Drizzle 1.0 wraps the driver's error, so that the code
    is on `error.cause`.
  - **A schema in several files.** Hino's `tsconfig.json` is `NodeNext`, so relative
    imports end in `.js`. Check that Drizzle Kit's loader follows them. Until then the
    example keeps one schema file.

M22 and M23 were added on 2026-12-23, from the question of how an application or a package
extends Hino, with a repository layer for Drizzle as the test case. Each is a minor
version. Both are proposals; where one says "prototype first", the shape is not settled.

**M22. Plugin additions and a guide for writing one.** The plugin interface (`name`,
`providers`, `setup`, `start`, `stop`) stays. Most extensions need no plugin: a provider is
enough for a thing that services inject, and `createMetaKey` with the metadata functions is
enough for a decorator. A plugin is for what must see the whole application or start and
stop with it. Four things are missing in the code (steps 1 to 4), and two in what is
written down (steps 5 and 6). They are built in this order:

1. **Several error mappers.** `mapError` takes one function today, so a second source of
   errors means composing by hand. `mapError` also accepts an array, and `Plugin` gets
   `mapError`. The application's mappers are asked first, then each plugin's in plugin
   order, and the first that returns something wins. With one mapper the code path is
   today's. This covers the error mappers that M16 names as a use for multi-providers.
2. **Controllers of a plugin.** `Plugin.controllers` is added to the application's list
   before the route table is built. So a plugin's routes get the prefix, the app's guards,
   versioning, `requireGuards` and the duplicate-route check, and they are in
   `app.routes()`, the OpenAPI document and the typed client. A plugin that wants a route
   outside all of that keeps adding it to `app.hono` in `setup`, as `openapi()` does.
3. **Two plugins that provide one token stop the boot**, with an error that names both.
   Today the second replaces the first without a word, so `events()` listed twice gives
   two buses. The check is on tokens and not on names, because `openapi()` twice, for two
   documents, is legitimate. The application's own `providers` still replace a plugin's.
4. **`app.versioning`, public.** `hino/openapi` and `hino/client/manifest` read
   `app._versioning`, which is marked internal, so a plugin outside this package cannot
   do what they do. Rule for the future: a first-party plugin uses the public API only.
5. **Events of a plugin.** Nothing to build in the core: an event is a value, not a
   registration. A plugin exports `createEvent<T>('queue.job.failed')` constants, named
   with its own prefix, and the application listens with `@OnEvent`. The plugin emits
   only when the app has `events()`: `inject(EventBus, { optional: true })` in a
   provider, or `app.container.has(EventBus)` in `setup`. All providers are registered
   before any `setup` runs, so the order of the two plugins does not matter. A test pins
   both ways. First use, as the proof: `hino/queue` exports `JobFailed` and emits it when
   a job has used its last attempt, which today is only logged. Events tell; they do not
   ask: a listener cannot change or stop what the plugin does. For that, a plugin takes
   an option or lets a method be overridden.
6. **The guide, `docs/plugins.md`, and `examples/plugin`.** The three levels above with
   the rule for choosing; a small plugin that has a decorator of its own, collects the
   decorated methods in `setup`, has an event and stops cleanly; how to test one with
   `createTestApp`; how to package one (`hino` as a peer dependency, public API only). A
   line in the events guide: a listener in an app without `events()` is never called,
   and nothing says so, because the core does not know the plugin.

Not planned:

- **`Plugin.guards`.** Which guards protect every route is read in one place, the
  application's `guards`. A plugin exports a guard class, and the application lists it.
  `Plugin.middleware` was on this line too, for the reason that order matters and only
  the application knows it. It is planned after all: see the addition below.
- **`app.decorate()`, a hook bus, plugin dependencies, modules.** The token is the typed
  way to reach what a plugin provides, Hono middleware is the request hook, and the
  event bus is the notification hook.

Done, 0.13.0, as six steps above. What was decided while building it:

- **Error mappers:** `mapError` and `Plugin.mapError` each take one function or an array.
  With one mapper in all, it is passed on as it is; with more, one function asks each in
  turn. A mapper that throws ends the chain: it is logged and the error is a 500, as
  before.
- **Controllers:** a controller that both the application and a plugin list is
  registered once.
- **The token check** is made while the plugins' providers are registered. A provider
  with `multi: true` (M16) is exempt, because a list is shared on purpose. A plugin that
  provides one token twice in its own list is not checked.
- **`app.versioning`** is a read-only field set by `createApp`; `_versioning` is gone.
- **`JobFailed`** carries queue, id, payload, attempt, attempts and error. It is emitted
  for the last failure only, which includes an invalid payload and an
  `UnrecoverableJobError`, and it is awaited, so the queue's `stop` waits for the
  listeners whichever of the two plugins is listed first. `hino/queue` imports
  `hino/events` for the bus class and `createEvent`; the core still imports no plugin.
- **The example** is a plugin with a decorator (`@Audited`), a provider, a controller, an
  event, an error mapper and a `stop` that undoes what `setup` did. It is tested with and
  without `events()`.

**Addition to M22, decided on 2026-12-23 after 0.13.0: `Plugin.middleware`. Done, 0.14.0.**
A plugin may need a middleware of its own to work at all, and then listing the plugin
should be enough to get it. A minor version.

- **The field.** `Plugin.middleware?: MiddlewareLike[]`, the type of the application's
  own `middleware`: Hono middleware, or classes with `use(c, next)`.
- **Where it runs.** After the application's own middleware, each plugin's in plugin
  order, and before a route's `@Use()` middleware and its guards. So the chain for every
  request is: the access log (M15), the application's, the plugins', the route's. A
  plugin's middleware can read what the application's set, such as the request id.
- **The application can move it.** A middleware that the application lists in its own
  `middleware` runs where the application put it and is not added a second time, by the
  same rule as a controller that both list. This is for the plugin whose middleware must
  run early. The comparison is by identity, so the plugin must export the class or
  function it uses, and a plugin made by a function keeps one instance of it.
- **In `createApp`.** The plugins' entries are appended to the application's before the
  list is compiled, so the first middleware still ends the request scope (M13) and an
  application with no middleware of its own pays for it only when a plugin brings one.
- **Tests.** The order with one and with two plugins; a class that injects a service;
  an entry the application also lists runs once, at the application's position; a
  request to a plain Hono route added in `setup` passes through it too.
- **Docs.** `docs/plugins.md`: a `middleware` row in the table of fields, and the part
  "No middleware or guards of its own" becomes guards only, with the rule for order.
  `docs/middleware.md` gets the chain above. `examples/plugin` gets a middleware.

Built as written. Two points from the work: an entry that two plugins bring is also added
once, at the first plugin's position; and the test for the request scope shows that a
plugin's middleware is the outermost one, and so ends the scope, in an app that has none
of its own.

**M23. A repository layer for Drizzle, `hino/drizzle`.** M21 stays true: the database is
one provider and nothing is registered for a table. This adds a base class for the
services that read and write one table, so `findMany`, `insert` and the rest are not
written again in each. It is not a plugin: it is a provider, a base class and a few
functions. `drizzle-orm` 1.x is an optional peer dependency. PostgreSQL and SQLite; not
MySQL, which has no `returning`. The subpath is marked experimental in the guide until
Drizzle 1.0 is final.

Done, 0.17.0. What was decided while building it, where it differs from the steps below:

- **PostgreSQL only.** The one `Db` type of step 1 is PostgreSQL's
  (`PgAsyncDatabase`), and SQLite's database type is another one, with a synchronous
  variant. A second set of types and tests for SQLite is its own piece of work, to do
  when someone asks. `databaseErrors()` knows PostgreSQL's codes only.
- **`testDatabase()` is asynchronous** and returns the provider:
  `overrides: [await testDatabase(Database, { migrations })]`. It imports PGlite and
  applies the migrations before the app is built, so the class it returns has nothing to
  do at bootstrap. The class extends the application's own `Database` with another
  connection; `connect` is never called.
- **`databaseErrors(constraints)` takes a flat map**, constraint name to a string (the
  detail of the 409) or a function that returns the error. It also turns an
  `InvalidCursorError` of `paginate()` into a 400.
- **`count(where)` takes the filter of `findMany`.** With a filter it counts over the
  relational query as a subquery (`select count(*) from (...)`), so a filter on a
  relation works; without one it is `db.$count(table)`.
- **`paginate()` needs a primary key of one column.** A composite key has the methods by
  id and no `paginate()`: it throws and says so.
- **The guide is its own page, `docs/repositories.md`**, linked from a short part in
  `docs/database.md`. One page for both would have been over 600 lines.
- **`examples/repository` has its own copy of the schema and its own migrations**, not
  an import from `examples/drizzle`: an example is read alone, and its unique constraint
  has a name for the error mapper. `pnpm check:migrations` checks both.
- **A fix in the core came out of it.** The router waited only for `instanceof Promise`,
  so a handler that returned Drizzle's query without `await` answered `200` with the JSON
  of the builder. It now waits for any thenable (`pendingOf()` in `src/http/router.ts`).
  A handler that returns a value pays one `typeof` more.
- **The guides' code blocks are checked against real tables.** `scripts/check-guides.mjs`
  gives a block that uses `Repository` the one from `test/drizzle/fixture.ts`.
- **The lookup of step 4 was measured once, by hand, not in `bench/`**, which measures
  HTTP requests and has no database. On Node 26, twenty million calls of the `db` getter:
  about 3 ns outside a transaction and 8 ns inside one, against 0.3 ns for a plain
  field. A query to PostgreSQL takes tens of thousands of times that.
- Still to do, with M18: its page does not exist yet, so the line that lists
  `hino/drizzle` as needing `node:async_hooks` is to be written there.

```ts
// database.ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'hino'
import { defineDatabase } from 'hino/drizzle'
import { relations } from './schema.js'

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(Env).DATABASE_URL, { relations }),
)

// user.service.ts
@Injectable()
export class UserService extends Repository('users') {
  private notes = inject(NoteService)

  byEmail(email: string) {
    return this.findFirst({ where: { email } })
  }

  register(input: NewUser) {
    return this.transaction(async () => {
      const user = await this.insert(input)
      await this.notes.insert({ userId: user.id, text: `Welcome, ${user.name}` })
      return user // both rows, or neither: NoteService took part without a `tx` argument
    })
  }
}
```

Built in this order. Step 1 decides whether the rest keeps this shape.

1. **Prototype the types. No public API before this passes.** `Repository('users')`
   takes the key from `defineRelations`, not the table: `db.query.users` gives the reads
   and `relations.users.table` the table for the writes (both checked in the rc.6
   types). To settle:
   - `findMany` and `findFirst` keep Drizzle's inference, so a result follows `with` and
     `columns`. Declare them with Drizzle's own function type
     (`Db['query'][K]['findMany']`), not with a signature written again. If that does
     not hold, the base class has `this.query` (the same object, aware of the
     transaction) and no methods of its own for reads.
   - One `Db` type that fits `drizzle-orm/node-postgres`, `drizzle-orm/pglite` and a
     transaction of either, so a test database needs no cast (M21 left this open).
   - The primary key, found from the table when the class is defined. A composite key
     takes an object; a table without a key gets no `byId` methods.
   - A type test in `test/types/` for each point.
   - Found in a first probe against rc.6, by the session that built M22 (no code of it
     is in the repository): `PgAsyncDatabase<PgQueryResultHKT, R>` from
     `drizzle-orm/pg-core/async` accepts `drizzle()` of `node-postgres`, of `pglite` and
     the `tx` of either, with no cast. `Db<R>['query'][K]['findMany']` keeps the
     inference: a result follows `with` and `columns`. `R[K]['table']` is the table. The
     primary key is not in the types: every column's `_['isPrimaryKey']` is `false`, also
     after `.primaryKey()`. So the key's type has to come from a name the class is given
     (`id` by default), checked when the class is defined against
     `getTableConfig(table)`, which has the real key at run time.
   - Found the same day by a second session, which compiled that session's parked draft
     and ran it on PGlite, with three more tables: a key called `slug`, a key of two
     columns, and no key. It confirms the three answers above. Five things to fix before
     the draft goes in:
     - `R[K]['table'] & PgTable` as the table type loses the columns: the row becomes
       `{ [x: string]: unknown }` and the insert type `{}`, so `insert`, `update` and
       every id are unchecked. `Extract<R[K]['table'], PgTable>` keeps them.
     - The `key` option takes any string. Constrain it to the table's columns, with
       `Extract<'id', Column>` as the default: then `{ key: 'nope' }` does not compile,
       and a table without an `id` column gets `never` for its id.
     - A key of two columns fails when the class is defined: the real key is read as
       database names (`user_id`) and compared with property names (`userId`). Match the
       columns by `column.name`.
     - Drizzle throws on `where: undefined`. So `exists()` with no filter and
       `paginate()` with no `where` fail: leave the property out.
     - The draft has two compile errors: `delete().returning()` is `unknown` on the
       common `Db` type, and the test class is not a valid mixin.
     - Left as it is: a table with no key but a column called `id` compiles, and
       `findById` throws when called. Transactions held: two at once stay apart, an
       inner one is a savepoint, and `afterCommit` runs only after the commit.
2. **`defineDatabase(relations, connect)`** returns `Database` and `Repository`, with the
   types bound once, so no service writes a generic. `Database` is M21's class, made for
   the application: `db`, `checkHealth()` (`select 1`), `onApplicationShutdown()` (the
   client's `end()` or `close()`, or a `close` option), `transaction()`. `connect` runs
   in an injection context at boot, so it reads the checked configuration. A key that is
   not in `relations` fails when the class is defined, with the known keys in the error.
3. **Reads and writes.** `findMany`, `findFirst` (Drizzle's own `where`, `with`,
   `orderBy`, `columns`, passed through), `findById(id)`, `findOrThrow(config)` and
   `getById(id)` (a `NotFoundException` that names the table, so a missing row is a 404
   with no code in the handler), `count`, `exists`, `insert`, `insertMany`, `update(id,
   patch)`, `upsert`, `delete(id)`. Writes return the row. `this.db` and `this.table`
   stay, for every query the base class has no method for. The names are Drizzle's
   verbs, so a service keeps `create`, `register` and `remove` for its own methods. A
   service that should not show the base methods holds a repository in a field.
4. **Transactions without a `tx` argument.** `transaction(fn)` puts the transaction in
   an `AsyncLocalStorage`, and `this.db` returns it while `fn` runs, in every repository.
   A `transaction()` inside one is a savepoint. `afterCommit(fn)` runs `fn` once the
   outermost transaction has committed, never after a rollback, and at once when there
   is no transaction; step 6 needs it. M15 decided that the core keeps no current
   request in a global. This is not that: the store is in `hino/drizzle`, exists only
   inside `transaction()`, and a query outside one pays a single `getStore()`. Measure
   it in `bench/`. M21's way, a method that takes the `tx`, keeps working. The guide
   names the trap: work that is started inside and not awaited runs after the commit.
5. **`databaseErrors()`**, an error mapper for `mapError` (M22 lets it stand beside the
   application's own). Unique violation and foreign-key violation become a 409, with a
   detail that names no constraint and no SQL. An option gives a constraint its own
   error: `{ users_email_unique: () => new ConflictException('That email is taken') }`.
   PostgreSQL's codes and SQLite's.
6. **Events after the commit.** No automatic event per write: a listener would see rows
   that are not committed, or act on a write that is rolled back, and a query through
   `this.db` would emit nothing. A service emits what it means:
   `this.afterCommit(() => this.bus.emit(UserRegistered, user))`. Only the guide and a
   test are added here; it rests on step 4 and on M22.
7. **Pagination as a contract.** `pageQuery({ max, default })` is the route's `query`
   schema (`limit`, `cursor`), `pageOf(User)` the `response` schema (`items`,
   `nextCursor`), and `paginate({ where, orderBy, limit, cursor })` the method. So
   validation, the OpenAPI document and the typed client follow with no more code. By
   key, not by offset: the cursor is the last row's order value and primary key, opaque
   to the client. `total` only when asked for, because it is a second query. The two
   schema functions need Zod, as `drizzle-orm/zod` does, so they are exported from
   `hino/drizzle/zod` and `hino/drizzle` itself imports no schema library.
8. **`testDatabase(Database, { migrations })`** returns the override that M21's guide
   writes by hand: PGlite in memory, the committed migrations applied at bootstrap,
   closed at shutdown. `@electric-sql/pglite` is imported only when it is called.
9. **Docs and examples.** `docs/database.md` keeps the plain provider as the base case
   and gets a part for the layer. `examples/drizzle` stays as it is, and
   `examples/repository` shows the layer with the same schema. `docs/coming-from-nest.md`
   and "Hino for agents" get the row: `@InjectRepository(User)` and
   `Repository<User>` are `extends Repository('users')`; there is still no `forFeature()`.
   M18's page lists `hino/drizzle` as needing `node:async_hooks`.

Not in this milestone, and only if asked: soft delete and a tenant filter as options of
`Repository` (a filter that must also reach nested `with` relations is easy to get
wrong), MySQL, and paging by offset. Not planned: a filter language over Drizzle's,
CRUD controllers generated from a table, a transaction per request, and migrations at
boot. M21 gives the reasons for the last two. M26 takes up paging by offset, and tenants
and soft delete as parts of the guide.

M24 and M25 were added on 2026-12-23. The core has the decorators for access rules, but
nothing says who the caller is, and Hino is not going to store users: see "Decisions
already made". M24 is the place where that answer comes in, and M25 is the first library
that gives it.

**M24. Who the caller is: `hino/auth`. Done, 0.20.0.** The core has `@Public()`, `@Roles()`,
`requireGuards` and typed request values. Two things are missing. No guard reads
`@Roles()`, so every application writes one. And every application writes the pair "read
the credentials, refuse without them" again, as `examples/auth-jwt` does. This adds one
seam: an authenticator says who sent the request, and two guards decide. Hino still stores
no users, passwords or sessions; the authenticator is where a library that does (M25)
plugs in. It is providers and guards. `auth()` is a plugin only so that one line registers
them.

```ts
// auth.ts
import { callerKey } from 'hino/auth'

interface Claims {
  sub: string
  role: 'admin' | 'member'
  exp: number
}
export const Caller = callerKey<Claims>()

// app.ts
import { RolesGuard, SignedIn } from 'hino/auth'
import { jwtAuth } from 'hino/auth/jwt'

const app = await createApp({
  controllers: [AccountController],
  plugins: [
    jwtAuth<Claims>({
      secret: () => inject(Env).JWT_SECRET,
      alg: 'HS256',
      roles: (claims) => [claims.role],
    }),
  ],
  guards: [SignedIn, RolesGuard],
  requireGuards: true,
})

@Controller('account')
class AccountController {
  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c) // Claims
  }

  @Roles('admin')
  @Get('audit')
  audit() {}
}
```

Built in this order. Step 1 decides whether the rest keeps this shape.

1. **Prototype the types. No public API before this passes.** `SignedIn` and `RolesGuard`
   are fixed classes that know no type, and the handler wants one. To settle:
   - `callerKey<T>()` is `createContextKey<T>` on one fixed variable name, so the guards
     write what the typed key reads. Two keys of one name read the same variable today
     (M13); a test pins it.
   - The caller on a `@Public()` route, where no guard runs: with a type, in one call and
     without a cast. First choice: `await inject(Auth).find(c, Caller)`, which is
     `Claims | undefined`.
   - If the fixed classes need a cast somewhere in the application, `defineAuth()` returns
     the key, the guards and the service with the type bound once, as `defineDatabase`
     does in M23.
   - A type test in `test/types/` for each point.
2. **The authenticator.** `interface Authenticator<T> { authenticate(c: Context): T | null |
   Promise<T | null> }`, under the token `AUTHENTICATOR`. `null` means no caller: no
   credentials, or credentials that are wrong or expired. It does not throw for those, so
   a public route that gets an expired token is an anonymous request and not an error. An
   optional `challenge` is the value of `www-authenticate` for the 401 (`Bearer`).
   `auth({ authenticator: () => ..., roles })` registers it. The function runs in an
   injection context at boot, so it reads the checked configuration and injects services.
   Two plugins that bring an authenticator stop the boot, by M22's rule for a token.
3. **Read once, and only when asked.** `Auth.caller(c)` asks the authenticator the first
   time and keeps the answer for the request, `null` too. There is no middleware: a public
   route, the health endpoint and a 404 never read credentials, and an application without
   `hino/auth` pays nothing. This is the performance rule, and it is why the reading is not
   done in middleware for every request, which is what most guides for Hono show.
4. **`SignedIn`.** A guard. With a caller it stores it under the key and passes; without
   one it throws a 401 with the authenticator's `challenge`. The application lists it in
   `guards` or `@UseGuards()`, because a plugin brings no guards (M22). So `requireGuards`,
   `app.routes()` and the OpenAPI document see it as they see any guard.
5. **`RolesGuard`.** Reads `ROLES_KEY`. A route without `@Roles()` passes. For one with
   it, the guard asks for the caller itself (a 401 without one, so it also works alone)
   and passes when `roles(caller)` has one of the route's roles; otherwise a 403. `roles`
   is an option of `auth()` and not a part of the authenticator, so a test that replaces
   the authenticator keeps the application's rule. Two checks in `setup`, so that
   `@Roles()` is never ignored without a word: `RolesGuard` on a route while `auth()` has
   no `roles` stops the boot, and so does, when `roles` is given, a route with `@Roles()`
   that `RolesGuard` does not guard. An application with a roles guard of its own leaves
   the option out, and nothing is checked.
6. **`hino/auth/jwt`.** `jwtAuth<Claims>({ secret, alg, cookie?, roles? })` is `auth()`
   with an authenticator over `verify()` from `hono/jwt`. It reads `Authorization: Bearer`,
   or a cookie when `cookie` names one. `alg` is required, as in Hono. `secret` may be a
   function, run in an injection context at boot. Signing stays `sign()` from `hono/jwt`
   in the application's own login route: `hino/auth/jwt` reads tokens and issues none.
7. **A caller in tests.** `signedInAs(caller)` returns the override for `createTestApp`
   that replaces the authenticator, so a test signs no token and needs no database. It
   takes a value, `null`, or a function of the context for a test with several callers.
8. **Tests.** A guarded route with and without a caller; the `challenge` header; a public
   route never asks the authenticator; two guards on one route ask it once; `@Roles()` on
   a route and on a controller, with 401, 403 and a pass; both boot checks of step 5; the
   authenticator's function injects a service; two authenticators stop the boot;
   `signedInAs` with a value, with `null` and with a function; `jwtAuth` with a header,
   with a cookie, with an expired token and with a token of another algorithm.
9. **Docs and example.** A new guide, `docs/auth.md`: the authenticator, the two guards,
   the key, the caller on a public route, tests. `docs/guards.md` keeps the hand-written
   roles guard as the base case and points to `RolesGuard`. `examples/auth-jwt` is
   rewritten on `hino/auth/jwt`, and its test stays as it is: that is the proof that
   nothing changed for a client. `docs/coming-from-nest.md` and "Hino for agents" get the
   rows: `@nestjs/passport`, a strategy class and `AuthGuard('jwt')` are an authenticator
   and `SignedIn`; `JwtService` is `hono/jwt`. A line in M12's guide: a tool call carries
   the caller's `Authorization` header through `app.fetch`, so it is authenticated with no
   more code.

Not in this milestone, and only if asked: several authenticators tried in turn
(`firstOf(a, b)`, for a cookie and an API key in one application), keys from a JWKS URL
(`hono/jwk`), and a `@Permission()` decorator for rules finer than roles (`createDecorator`
and a guard do that today). Not planned: a user store, password hashing, sessions, OAuth
and password reset, which are M25's library's; Passport strategies; reading the caller in
middleware for every request; and a `@CurrentUser()` parameter decorator, because Hino has
no parameter decorators.

A minor version.

Done, 0.20.0, as the nine steps above. What was decided while building it:

- **Step 1: the fixed classes hold, and `defineAuth()` was not needed.** Nothing in an
  application is cast. `callerKey<T>()` returns a `CallerKey<T>`, a `ContextKey<T>` with a
  mark, so that `Auth.find(c, key)` refuses the key of another request value when it is
  compiled. `roles` gets the caller's type from the `authenticator` function with no
  generic written. `test/types/auth.types.ts` pins each point.
- **`Auth`** has three methods: `caller(c)` (the caller or `null`), `find(c, Caller)` (with
  the key's type, for a public route) and `require(c)` (the caller, or the 401). The
  guards use `require`. The answer of the first call is kept as a Hono variable, the
  promise itself, so two guards that ask at the same moment ask once.
- **`authenticate` may return `undefined` as well as `null`**, and both are "nobody". It
  saves a `?? null` in every authenticator that looks a caller up in a map.
- **The roles rule is a token of its own**, and not exported. A test that replaces the
  authenticator with `signedInAs()` keeps it, as planned.
- **The second boot check leaves `@Public()` routes out.** A controller with `@Roles()`
  may have one public route, and nobody is asked for a role there.
- **Without the plugin there is no `setup` to check in.** An application that provides
  `AUTHENTICATOR` itself, or has only `signedInAs()`, and uses `RolesGuard` on a route
  with `@Roles()` gets the same message as a 500 for that request. A guard with no
  authenticator at all stops the boot, and the error says what to add.
- **`jwtAuth()`** has one option more than planned, `verify`, for the other checks of
  Hono's `verify()` (`iss`, `aud`, `typ`). An error whose name begins with `Jwt` is Hono
  saying something about the token, and means nobody; any other error is thrown, so a
  fault is not answered as a 401. The header wins over the cookie. Its plugin is named
  `auth/jwt`, so the error for two authenticators tells the two apart.
- **`examples/auth-jwt`** is on `hino/auth/jwt`. Its two tests are unchanged and pass.
  A route with `@Roles('admin')` was added, with a test for it and one for
  `signedInAs()`. `examples/guards` keeps the hand-written guards: it is the example for
  guards themselves.
- **`docs/middleware.md`** keeps the pair "middleware and a guard", now for a Hono
  middleware that an application wants to keep, such as `jwk()`. Its table names
  `jwtAuth()` for JWT.
- **For M25:** `sessionKey<Auth>()` is `callerKey` with the session's type, and the
  plugin is `auth()` with its own authenticator and `roles`, with a new name.
- Tests: 21 in `test/auth/`, and the type file. Not built, as planned: `firstOf()`,
  `hino/jwk`, `@Permission()`.

**M25. Sign-in with better-auth: `hino/better-auth`. Done, 0.21.0.** Users, passwords, sessions, OAuth
and the rest are [better-auth](https://www.better-auth.com)'s. The plugin does four things:
it makes the better-auth instance from the application's providers, serves its routes, is
M24's authenticator, and maps its errors. It does not wrap better-auth's options: the
application calls `betterAuth()` itself, so every option and every inferred type stays.
`better-auth` is an optional peer dependency. The subpath is marked experimental in the
guide until step 1 has its answers.

```ts
// auth.ts
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2' // step 1
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { sessionKey } from 'hino/better-auth'

export const makeAuth = (db: Db) =>
  betterAuth({
    database: drizzleAdapter(db, { provider: 'pg' }),
    emailAndPassword: { enabled: true },
    plugins: [admin()],
  })
export const Session = sessionKey<ReturnType<typeof makeAuth>>() // { user, session }

// app.ts
import { RolesGuard, SignedIn } from 'hino/auth'
import { betterAuthPlugin } from 'hino/better-auth'

const app = await createApp({
  controllers: [AccountController],
  plugins: [betterAuthPlugin({ auth: () => makeAuth(inject(Database).db) })],
  guards: [SignedIn, RolesGuard],
  requireGuards: true,
})

@Get('me')
me(_input: Input, c: Context) {
  return Session.get(c).user
}
```

Built in this order. Step 1 decides whether the rest keeps this shape.

1. **Probe. No public API before this passes.** In a scratch project, on what this
   repository uses (Hono 5, `drizzle-orm` 1.0.0-rc.6). What was read on 2026-12-23 is
   better-auth's documentation only; nothing was run. To settle:
   - Does better-auth's Drizzle adapter take a Drizzle 1.0 database, the one M21's
     `Database` holds? Its pages name a `relations-v2` import, which suggests it does.
     They also give two import paths for the adapter, `better-auth/adapters/drizzle` and
     `@better-auth/drizzle-adapter`. If it does not: the example gives better-auth a
     connection of its own to the same database, and the guide says so. This is the
     largest risk.
   - `auth.api.getSession({ headers, returnHeaders: true })`: does it return the cookies
     to set when a session is extended or the cookie cache is renewed? Step 4 passes
     them on.
   - Can the base path (`/api/auth` by default) be read from the instance? If not, the
     plugin takes a `basePath` option that repeats it.
   - Does `ReturnType<typeof makeAuth>['$Infer']['Session']` keep the fields that
     better-auth's plugins add, such as `user.role` with `admin()`?
   - `isAPIError` from `better-auth/api`: the status and the message it gives. The pages
     say `instanceof` can fail when two copies of `better-call` are loaded.
   - Does an instance hold anything that must be closed? The pages name nothing.
   - What better-auth limits by itself on its routes (requests per address, body size).
   - The version for the peer range. The pages state none.
   - The database for the tests: PGlite through Drizzle, as in M21, or an adapter of
     better-auth's own.
   - **Done on 2026-12-23**, in a scratch project outside the repository: better-auth
     1.7.31 (the `latest` tag), Hono 5.0.5, `drizzle-orm` 1.0.0-rc.6 on PGlite 0.6.4,
     TypeScript 7.1.2, Node 26. Hino itself was not in it; `examples/better-auth` is the
     first run with Hino. The shape above holds. The answers, in the order of the
     questions:
     - **Drizzle 1.0: yes, through the adapter's second entry point.**
       `@better-auth/drizzle-adapter/relations-v2` takes the tables from the `relations`
       of the database, so M21's `Database` is passed as it is, with no `schema` option.
       With `advanced: { database: { joins: true } }` a session read is one query and
       not two; that needs a `session.user` relation, and without it the read throws
       "Failed to get session". `better-auth` does not export this entry point, so the
       application adds `@better-auth/drizzle-adapter` beside `better-auth`. The first
       entry point, `better-auth/adapters/drizzle` (the same code as the package's root),
       also works on rc.6, but only with `schema: tables`: without it sign-up fails with
       "Drizzle schema mismatch", and with joins it fails with `Unknown relational filter
       field: "queryChunks"`, because it writes the filters of Drizzle 0.x.
       better-auth's own peer range is `drizzle-orm ^0.45.2 || >=1.0.0-rc.1 <2.0.0`.
     - **Cookies: yes, and only with `returnHeaders`.** The call returns `{ headers,
       response }`. `headers` is empty for an ordinary read. It has the session cookie
       again when the session was extended (`updateAge`), and the cache cookie when the
       cookie cache was built again. Without `returnHeaders` both are lost, so step 4
       stays as written. No cookie, or a wrong one, gives `response: null` and no error.
       Queries for one read: 2, or 1 with joins; 3 when the session is extended; 0 with a
       valid cookie cache. A bearer token and no cookie: the same read, 2 queries.
     - **The base path: from `await auth.$context`.** `auth.options` is what the
       application passed, in its type too, so a path that was not set is `undefined`
       there. `(await auth.$context).options.basePath` always has it, `/api/auth` by
       default. `$context.baseURL` is empty when no `baseURL` is configured, so it is not
       the place to read it. No option is needed. A path that better-auth does not know
       under the base is its own 404.
     - **The type: yes.** `ReturnType<typeof makeAuth>['$Infer']['Session']` has
       `user.role` and `user.banned` with `admin()`, the fields of
       `user.additionalFields`, and `session.impersonatedBy`; without `admin()`,
       `user.role` does not compile. `roles: ({ user }) => ...` gets that type from the
       `auth` function with no generic written. The plugin needs no type from
       better-auth for this: an interface of its own with `handler`, `api.getSession`,
       `$context` and `$Infer` accepts the instance.
     - **`isAPIError`: yes, with one correction.** `error.status` is a name
       (`'UNAUTHORIZED'`), the number is `error.statusCode`. `error.message` is the text
       and `error.body` is `{ message, code }`, the same JSON that the route sends.
       `instanceof APIError` held too, with one copy of `better-call` installed.
       better-auth writes a warning to its own logger for a failed sign-in; its `logger`
       option is where the application points that at Hino's.
     - **Nothing to close.** The instance is `handler`, `fetch`, `api`, `options`,
       `$context` and `$ERROR_CODES`. The database is the application's. Telemetry is
       off unless `telemetry.enabled` is set.
     - **Its own limits.** A rate limit is on only when `NODE_ENV` is `production` when
       the module is loaded: 100 requests in 10 seconds for an address, fewer for
       sign-in (of 8 wrong sign-ins, 5 were answered 429). It is kept in memory, so
       with more than one instance (M17) it needs better-auth's `rateLimit.storage`.
       It has no limit on the body: a 5 MB body was read and then refused by validation.
       A `POST` with a foreign `Origin` is a 403, and the trusted origins default to the
       origin of `baseURL`, so its routes need no `csrf()`.
     - **The version:** 1.7.31 is the only one that was run. The peer range is
       `>=1.7.0 <2.0.0`.
     - **A database for tests: either.** `memoryAdapter(store)` from
       `better-auth/adapters/memory` signs up and reads a session with `admin()` and no
       database at all, and PGlite through Drizzle is what the probe ran on. The example
       uses PGlite, because it also tests the migrations. `better-auth/test` exists and
       imports Vitest; it was not tried.
     - **Also found.** A new user's `role` is `'user'`. The session cookie is
       `better-auth.session_token`, and `__Secure-better-auth.session_token` when
       `baseURL` is https; `$context.authCookies.sessionToken.name` has the name, which
       the OpenAPI `securitySchemes` entry needs. `userHasPermission` with a `userId`
       is one query.
     - **What changes in the steps below:** step 3 reads the base path from `$context`
       and puts Hono's `bodyLimit()` in front of better-auth's routes (a `bodyLimit`
       option, 1 MB by default); step 6 uses `statusCode` and keeps `code`; the guide
       in step 8 names the rate limit's two conditions.
   - **With Hino, the same day: `examples/better-auth`**, a small project (accounts, a
     user's own notes, an admin area) with the integration written by hand in its
     `session.ts`: the instance as a token with a factory, `Sessions.read(c)` kept for
     the request, `SignedIn`, `RolesGuard`, and a plugin that mounts the routes and maps
     an `APIError`. That file is the plugin's first draft, and step 8 replaces it with
     the plugin. Its eight tests run the real better-auth on PGlite through
     `testDatabase()` of `hino/drizzle`. What they add to the answers above:
     - A cookie set with `c.header()` in a guard reaches the response, because a handler's
       result goes through `c.json()`. A test makes a session due and reads the header.
       It does not reach an error response, which is a `Response` of its own.
     - `$context.options` has the type of what was passed too, so reading `basePath`
       from it needs a cast, though the value is there.
     - better-auth's CLI (`auth generate`, the npm package `auth`) writes Drizzle 1.0
       tables and `authRelations`, a `defineRelationsPart` that has `session.user`. The
       application spreads it after its own `defineRelations`, and `defineDatabase()`
       and `Repository()` accept the result. The CLI's file is committed as written and
       is left out of Biome. The CLI and Drizzle Kit both load a file that imports
       another with a `.js` ending.
     - The file the CLI reads must not have a decorated class, so `makeAuth` is in a
       file of its own that imports nothing from Hino.
     - Banning a user ends that user's sessions at once, and a ban of an unknown id is
       an `APIError` with 404 and the code `USER_NOT_FOUND`.
     - Not run: `main.ts` against a PostgreSQL server.
2. **The plugin.** `betterAuthPlugin({ auth, roles? })`. `auth` is a function that runs in
   an injection context at boot, and its result is the value of the token `BetterAuth`,
   for a service that calls `auth.api.*`. A function and not an instance, because the
   database comes from a provider. `makeAuth` stays a plain function of the database, so
   the file that better-auth's CLI reads to generate the schema calls it with a connection
   of its own. The plugin registers M24's authenticator and roles rule, so `auth()` is not
   listed beside it.
3. **Routes.** In `setup`: `app.hono.on(['GET', 'POST'], basePath + '/*', (c) =>
   auth.handler(c.req.raw))`, with the base path from `await auth.$context` and Hono's
   `bodyLimit()` in front (the `bodyLimit` option, 1 MB by default, `false` for none),
   because better-auth reads a body of any size. They are outside the application's prefix, guards and route
   table on purpose: better-auth's client and its callback URLs are built from its own
   base path, and its routes decide access themselves. So `requireGuards` does not look
   at them, and the boot log gets one line with the path. The application's middleware
   runs for them (M22's addition), so one `cors()` and the access log cover them. Their
   responses stay better-auth's and are not problem+json: its client reads that shape.
4. **The authenticator.** `getSession` with the request's headers. The caller is
   `{ user, session }`, and `sessionKey<Auth>()` is M24's `callerKey` with that type.
   Cookies that `getSession` returns are added to the response. With better-auth's
   `bearer()` plugin a token in `Authorization` works with no more code, because it is
   read from the same headers. The session is read once for a request and only for a
   guarded route (M24, step 3). better-auth's guide for Hono reads it in middleware for
   every request, which is a query for each one while its cookie cache is off. The guide
   names the cookie cache and its price: a session that was revoked stays valid until the
   cache's `maxAge` ends.
5. **Roles.** The default `roles` is `user.role` split at commas, which is how better-auth's
   `admin()` plugin stores it, and no roles when the field is absent. So `@Roles('admin')`
   works once `admin()` is listed. The `roles` option replaces the rule.
6. **Errors.** `mapError` turns an `APIError` into an `HttpException` with its `statusCode`
   and message, and better-auth's `code` as a field of the problem, found with
   `isAPIError`. So a service that calls `auth.api.banUser()`
   needs no `try`.
7. **Tests.** Sign up and sign in through the mounted routes; a guarded route with the
   cookie, without it, and with a bearer token; `@Roles('admin')` with a member and with
   an admin; a renewed cookie reaches the response; a public route makes no query;
   `Session.get(c)` has the plugin's fields in a type test; an `APIError` from a service
   is the right status; `signedInAs` replaces the session read; the application's
   `cors()` answers the preflight of a better-auth route; `app.close()` leaves nothing
   open.
8. **Docs and example.** `docs/auth.md` gets a part for better-auth. `examples/better-auth`:
   sign-up and sign-in with email and password, a guarded route, a route with
   `@Roles('admin')`, the schema generated by better-auth's CLI and migrated with Drizzle
   Kit as in M21, and a test through `app.request` with the cookie. The guide lists what
   stays the application's: `cors()` on the app with `credentials: true` and an explicit
   origin, and the same origin again in better-auth's `trustedOrigins`; the rate limit,
   which is on in production only and counts for one instance unless it is given a
   storage; and the `securitySchemes` entry for the OpenAPI document, with the cookie's
   name from the instance. `docs/coming-from-nest.md` gets the rows for the community package
   `@thallesp/nestjs-better-auth`: its `AuthGuard` is `SignedIn`, `@AllowAnonymous()` is
   `@Public()`, `@Session()` is `Session.get(c)`, and `@OptionalAuth()` is the answer of
   M24's step 1.

Not in this milestone, and only if asked:

- **One OpenAPI document.** better-auth's `openAPI()` plugin makes a document of its own
  (3.1.1, and its page calls the plugin early-stage). Putting its paths into Hino's needs
  a hook in `hino/openapi` that does not exist. Until then better-auth's reference page
  stays at its own path.
- **`@Permission({ project: ['create'] })`**, typed from the statements of
  `createAccessControl` and checked with `auth.api.userHasPermission`.
- **The organization plugin**: the active organization and a member's role in it as roles.

Not planned: a typed Hino client for better-auth's routes, which have a client of their
own; and a package of its own for this plugin. It is a subpath, as BullMQ and Drizzle
are. That is looked at again only if better-auth's releases force a change of the peer
range more often than Hino releases.

A minor version.

Done, 0.21.0, as steps 2 to 8 above. What was decided while building it:

- **The plugin is `auth()` of M24 with two things added**: the provider of the instance
  in front of M24's providers, and a `setup` that runs M24's boot checks and then mounts
  the routes. Its name is `better-auth`. `auth()` beside it stops the boot, by M22's rule.
- **The instance's type reaches a service through `betterAuthToken<AuthInstance>()`**,
  which the sketch above does not have. `BetterAuth` is one token, typed with the
  plugin's own small interface; the function returns the same token with the
  application's type, as `sessionKey()` does for the key. So `inject(BetterAuth).api
  .banUser()` is typed and nothing is cast in the application.
- **`sessionKey` is not in the file that better-auth's CLI reads**, as the sketch has it:
  `hino/better-auth` imports `hino/auth`, which has decorated classes. The example keeps
  the two typed names in `session.ts`, and the guide says why `makeAuth` is alone.
- **`roles` may be `false`.** The default rule means the plugin always has one, and M24
  then stops the boot for `@Roles()` on a route without `RolesGuard`. `false` is the way
  out for an application with a roles guard of its own. The default rule also takes an
  array, and trims the parts of `admin, support`.
- **The body limit answers in better-auth's shape**, `{ message, code:
  'PAYLOAD_TOO_LARGE' }` with 413, because its client reads that.
- **A base path with a slash at the end** is taken without it.
- **`mapError` leaves an `APIError` below 400 alone**: a redirect that an `auth.api.*`
  call throws is not an HTTP error.
- **No `challenge`.** A session in a cookie has no `WWW-Authenticate` scheme.
- **The plugin imports one thing from better-auth**, `isAPIError` from
  `better-auth/api`. The instance is typed by an interface of the plugin's own
  (`handler`, `api.getSession`, `$context`, `$Infer`), so a stand-in fits in a test.
- **The guide is a page of its own**, `docs/better-auth.md`, and `docs/auth.md` has a
  short part that points to it. The page was too long to be a part. It is not marked
  experimental: step 1 has its answers. It names the one version that was run.
- **`examples/better-auth`**: `session.ts` went from 113 lines to the two typed names.
  Its eight tests are unchanged and pass; a ninth uses `signedInAs()`.
- Tests: 14 in `test/better-auth/`, on the real better-auth with its memory adapter, and
  a type file. `vi.spyOn(auth.api, 'getSession')` counts the reads. Step 7's "leaves
  nothing open" is a test that `app.close()` resolves; the instance has nothing to close.
- Not run, as before: the example's `main.ts` against a PostgreSQL server.

**M26. Database additions: concurrency, writes by filter, and what a query costs. Done,
0.23.0.** Added on 2026-12-23, after `hino/drizzle` was compared with Prisma, Active Record, Django's ORM,
Ecto and Eloquent. Nothing basic is missing: the schema, the migrations, the typed queries
and the relations are Drizzle's, and M23 added the transaction without a `tx` argument,
`afterCommit`, pages by key, the error mapper and the test database. Lazy loading does
not exist in Drizzle, so there are no N+1 queries to find. What follows is what those
libraries have and `hino/drizzle` does not. All of it is in `hino/drizzle`, for
PostgreSQL, and stays optional and experimental as M23 is.

What was decided while building it, where it differs from the steps below:

- **Step 1's answers.** Drizzle 1.0-rc.6's relational query has no locking clause, so a
  locked read is a plain `select().for()`; it returns the same row. Its `logger` is called
  before the query with the SQL and the parameters, and its tracing is a stub, so nothing
  knows a duration. What `withReplicas()` returns fits `connect`'s type (a type test holds
  that; it was not run). PGlite has one connection and ignores `statement_timeout`.
- **`retry` inside another transaction does nothing; it is not an error.** A method that
  asks for `retry` must stay callable from another service's transaction, and then the
  outermost one decides.
- **No warning for slow queries**, as step 7 allowed for. The guide points to
  `log_min_duration_statement`.
- **No `transaction(fn, { timeout })`.** The guide shows `set local statement_timeout` and
  names `transaction_timeout` of PostgreSQL 17.
- **A filter with `undefined` anywhere in it is refused** by `updateMany` and
  `deleteMany`, which step 5 does not say. Drizzle leaves such a condition out, so
  `deleteMany({ userId })` with a missing `userId` would have deleted every row.
- **The count of a write by filter is counted in the database**: the write is a CTE with
  `returning`, and the query is `select count(*)` over it, so no rows travel.
- **A patch may hold SQL** for a column, in `update()` too: `updateMany` is of little use
  without `balance = balance + 1`.
- **`lock` takes all four of PostgreSQL's row locks**; the guide names `'update'` and
  `'share'`.
- **`upsert()` adds one to the version too** when it changes a row.
- **`inject(Database).inTransaction`** is new and public: the lock check needs it.
- **Concurrency is a page of its own, `docs/concurrency.md`**: retry, locks, the version
  column and the limits. `docs/repositories.md` has the rest and is 570 lines.
- **Tests against a server.** `test/drizzle/server.test.ts` needs `POSTGRES_URL` and is
  skipped without it; CI has a `postgres` job, as it has a `redis` job. It was run here on
  PostgreSQL 17 in Docker: a lock that waits, a lost write that a version catches, a
  write skew with and without `retry`, a deadlock, a statement timeout and `NOWAIT`.
- **`examples/repository`**: the note has a version and `PATCH /notes/:id` uses it, with
  a second migration.
- The guide's parts on tenants by row-level security and on `drizzle-seed` are written
  from what PostgreSQL and Drizzle document. Neither was run.

Steps 2 and 3 matter most, because they are about correct data and an application cannot
add them well from outside: a retry has to run the whole `transaction(fn)` again and drop
its `afterCommit` callbacks.

```ts
@Injectable()
class AccountService extends Repository('accounts', { version: 'version' }) {
  // step 2: run again when PostgreSQL refuses the transaction for a concurrent one
  transfer(from: number, to: number, amount: number) {
    return this.transaction(
      async () => {
        const source = await this.getById(from, { lock: 'update' }) // step 3
        if (source.balance < amount) throw new ConflictException('Not enough money')
        await this.update(from, { balance: source.balance - amount })
        await this.updateMany({ id: to }, { balance: sql`${this.table.balance} + ${amount}` }) // step 5
      },
      { isolationLevel: 'serializable', retry: 3 },
    )
  }

  // step 4: a 409 when someone else changed the row since it was read
  rename(id: number, name: string, version: number) {
    return this.update(id, { name }, { version })
  }
}
```

1. **Find out first.** Four answers decide the shape of the steps below:
   - Does Drizzle 1.0's relational query take a row lock? If not, a locked read is a
     `db.select().from(table).where(byId).for('update')`, which step 3 can do for the
     methods by id.
   - Does Drizzle 1.0 have a hook that knows how long a query took? Its `logger` option
     is called with the SQL and the parameters, and as far as is known before the query
     runs. Step 7 depends on it. Look also for tracing of its own.
   - PGlite has one connection, so two transactions never run at once in it. Tests of
     locks and of a serialization failure then need a PostgreSQL server: a service
     container in CI, and tests that are skipped without `DATABASE_URL`. This would be
     the first time the project's tests run against a server. Check also what PGlite
     does with `statement_timeout` and with row-level security.
   - Does what Drizzle's `withReplicas()` returns fit the type that `connect` returns?
2. **A transaction that is run again.** `transaction(fn, { retry: 3 })` runs `fn` again
   when PostgreSQL refuses the transaction with a serialization failure (`40001`) or a
   deadlock (`40P01`).
   - Only the outermost transaction is run again. A savepoint cannot be: after one of
     these errors the whole transaction is lost. `retry` on an inner `transaction()` is
     an error that says so.
   - The `afterCommit` callbacks of a failed attempt are dropped, as after any rollback.
   - A short random wait before each new attempt. After the last one the error goes on.
   - The default is no retry: `fn` runs more than once, and the guide says what that
     means. Everything `fn` does outside the database belongs in `afterCommit`.
   - `databaseErrors()` turns a `40001` or `40P01` that is left into a `409` without
     detail. Today it is a `500`, while the guide offers `isolationLevel: 'serializable'`.
3. **Row locks.** `findById(id, { lock })` and `getById(id, { lock })`, with `'update'`
   or `'share'`: `select ... for update`. Outside a transaction it throws, because the
   lock would be given back at once and protect nothing. A lock on several rows is a
   query on `this.db` with `.for('update')`, and the guide shows one, with `skipLocked`
   for a table that is used as a queue.
4. **A version column.** `Repository('posts', { version: 'version' })` names an integer
   column. `update(id, patch, { version })` then changes the row only when the column
   still has that value, and adds one to it. When the row exists with another version it
   throws a `StaleRowError`, which `databaseErrors()` turns into a `409`. When there is
   no row it returns `undefined`, as today. Without `{ version }` the update is as today
   and still adds one. The column's name is checked when the class is defined, as `key`
   is.
5. **Writes by filter.** `updateMany(where, patch)` and `deleteMany(where)` take the
   filter of `findMany`, so a service has one way to write a filter and not two. They
   return the number of rows. The rows are found the way `count(where)` finds them: the
   relational query is a subquery, and the write is `where key in (...)`, so a filter on
   a relation works. `where` is required, and an empty one is refused: a write to every
   row is a query on `this.db`, where it can be seen for what it is. A table without a
   primary key has neither method.
6. **Rows in batches.** `batches({ where, orderBy, size })` is an async iterator over
   `paginate()`: `for await (const rows of this.batches({ size: 500 }))`. It is for a job
   that goes through a whole table without holding it in memory. The guide says that the
   batches are separate queries and not one snapshot.
7. **What a query costs.**
   - `queryLogger()` is a value for Drizzle's own `logger` option:
     `drizzle(url, { relations, logger: queryLogger() })`. It runs in `connect`'s
     injection context, so it writes to Hino's `Logger`, at debug level. The parameters
     are left out unless `{ params: true }` is given, because they hold what users typed.
   - A warning for a slow query, `queryLogger({ slow: 200 })`, only if step 1 finds a
     hook that knows the duration. Without one, the guide points to PostgreSQL's
     `log_min_duration_statement` and nothing is built.
   - The request's id is not on the line: the core keeps no current request in a global
     (M15), and this milestone does not change that.
8. **Limits.** A part of the guide for the settings that stop a query or a transaction
   from holding a connection for ever: `statement_timeout`, `lock_timeout` and
   `idle_in_transaction_session_timeout`, and where the driver takes them.
   `databaseErrors()` turns a cancelled query (`57014`) and a lock that was not given
   (`55P03`) into a `503` without detail. Decide while building whether
   `transaction(fn, { timeout })` is worth having: PostgreSQL 17 has
   `transaction_timeout`, and older versions have only the limit for one statement.
9. **Pages by number.** `paginateByOffset({ page, limit, where, orderBy })` returns
   `{ items, total, page, pages }`, with `pageNumberQuery()` and `pagesOf(User)` in
   `hino/drizzle/zod`. It is for an admin screen with page numbers. The guide keeps
   `paginate()` as the one to use for everything else and says why. M23 left this for
   when it is asked for.
10. **Guide only: seeds and test data.** A `seed.ts` that is run by hand and uses the
    application's own `Database`, and for tests a plain function for each table that
    inserts a row with defaults (`aUser({ email })`). Look at the state of Drizzle's own
    seeding package then, and name it if it is usable. M21's custom migration stays the
    way for data that production needs.
11. **Guide only: tenants and soft delete.**
    - Tenants by row-level security, not by a filter in `Repository`, which M23 left
      out because it would not reach nested `with` relations. The policy is in a custom
      migration, and the tenant is set at the start of the transaction with
      `set_config('app.tenant', id, true)`, which the transaction of M23 makes possible
      in one place. The guide names the traps: the role that owns the table is not held
      by the policy, and a query outside a transaction has no tenant, so the policy must
      refuse it. That means a transaction for each piece of work on such a table, which
      is the price, and it is not the transaction per request that M21 decided against.
    - Soft delete stays in the service's own methods. The guide shows the column, the
      filter and the partial unique index that it needs.
12. **Tests, docs and example.** Each step has tests in `test/drizzle/` and a type file
    for the new options. `docs/repositories.md` gets the parts, and its table of methods
    the new rows; if it passes 500 lines, concurrency becomes a page of its own.
    `examples/repository` gets one route that uses a version column. `docs/for-agents.md`
    and `docs/coming-from-nest.md` get the rows: TypeORM's `@VersionColumn()` and
    `setLock('pessimistic_write')`.

Order: steps 1 to 5 together, as one minor version. Then 7 and 8. Then 6 and 9, and the
guide parts of 10 and 11 whenever there is time, since they need no code.

Not in this milestone, and only if asked: read replicas (step 1 finds out whether they
already work, and then the guide gets a line that a read inside a transaction goes to the
primary), MySQL and SQLite, as M23 says.

Not planned, in addition to M23's list: callbacks on writes, validation in the layer (a
route's contract validates), rows that know what changed in them, and writes of nested
relations in one call. A transaction does the last one.

M27 to M36 were added on 2026-12-25, from a comparison of Hino at 0.29.0 with the
documentation of NestJS, AdonisJS and Fastify, done twice and independently. The HTTP core
holds up; what is missing is around it. Their numbers are their order. None of them holds
back the first release on npm. The designs below are proposals: each milestone starts by
settling its own. Every one brings its guide, an example and tests, as M9 and M20 ask, and
what it needs from a library is an optional peer dependency behind a subpath.

**M27. Rate limiting, and the caller's address. Done, 0.30.0.** Hono has no rate limiter, and Hino has
nothing that knows the client's address behind a proxy.

- **The address first:** an option that names the trusted proxies, and one function that
  gives the client's address. Without the option `X-Forwarded-For` is ignored, because
  anyone can send it.
- **The limiter:** a plugin with a default limit, and a decorator for a controller or a
  route that sets another or none. The key is the address, or a function of the context, so
  a signed-in caller can be counted by `userKey()`.
- **Stores:** memory, and Redis through the client the app already has (M17). The memory
  store with several instances is warned about in the way the lock is.
- **The answer:** 429 as problem+json with `Retry-After`, and the `RateLimit` headers. The
  OpenAPI document lists the 429.
- **To settle:** what happens when Redis is down (let through, or refuse), and whether the
  limiter runs before the guards, which an address needs, or after, which a user needs.

What was decided while building it, and in two reviews:

- **By address before the guards, by a function after them.** With a function, a guard's 401 is
  counted by address, or tokens could be guessed without end. An address that used them up is
  refused for everyone behind it. An exception for credentials accepted before was built and
  taken out: it let a guesser through for just the credentials that are in use, and needed a
  queue in which requests could wait for ever.
- **A store that fails lets requests through**, unless `onStoreError` says otherwise, and is
  left alone for two seconds after a timeout or three errors in a row.
- **The window is part of the store's key**, so a shortened window does not wait for the old one.
- **`trustProxy` with a Hono instance that has routes already stops the boot**: those routes
  would see the proxy's address.
- **Open:** Bun, Deno, Workers and HTTP/2 are not tried (M18).

**M28. Safe uploads. Done, 0.31.0.** A form is read into memory whole (`parseBody` in
`src/http/schema.ts`), and `bodyLimit` has no default, so one large request can use up the
memory of a default application.

- **A default `bodyLimit`**, with `false` for none. This changes what an application on the
  defaults accepts, so the changelog says it first.
- **Rules for a file:** its size and its type in the route's schema, a 400 with the field's
  name, and the same rules in the OpenAPI document. The type a client sends is a claim: the
  guide says so, and how to check the content.
- **Large files:** a way to stream a part to its destination without holding it in memory.
- A guide of its own for uploads.

What was decided while building it, and in the review:

- **The limit is Hino's own, not Hono's `bodyLimit`**, which collects a body without a length
  up to the limit and so defeats streaming.
- **Mounted routers have no limit**: Hino cannot know what they take.
- **Files use the schema library's own rules**, such as `z.file()`; Hino adds none.
- **`@fastify/busboy` parses the stream**: it is maintained and has limits built in.
  `multipasta` refused a valid form in a test, and `busboy` has had no release since 2022.
- **One text is not made a list**, though the schema says list: a `z.preprocess()` that splits
  it looks the same in the JSON Schema.
- **Open:** `uploadParts()` on Bun, Deno, Workers and HTTP/2 is not tried (M18).

**M29. OpenTelemetry. Done, 0.32.0.** Hino has logs, request ids and an access log; it has no traces and no
metrics. A plugin, `hinojs/otel`, on `@opentelemetry/api` only: the application brings the
SDK and the exporter.

- A span for a request, named by the route's pattern and not by its path, for a job of a
  queue, a cron run and an event listener.
- The trace goes with a job from the producer to the consumer, and `traceparent` is read
  from a request.
- Request duration and count, and job duration and failures, as metrics.
- The trace id in each log line.
- Without the plugin it costs nothing (see "Performance rules").

What was decided while building it, and in the review:

- **A plugin that watches cannot do harm.** Hino guards `aroundRequest` and `aroundWork`: what
  fails there is logged, and the request or the job runs once with its own result. The guard and
  the extra middleware are most of what `otel()` costs: a plain GET in process falls from about
  90 % to 58 % of plain Hono without an SDK.
- **Nothing personal by default:** no `url.path`, and of an error only its class.
- **Jobs carry the trace, not the baggage:** a client can send baggage, and a job is kept.
- **Open:** a real collector, BullMQ 5, and Bun, Deno and Workers (M18) are not tried.

**M30. Cache. Done, 0.33.0.** `cache()` from `hono/cache` does nothing on Node, and there is no cache for a
service either.

- `inject(Cache)` with `get`, `set`, `delete` and `getOrSet`, each entry with a lifetime.
  `getOrSet` runs its function once for callers that ask at the same time.
- Stores: memory with a limit on its size, and Redis. Dropping an entry in every instance
  uses `broadcast` (M17).
- Tags, so that a write can drop what depends on it.
- Caching a route's response is a second step, and only for a route that says so: a response
  that depends on the caller must never reach another one.

What was decided while building it, and in the review:

- **Both stores hold JSON**, so memory does not behave unlike Redis, and nobody can change an
  entry through the object it was given.
- **A store that fails:** a read is a miss and the value is loaded; a write or a delete rejects,
  since the old value may be there still.
- **Tags in Redis are tokens**, one key per tag. To drop a tag deletes its key: no scan, no lists
  of members, and an eviction costs a miss only. It does not work on Redis Cluster.
- **Open:** with Redis and no `events()`, a caller that joins a load which is running on its
  instance gets the value from before a change by another one; it is not stored. Caching of
  routes is not built. Bun, Deno and Workers are not tried (M18).

**M31. Locks and idempotency keys. Done, 0.34.0.**

- **A lock for any service.** Today's `LockAdapter` is made for a cron tick: it is never
  given back. A general one needs an owner's token, a release that only the owner can do,
  and an extension for long work. `@Cron` keeps what it has.
- **Idempotency keys:** a decorator for a route that reads `Idempotency-Key`. The first
  request's response is kept and given again to a repeat; a repeat while the first still
  runs is a 409; the same key with another body is a 422. Keys belong to the caller.

What was decided while building it, and in the reviews:

- **A key whose process died stays taken for a day.** Nobody knows what the process had done. To
  free the key sooner could run a payment twice.
- **Every answer of a handler that has started is kept**, a 4xx and a 5xx too. A handler that
  knows it did nothing calls `releaseIdempotencyKey(c)`.
- **`caller` has no default**, and no id is an error: a shared space would show one customer the
  answer of another. The store's key has a digest of the id, which may be a secret.
- **What is kept is the handler's answer, not the client's**: after the `504` of a timeout they
  differ. Hono has one place for both, so `src/http/own-answer.ts` gives the handler its own.
- **The router hooks for this are internal** until a second plugin needs them.
- **A lock with a lifetime does not promise mutual exclusion.** The guide says so, and `fence`
  is there for what must be sure.
- **Open:** Redis Cluster, a real failover, and Bun, Deno and Workers (M18) are not tried.

**M32. Outbox and webhooks. Done, 0.36.0.**

- **Outbox:** a job or an event written in the same Drizzle transaction as the data, and sent
  after the commit. It closes the gap in which the data is saved and the job is lost.
  Delivery is at least once, so the guide sends the reader to idempotent consumers.
- **Webhooks received:** the raw body next to the validated one, and a guard that checks an
  HMAC signature and its time. Before this a route had to give up its `body` schema for this.

What was decided while building it, and in the review:

- **The outbox is asked for.** `queues.add()` in a transaction sends at once, as it did: what a
  call does must not depend on who called it. Outside a transaction the outbox rejects.
- **The messages are the last statements before the commit.** Written when they were added, one
  was lost when a savepoint beside it rolled back.
- **PostgreSQL only**, as `hinojs/drizzle` is.
- **No order is promised, and no message is given up.** New messages and those that were tried
  share each batch, so that neither keeps the other waiting.
- **The payload is not logged by the outbox.** Open: a logger of the application's own gets a
  driver's error as it is, and a Drizzle error elsewhere is logged with its parameters.
- **`webhookSignature()` stays on `@Public()` routes**, and a guard that `@Public()` would take
  off in silence stops the boot: a wrapped signature check had been dropped that way.
- **Senders have names** (`'stripe'`): settings that are copied from a guide are copied wrongly.
- **Open:** no delivery of a real sender was tried, and no lost connection during the COMMIT.

**M33. WebSockets. Done, 0.37.0.** Server-sent events cover one direction (M10). This is for both.

- A route that upgrades, with the same guards, `params` and `query` schemas as any other, and
  a schema for the messages of each direction. The typed client knows them.
- Rooms, and sending to a room across instances through Redis.
- `close()` ends the open sockets within the grace period.
- The origin is checked, because a browser does not apply CORS to a WebSocket.
- **First a probe:** which WebSocket support works with Hono 5 and `@hono/node-server` 2. It was
  the adapter's own `upgradeWebSocket`, over `ws`: the whole Hono chain runs for the upgrade.

What was decided while building it, and in the review:

- **A decorated method that returns one function for each event.** It runs once for a connection,
  before the upgrade is answered, so what it throws is an HTTP error. State lives in its closure.
- **The request scope ends with the upgrade**, and the controller must be a singleton: a unit of
  work must not live for hours.
- **Guards run once.** `disconnect(caller)` and `maxAge` (an hour) are for what changes later.
- **The origin is the same host by default**, and a browser that has only a token offers it as a
  subprotocol, `hino.bearer`.
- **A room belongs to a route** and reaches other instances on a channel of its own. Delivery is
  at most once.
- **A place is only given to a real handshake.** An `Upgrade` header without `Connection` had held
  the places of a whole address.
- **Left out:** binary messages, replies to a message, presence. AsyncAPI is not built.
- **Open:** a proxy in front, Firefox and Safari, and load with many sockets are not tried.

**M34. File storage. Done, 0.35.0.** One interface to put, get, delete and sign a URL, with adapters for the
local disk and S3-compatible stores, and one in memory for tests. It takes the streams of
M28. An upload straight from the browser to the store is a signed URL.

What was decided while building it, and in the review:

- **One rule for a key, for every adapter**, and it lists what is allowed. So a test in memory
  says something about the disk and S3.
- **A file on the disk begins with a line that has its content type**, with a version in it. A
  second file for the type could be paired with the wrong content after a crash. Other programs
  cannot read the files as they are.
- **`aws4fetch` and not the AWS SDK**: 85 KB against 18 MB. The multipart upload is Hino's own.
- **Disk and memory do not sign**: that would need a route and a secret.
- **Open:** ranges, `Cache-Control` and `ETag` are not there. AWS, R2 and MinIO, an upload from a
  browser, and Bun, Deno and Workers (M18) are not tried.

**M35. Tasks from the command line. Done, 0.38.0.** A seed or a backfill needs the container without the
server. A documented way to boot the app without `listen`, run one function with `inject()`
and close it, with an example; then named commands with typed arguments, and a console with
the app's services at hand. Not a code generator: the starter (M19) stays the answer there.

Decided while building it:

- `serve: false` skips every plugin's `start`, so a task never takes work from the app that
  serves. The outbox writes in a task and leaves the sending to that app.
- A command's schema and its declared names must be the same set. A schema that dropped
  `--dry-run` in silence would delete for real.
- Not tried: the console on a real terminal, a second Ctrl+C on Windows, and the span of a task
  with a real OpenTelemetry SDK.

**M36. Smaller additions.** Each is a change of its own, in any order:

- **Mail. Done, 0.39.0:** a mailer that sends through a queue, an adapter for SMTP, and one that
  keeps the mails for a test. Without `cc`, `bcc` and mails from views, until an application asks.
  A server's lost answer after the mail's data can still lead to a second copy.
- **Translations. Done, 0.39.0:** the caller's language from the request, messages with typed
  keys, and validation messages in that language. Only the header detection of `hono/language` is
  used, because its middleware sets a cookie. The own texts of other libraries than zod, problem
  titles and exception messages are not translated.
- **Permissions. Done, 0.41.0:** `@Permission()` for rules finer than roles (named in M24). The
  design is below, under "M36, permissions".
- **Authenticators. Done, 0.41.0:** `firstOf(a, b)` and keys from a JWKS URL (named in M24). Not
  tried with a real identity provider. Old keys have no maximum age while the provider is away.
- **Log redaction. Done, 0.41.0** (from the audit), by the names of fields and the known forms of
  the drivers' errors. A secret inside a text of the application's own is not found.
- **Guards of a base class. Done, 0.41.0:** a subclass with guards of its own dropped them.
- **Dependabot and `pnpm audit` in CI. Done, 0.40.0.**
- **Signed cursors: not built.** A forged cursor only moves the start inside `where`, which two
  reviews tried to refute. What a cursor gives away is the value of a hidden column that the page
  is ordered by; signing leaves that readable, and only encryption would hide it.
- **MCP resources and prompts. Done, 0.40.0.** Texts only, and no subscriptions.
- **Streams. Done, 0.40.0:** a replay of missed events by `Last-Event-ID`, for one process. Tried
  in Edge, not in Firefox or Safari.
- **Tests with a database. Done, 0.40.0:** factories, and assertions on rows.
- **The repository layer on SQLite** is M43, on Drizzle 1.0.0-rc.6. On MySQL it is not planned.

Still not planned after this comparison: GraphQL, transports for microservices (Kafka, NATS,
gRPC), CQRS, durable workflows, modules, pipes and parameter decorators. Each is large, or
Hino has another way for it, and none was needed by an application so far.

Looked at again on 2026-12-26, with the list "What Hino does not have" of `docs/comparison.md`.
Retries, timeouts and a circuit breaker became M42, the repository layer on SQLite M43, and GraphQL
M44 and M45. The rest stays out, each for its reason:

- **GraphQL:** `@hono/graphql-server` is a Hono middleware and goes in `mount`, behind the guards and
  with the services. Tried on 2026-12-26 with 0.7.4: it runs without a wrapper, and leaves four things
  open that `docs/graphql.md` and `examples/graphql` close with about 60 lines of the application's
  own: the message of an error in a resolver goes to the client and is not logged, a query is taken
  from an HTML form (CSRF with cookies), and there is no limit on depth and none on the body. Two
  things no code around it changes: it writes refused queries to `console.error`, and a field that is
  not nullable and fails is a `500`. So the core of an entry `hinojs/graphql` that calls `graphql`
  itself became M44, later on the same day, and what is past that core M45.
- **Transports for microservices:** the queues and the outbox carry messages between services. As
  with the adapters for Azure and SQS (M39, step 5), a transport waits for an application that asks.
- **Socket.IO:** it needs Node's server, and `hinojs/ws` is there. On Cloudflare the sockets move to
  Durable Objects (M40, step 4), which Socket.IO could not follow.
- **Durable workflows:** a product of its own (Temporal, Inngest, Cloudflare Workflows). Tasks,
  queues and the outbox cover what applications needed so far.
- **Code generators:** the starter (M19) is a template, and the docs and examples for agents (M9,
  M20) do what a generator would. A generator is one more thing to keep in step with every change.
- **The repository layer on MySQL:** see M43.

**M37. The audit of 0.41.0.** Added on 2026-12-26, from `AUDIT-0.41.0.md` (2 critical, 28 high,
21 groups of medium findings, a list of low ones). The findings are claims until they are tried:
each step first reproduces its findings on 0.41.0, then fixes those that hold with a test that
fails without the fix, and names those that do not hold with the reason.

| Step | Findings | Where | Builds | Reviews |
| --- | --- | --- | --- | --- |
| 1a | H1 to H7 | auth, permissions, `@Public()`, both auth plugins, body limits | Opus, high | Fable, high |
| 1b | C1, C2, H11, H14, H19, H22, H23, H24 | MCP, `deleteMany`, i18n, mail, logs, OpenAPI, OTel | Opus, high | Fable, high |
| 2a | H8, H9, H10, H12, H13, M10 to M13 | SSE, WebSockets, `EventLog`, client | Opus, medium | Fable, high |
| 2b | H15 to H18, M19 | idempotency, rate limit, cache, locks, i18n | Opus, medium | Opus, high |
| 2c | H25 to H28, M20, dead letters of the outbox | Drizzle, outbox, queue, schedule, events, tasks | Opus, medium | Fable, high |
| 2d | H20, H21, M14 to M18 | uploads, storage, mail, webhooks | Opus, medium | Opus, high |
| 3a | M1 to M9 | JWT, routing, headers, health | Opus, medium | Opus, high |
| 3b | M21, all low ones, the tools and the starter | the rest | Sonnet, medium | Opus, medium |
| 4 | what section 5 proposes: replay protection for webhooks, a helper to test one service, an `EventLog` for each tenant, `lock: 'exclusive'`, an abort signal for locks | new | Opus, medium | Opus, medium |

Steps with the same number touch different files and can run at the same time. Each number is a
release: 1 first and alone, before anything is published to npm. When Fable is out of its limit,
Opus does its reviews.

Decided on 2026-12-26: `hinojs` stays one package, also at 1.0, with the adapters for better-auth,
BullMQ, Drizzle and the others in it (section 5, 7 proposed to split them). It is simpler to install
and to keep in step. The price: when such a library breaks its interface, `hinojs` may need a major
version for it.

Step 4 done, 0.45.0, and M37 with it. A helper to test one service was there already (`createService()`),
so `startService()` adds the async half. Decided: the key of a webhook has nothing that is not signed, so
two endpoints that differ in a path parameter count as one; `EventLogs` is bounded in events and not in
bytes, as those would have to be written out for each `add`; an aborted wait for a lock has an error of its
own, as only that can be told from an error of the application.

Step 3 done, 0.44.0. Not taken over: a limit for how long old keys count while the provider is down
(it would sign everybody out in an outage; the guide says so), checking `null` against the response
schema (documented, a 204), hiding the message of Hono's own `HTTPException(500)` (the application wrote
it), a deep freeze of the configuration, and the guards of every matching place for an unknown path (one
is asked, the deepest). Known: a schema that names itself at its root gives a wrong `$ref` in OpenAPI.

Evaluation, second round: with three unfair tasks corrected, Haiku passes 91% with the guides alone and
91% with the examples too. The first round's difference was chance.

Step 2 done, 0.43.0. Did not hold when tested: H9 (a rejected socket method ends the process), H20
(an upload that goes on after its end), the hot loop of the outbox (H26), the history of the console
that all can read (H28), and single points of M10 to M20; each has its reason in the commit's tests or
guides. Not taken over: a signature for events over Redis (who can publish there can add jobs too), a
shared check of the rate limit in front of the guards (a round trip for every request), and headers of
a stream after a quiet time (a slow lookup would turn a 404 into a 200: `ssePing` instead). Known
limit: Node does not notice a client that leaves while the guards of a socket run.

Step 1 done, 0.42.0. All of H1 to H7, C1, C2, H11, H14, H19, H22, H23 and H24 held at least in part.
Not taken over, with the reason: counting every body although its length is known (it halves the speed
of a small `POST`), forms only where a route asks for them, guards in front of the lists of tools and
of the OpenAPI document (the guides say that they are open), refusing the trace id from outside, and
refusing dropped conditions in reads (honest optional filters use them).

Found on the way: an `@Sse()` stream sends no headers before its first event and looks like one that
hangs (step 2a); a plugin has no public way to the validated body (step 4); and `memoryDatabase()` as
a better name for the in-memory database outside tests (step 4).

**M38. Performance, measured on real applications.** Added on 2026-12-26. Hino adds about 0.14 µs
to a plain request and 0.48 µs to one with a validated body (`docs/performance.md`, measured at
0.22), so the core has little left to win, and Rust modules were considered and rejected: the
call into native code costs about as much as it could save, for binaries per platform. What
is left is body limits, the database work, and what only a whole application shows.
Measure first: a step changes code only where a profile shows the cost, and an idea below that
the numbers do not support is dropped, with the numbers written down.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | the example application `examples/orders`, its data and its load script | Opus, medium | Opus, medium |
| 2 | Brace CMS: more data, load over HTTP, plain Hono against Hino | Opus, medium | Opus, medium |
| 3 | body limits for a body without `Content-Length` | Opus, high | Fable, high |
| 4 | database work: `hinojs/drizzle`, outbox, queues | Opus, high | Fable, high |
| 5 | results in `docs/performance.md`, and a check against regressions | Sonnet, medium | Opus, medium |

*Order.* Steps 1 and 2 are in different repositories and can run at the same time, once step 1 of
M37 is released. Step 3 comes after M37's 1a and step 4 after its 2c, because they change the same
files and correctness goes first. Each of 3 and 4 is a release of its own.

*Step 1, the application.* Brace CMS imports only the core of Hino and has its own layer over
`node:sqlite`, so it says nothing about `hinojs/drizzle`, the outbox or the queues. A second
application does: products, customers, orders with lines, on PostgreSQL. It has a list with filters
and a cursor, a read with relations, an order placed in a transaction that writes to the outbox, a
job that handles it, a guard, a cached read and a rate limit.

- It becomes an example, `examples/orders`, with the usual `app.ts`, `main.ts` and `app.test.ts`
  (PGlite in the test), a schema and migrations. It also goes into `examples/README.md` and
  `scripts/check-migrations.mjs`. It stays small enough to read: `llms-full.txt` holds every example.
- The data and the load stay out of the example, in `bench/orders/`: a seed with a fixed random
  start value, in three sizes (10,000, 100,000 and 1,000,000 orders), made in batches, and the
  load script. PostgreSQL 17 and Redis run in Docker, as in CI.

*Step 2, Brace CMS.* On its branch `hino`, in a worktree of its own, first moved from the vendored
0.29.0 to the current Hino. `apps/api/bench/bench.ts` already times about 20 requests on 1,000 to
100,000 posts, in-process, and checks the query plans. To add:

- load over HTTP with many connections; `node:sqlite` is synchronous, so a slow query holds up
  every other request, and only this shows it;
- more and more varied test data: 1,000,000 posts, long bodies, many relations, revisions, media
  records, locales, webhooks and automations. All of it generated, in a temporary folder;
- the same runs on plain Hono, on Hino 0.29.0 and on the current Hino. `main` and `hino` have
  moved apart (4 and 26 commits), so plain Hono is measured on `main` only for requests
  whose code is otherwise the same, and the report says which those are.

What is slow in the CMS itself is fixed in its own repository, and what is slow in Hino in step 3
or 4. The report keeps the two apart.

*How to measure, both applications.* Median, p95 and p99 latency, requests per second, CPU time,
memory, event-loop delay, and the number of statements per request. A warm-up, at least five
rounds, the variants in alternating order, and the spread next to each result: a difference
smaller than the spread is no difference. The load comes from a process of its own. A CPU profile
(`node --cpu-prof`) of each slow route says how much is Hino, Hono, the driver and the
application. `pnpm bench` is run again too, since its published numbers are from 0.22.

*Step 3, body limits.* A body without `Content-Length` is counted through a second
`ReadableStream` (`count()` in `src/http/body-limit.ts`), which costs about half of the requests
per second of a route that does nothing else. Most clients send the length, so first find
out who pays: chunked HTTP/1, HTTP/2, and requests made in-process. Ideas, in this order:

1. Where Hino reads the whole body itself (a `body` schema, `rawBody()`), count the chunks
   while they are read, with no stream in between.
2. Put the counting stream in place only when a handler or a middleware asks for the stream.
3. On Node, count on the incoming message.

The limit is a protection, so its behaviour stays as it is: `413`, nothing over the limit held in
memory, a wrong length or `Transfer-Encoding` not trusted, streaming still possible, and a body
read by a middleware first. Those tests come before the change. Target: within 15% of the same
request with a length.

*Step 4, the database.* First the number of statements per operation, as tests, so that it cannot
grow unnoticed. Then what the profiles name. To look at:

- the time Drizzle takes to build the SQL of `findById`, `findMany` and `paginate`, and whether
  prepared statements in the repository are worth it;
- `count()`, which counts the rows of a subquery, and whether a page needs a total at all;
- the size of the batches in `batches()`, `insertMany()` and the outbox;
- the outbox: `#claim` with 1,000,000 waiting rows, the poll when nothing waits, the time from
  commit to delivery, and several relays at once;
- the queue: one `add()` for each message against adding many at once;
- indexes, with `explain (analyze, buffers)` on the largest data, also for the tables Hino defines.

No change may weaken a transaction, a lock, the order of messages or the promise that each is
delivered at least once.

Steps 1 to 4 done, 0.46.0 and 0.47.0. Step 2 is on the branch `hino-perf` of Brace CMS: Hino's own share of
the CPU was 0 to 2% there, and what was slow was the CMS. Step 3 took the counting on the server's message;
counting while Hino reads wins nothing on Node and leaves a gap for whoever reads the body before. Step 4
changed only the cursor of `paginate()`. Dropped, measured with the scripts in `bench/database`: prepared statements in the
repository (110 us per query of PostgreSQL, but poolers and generic plans), `addBulk` of BullMQ and
larger batches of the relay.

*Step 5.* `docs/performance.md` gets the results of both applications with the machine, the versions
and the commands, and the numbers of `pnpm bench` anew. CI checks the number of statements, which
is the same on every machine; it does not check times, which are not.

*Step 5 done on 2026-12-27, and M38 with it.* The numbers of `pnpm bench` were taken anew on 0.56.1, on a
machine with other work going on; three runs agreed within 3 points. `docs/performance.md` has both applications and the outbox. CI counted the statements
of each repository and outbox operation already (`test/drizzle/statements.test.ts`), and now those of each
request of `examples/orders` too. Not measured: plain Hono on the CMS with 100,000 posts, since its `main`
had moved to Hino by then. The benchmark of the CMS takes plain Hono from `main` by name, which is still to
be changed in its own repository.

*Done when* both applications can be measured with one command each, `examples/orders` is in the
examples and passes in CI, and each idea of steps 3 and 4 is either released with its numbers
before and after, or dropped with the numbers that say why.

**M39. Running in the cloud.** Added on 2026-12-26, from a check of 0.42.0 against what an
application needs as several pods on AWS, Azure or Kubernetes. Health endpoints, graceful shutdown,
JSON logs, traces and metrics, and stores in Redis for what the pods share are there
(`docs/instances.md`, `docs/lifecycle.md`, `docs/opentelemetry.md`). The check read the code and the
guides; nothing was run in a cloud. This milestone is what was missing.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | `keepAliveTimeout` of `listen()` | Sonnet, medium | Opus, medium |
| 2 | a deployment guide, with a `Dockerfile` and Kubernetes manifests that are tried | Opus, medium | Opus, medium |
| 3 | the number of waiting jobs as a metric | Opus, medium | Opus, medium |
| 4 | Redis Cluster | Opus, high | Fable, high |
| 5 | Azure Blob Storage, then SQS and Service Bus, each only when an application asks | Opus, medium | Fable, high |

*Order.* Step 1 comes before 2, whose guide names the option. Both are small and come first. Steps
3 and 4 come after M37's 2b and 2c, which change the same files. Steps 1, 3 and 4 are each a
release.

The open findings of the audit that matter most with several pods stay in M37 and are not repeated
here: H16 and H18 (refused logins counted by each pod, locks lost early) in its step 2b, H26 and H27
(shutdown of the outbox and of events) in its step 2c. The guide does not call a setup with several
pods ready for production before they are settled.

*Step 1, keep-alive.* Node closes an idle connection after 5 seconds, and an AWS Application Load
Balancer keeps one for 60 by default. The balancer can then send a request on a connection that the
server is just closing, and its client gets a `502`. Today the way out is
`server.server.keepAliveTimeout = 65_000` on what `listen()` returns.

- `keepAliveTimeout` in `ListenOptions`, in milliseconds, given to the server beside
  `requestTimeout`, with and without WebSockets. Not in `ShutdownOptions`: a server of one's own has
  the setting itself.
- The default stays Node's, unless the step finds a reason to change it; it then says so in the
  changelog.
- Check how it works together with Node's `headersTimeout`, and that a shutdown still closes idle
  connections at once and does not wait for the longer time.
- Tests: an idle connection is still open after Node's default time when the option is longer, and
  `close()` ends it. `docs/lifecycle.md` gets the reason and the rule: longer than the idle time of
  the balancer.

*Step 2, the guide.* `docs/deployment.md`, in the guides' index and in `llms.txt`, for an
application on Node:

- a `Dockerfile` in stages, without root, in which `node` gets the `SIGTERM` itself and not a
  package manager in front of it;
- Kubernetes: a deployment, a service, the probes on `live` and `ready`, and a grace period longer
  than `shutdownDelay`, `shutdownTimeout` and `closeTimeout` together, plus the time of the
  telemetry's shutdown;
- what readiness means for a shared database: when it is down, every pod leaves the balancer at
  once. When to leave a check out;
- migrations as a job before the new version starts, and workers as a deployment of their own;
- a checklist of the stores to move to Redis, with a link to `docs/instances.md`;
- AWS and Azure: the idle time of the balancer against `keepAliveTimeout`, `trustProxy`, a Redis that
  is no cluster until step 4, secrets from the platform as environment variables, and metrics
  through a collector, also for Prometheus.

The files are in an example, so that CI builds the image and runs it: probes answer, and a `SIGTERM`
during a request loses nothing. The manifests are tried on a local cluster, and the guide says what
was not tried on a real cloud. What it says about AWS and Azure is taken from their documentation
at that time.

*Step 3, waiting jobs.* `hinojs/otel` measures how long a job takes and not how many wait, which is
what one scales workers by. An optional function of `QueueAdapter` gives the numbers of a queue,
`bullmq()` and the queue in memory have it, and `otel()` reports them as a gauge. To decide: which
process reports, since every pod sees the same number in Redis and a sum over the pods would be
wrong; and the same for the rows that wait in the outbox. An adapter without the function works as
before, and without `otel()` nothing is asked.

*Step 4, Redis Cluster.* The cache does not work on one, because its scripts reach keys that are not
given by name; locks need a prefix with a hash tag; the rest is not tried. First run every store,
the transports and `bullmq()` against a real cluster in CI, and write down what fails. Then decide
for the cache between one hash tag for all its keys, which puts it on one node, and scripts that
each touch one slot. What an invalidation promises today must still hold. If neither is worth it, the
result is a table of what works on a cluster, and a clear error at boot for what does not.

*Step 5, adapters.* Storage has the disk and S3, and queues have memory and BullMQ. Each of these is
an entry of its own with an optional dependency, as `hinojs/storage/s3` is, and is built only when an
application needs it: until then one can write it against the interface.

- **Azure Blob Storage** passes the tests that every storage adapter passes, signed URLs included.
- **SQS and Service Bus** first need a table of what `QueueAdapter` promises against what each has:
  delays, retries with backoff, job ids that are unique, and headers. What a service cannot do is
  refused at boot or by `check`, and not ignored.

Not planned: a Prometheus endpoint in Hino, since the OpenTelemetry SDK and a collector have one; a
client for secret stores, since the platform gives secrets as environment variables or files; a Helm
chart. Lambda and Azure Functions are in M18.

Steps 1 to 4 done, 0.46.0. Step 5 is left out: the owner decided on 2026-12-26 that it waits for an application.
Tried with kind on one node: a rolling update lost 0 of 19,337 requests on new connections and 1 of 12,941
on kept ones, scaling up and down lost none of 9,858, and all 8,429 jobs were done. No cloud was tried. The trial
found two faults in Hino, both fixed: a cut idle connection of the `pg` pool ended the process, and adding a
job without Redis waited for ever. Left as it is: a `SIGTERM` before `listen()` is lost when node is process 1
(the example handles it), one delayed BullMQ job in 744 runs on a cluster was late by more than 10 seconds for
a reason that was not found, and BullMQ before 5.21 may write `maxLen` of its event stream when it counts.

*Done when* steps 1 to 4 are released or, for step 4, dropped with the reason, the guide is on the
site, and its image and its shutdown are tested in CI. Step 5 does not hold it up.

**M40. Cloudflare. After v1.** Added on 2026-12-26. The goal: a Hino application runs on Cloudflare
Workers, and uses Cloudflare's own services where the ones for Node do not fit. Nothing was tried
yet. What is said here about Cloudflare is from memory and is checked against its documentation
first; what is said about Hino is from the code at 0.42.0.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | the core on Workers: boot, a request, the end of a request | Opus, high | Fable, high |
| 2 | Cron Triggers and Cloudflare Queues | Opus, high | Fable, high |
| 3 | shared state on Durable Objects: locks, rate limits, idempotency, cache | Opus, high | Fable, high |
| 4 | WebSockets and events on Durable Objects | Design: Fable. Build: Opus, high | Fable, high |
| 5 | the database, and files in R2 | Opus, medium | Opus, medium |
| 6 | the guide, an example and CI | Sonnet, medium | Opus, medium |

*Order.* Step 1 first: if it needs a change of `createApp` or of an adapter interface, that is known
before anything is built on it. Because such a change breaks applications once 1.0 is out, a short
trial of step 1 is done before v1, on a branch, and only its findings are kept. Steps 2, 3 and 5 can
then run at the same time, and 4 comes after 3.

*Step 1, the core.* An entry `hinojs/cloudflare`, whose name is open, makes from an application what
a Worker exports. To find out and settle:

- `createApp` is asynchronous and starts timers and connections, and a Worker may do neither outside
  a request. So the application is probably made at the first request, once for each isolate;
- a connection that one request opened may not be used by another. Singletons that hold one, as a
  database pool does, are the hardest point: a service in request scope, or a binding instead;
- bindings and secrets come with `env`: how `inject()` and `createConfig()` get them, with types;
- what goes on after the answer needs `waitUntil`: logs, the outbox, idempotent requests;
- there is no `SIGTERM`, so shutdown hooks are not called. The guide says so, and boot warns where a
  plugin counts on them;
- which entries load with `nodejs_compat`. The core, `drizzle`, `i18n`, `mcp` and `outbox` use
  `node:async_hooks`, and several use `node:crypto`. `hinojs/braceml` reads files at boot, so its
  views would have to be compiled at build time. `hinojs/node`, `hinojs/tasks` and the disk storage
  stay for Node;
- the size of the bundle and the time of a cold start, measured and written down.

*Step 2, schedules and queues.* Both are turned around on Cloudflare: the platform calls the Worker
and nothing in it waits.

- `@Cron()` through the `scheduled` handler. The expressions are also in the Worker's configuration, so
  a command writes them there or a test compares the two. `@Interval()` and `@Timeout()` have no
  counterpart and are refused at boot.
- A `QueueAdapter` for Cloudflare Queues through the `queue` handler. First the table of M39's step 5:
  delays, retries, unique job ids and headers against what `QueueAdapter` promises. What the service
  cannot do is refused, and not ignored.

*Step 3, shared state.* Isolates share no memory, so the stores in memory protect nothing there, and
boot says so. Durable Objects give one place for each key, which locks, rate limits and idempotency
keys need. Workers KV does not: a write is seen late elsewhere. It is a candidate for the cache alone,
with that limit in the guide. Each store passes the tests that the Redis one passes. To check as well:
Redis over HTTP, for an application that already has one.

*Step 4, WebSockets and events.* `@Socket()` is built on `ws` and a Node server. On Cloudflare a room
lives in a Durable Object, which may sleep while its sockets stay open, so what a connection keeps in
memory must survive that. `broadcast` goes through one as well. An `@Sse()` stream is tried in step 1.

*Step 5, data.* `hinojs/drizzle` on PostgreSQL through Hyperdrive, with transactions. D1 is SQLite,
and the repository layer for SQLite is M43, whose trial left D1 out, for it has no transactions. D1 is used with
Drizzle itself. R2 already has an address that `s3Storage` can use, not tried; an adapter for the binding is
built only if that shows a need.

*Step 6.* `docs/cloudflare.md` with a table of every entry: works, works with a limit, does not work.
An example with a route, a schedule, a queue and a lock, tested in CI on `workerd`, which needs no
account. A deployment to a real account is tried by hand before the release.

*Done when* the example passes on `workerd` in CI and was deployed once, each entry has its line in
the table, and an application on Node is neither slower nor larger for it. Cloudflare Containers run
an ordinary image, so they belong to the guide of M39 and need nothing here.

Done on 2026-12-26, 0.48.0, before v1 as the owner decided. Everything ran on `workerd` and nothing on a real
account. Decided against the first design: sockets do not hibernate, since one object that is always awake
stays below what the paid plan includes, and a replay would run a user's method again. What only a real account can
show: that an idle socket stays open for more than ten minutes, how `controller.cron` is spelled, Hyperdrive's cache, latency,
memory of a socket, and prices. Left for later: more than one object for the sockets, `@Sse()` that waits
for events of other isolates.

**M41. Hino against the other frameworks.** Added on 2026-12-26. Two pages: `docs/benchmarks.md`,
which measures Hino against NestJS, Express, Fastify and plain Hono and analyses the results, and
`docs/comparison.md`, which compares the frameworks in general. It replaces the open item about a
benchmark against Nest. It comes after M37, M38 and M39, so that what is measured is what 1.0 will be;
M18 and M40 wait for v1 and are not waited for.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | the contract of the application, its tests, and the Hino and Hono versions | Opus, medium | Opus, medium |
| 2 | the same application on Express, Fastify and NestJS | Opus, medium | Fable, high |
| 3 | the load script, the runs and the raw results | Opus, medium | Opus, high |
| 4 | `docs/benchmarks.md`, with the analysis | Opus, medium | Fable, high |
| 5 | `docs/comparison.md` | Opus, medium | Fable, high |
| 6 | both pages on the site, linked from the README | Sonnet, medium | Opus, medium |

*Order.* 1, 2, 3, 4, then 6. Step 5 needs only the numbers of step 4 and can be written beside 3.

*What is compared.* Two groups, because a framework that validates does more than one that does not:

- **bare**: each framework with nothing added, for the cost of the framework alone;
- **equal work**: each with validation, a guard, the same error format and the same log setting, built
  the way its own documentation recommends. This is the group that the page leads with.

The variants are Hino, Hono, Express 5, Fastify, and NestJS on both Express and Fastify, since Nest's
result depends on the one below it. Hino and Hono run on `@hono/node-server`. All use the current stable
versions, pinned in a lockfile of their own in `bench/frameworks/`, so that Hino gets no new dependency.
Validation: the same Zod schemas everywhere in the main table, so that the frameworks are compared and
not the schema libraries. A second table has each framework's usual way (JSON Schema and its serializer
in Fastify, `class-validator` in Nest), which is what its users get.

*The requests.*

| Group | Requests |
| --- | --- |
| No I/O | plain text; small JSON; a path parameter; the last of 200 routes; a 404 |
| Input | query and a small body validated; a body of 100 KB; an invalid body (422 or 400) |
| Output | a list of 1,000 rows as JSON; a large answer as a stream |
| Around the handler | 5 middleware; a guard that checks a JWT; an error thrown in the handler |
| Database | one row by key; a page with filters and a cursor; an order with its lines; an insert; a transaction that writes several tables; 5 queries in one request |
| Files and streams | an upload of 10 MB; server-sent events to 1,000 clients |
| Mixed | 80% reads and 20% writes in the proportions of the orders application of M38 |
| Not requests | time from start to the first answer, memory at rest and under load, size of `node_modules` |

The database requests use the schema and the data of `bench/orders/` (M38, step 1) on PostgreSQL in
Docker, with the same driver, pool size and SQL in every variant. The SQL is in one shared module, so a
difference comes from the framework. The page says how much of each request is the database.

*Fairness.* One set of contract tests runs against every variant before anything is timed: same status,
body and relevant headers. `NODE_ENV=production`, access logs off, one process each. No variant is
tuned beyond its own documentation, and the review of step 2 looks for exactly that, in Hino's favour
and against it. The code of every variant is linked from the page, so that others can correct it.

*How to measure.* As in M38: load from a process of its own, a warm-up, at least five rounds, alternating
order, and the spread next to each result. Throughput at 1, 64 and 256 connections. Latency (p50, p95,
p99) at a fixed rate that every variant can hold, because latency at full load only shows the queue. Also
CPU time per request and memory. A run counts only when it had no errors and the load generator was not
the limit. One command runs everything and writes JSON with the machine, the versions, the commit and
the date; the tables and charts on the page are generated from it, and no number is typed by hand.

*Step 4, the benchmark page.* Summary, setup, results by group with charts, then the **analysis**, how
to run it, and the limits. The analysis:

- says for each group who is fastest and by how much, and calls a difference inside the spread a tie;
- explains the differences from CPU profiles, and marks what is only a guess: router, validation,
  serialization, the adapter between `node:http` and `Request`, middleware, dependency injection;
- gives what Hino adds to Hono, in microseconds as well as in percent;
- says how much of a difference is left once a request reads the database;
- names where Hino loses, with the reason and whether it can be fixed. A finding that can be fixed becomes
  an open item here;
- ends with what the numbers mean for choosing a framework, and what they do not show (one machine,
  one process, synthetic load).

*Step 5, the comparison page. Done on 2026-12-26*, before the others; the line with the
results of step 4 is still to be added. For somebody who is choosing: Hino, NestJS, Express, Fastify and Hono,
in a table and then in text. Structure and dependency injection; decorators and build step; type safety
from route to client; validation and OpenAPI; authentication and permissions; database, queues,
schedules, events, cache, WebSockets, uploads; testing; runtimes; observability; number of dependencies;
plugins; maturity, community, release and support policy; and the results of step 4 in one line.
Each cell says built in, official package, third party, or absent. Every claim about another framework
is checked against its documentation on the day of writing, with a link and the version. The page says
that it is written by Hino's author, and has a section for each framework on when to choose it instead of
Hino: Hino is young and has a small community, and the page says so. `docs/coming-from-nest.md` stays the
guide for moving and is linked.

*Kept true.* CI runs the contract tests of all variants, and no timings. The benchmark is run again
before each major version, and both pages show the date and the versions.

*Done when* one command reproduces the results, both pages are on the site and linked from the README and
`docs/README.md`, and every number on them comes from the saved results.

**M42. Retries, timeouts and a circuit breaker.** Added on 2026-12-26, from the list "What Hino does
not have" in `docs/comparison.md`. An entry `hinojs/resilience`, whose name is open, for a call that
leaves the process: an HTTP API, a mail server, a store. No dependency, and nothing that is only on
Node, so it works wherever M18 and M40 take the core.

Hino has the pieces already, each written for one place: `StoreGate` in `src/store-call.ts` is a
circuit breaker for the Redis stores with its numbers fixed, and the queues, the outbox relay and
`s3Storage` each retry or wait in their own way. So the milestone is as much one
implementation in place of several as it is a new entry.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | what exists: every retry, timeout and breaker in `src/`, and what each promises | Sonnet, medium | Opus, medium |
| 2 | `timeout`, `retry` and `circuitBreaker` as functions, with their tests | Opus, medium | Fable, high |
| 3 | Hino's own calls moved onto them where the behaviour stays the same | Opus, medium | Opus, high |
| 4 | the guide, an example, and the lines of `docs/comparison.md` | Sonnet, medium | Opus, medium |

*Step 2, the interface.* Functions that wrap a call, and no decorators: a decorator would hide which
calls of a method are tried again. To settle while building:

- `timeout` gives the call an `AbortSignal` and ends it, and does not only stop waiting for it. A
  call that ignores the signal is left behind, and the guide says so;
- `retry` with a number of attempts, a backoff with jitter, a total time, and a rule for which errors
  are tried again. Nothing is tried again by default that may have been done already: the caller says
  that the call is safe to repeat, or gives an idempotency key (M31);
- `circuitBreaker` counts for one process. With several instances each has its own count, and the
  guide says so; a count shared through a store is not built until an application needs it;
- an open breaker and a timeout are errors of their own, and `mapError` turns them into a 503 and a
  504 with `Retry-After` where the time is known;
- with `hinojs/otel` on, an attempt and a change of the breaker's state are seen in the trace. When
  off, they cost nothing.

*Step 3.* `StoreGate` becomes a use of the public breaker only if its tests pass unchanged; if they do
not, it stays, and the reason is written here. The same for each of the others.

Not planned: bulkheads, hedged requests, and a breaker for incoming requests, which is what the rate
limit (M27) is for.

**Done on 2026-12-27, as 0.50.0**, all four steps. It was written while measurements kept the computer
quiet and run afterwards: the tests pass, and `hinojs/resilience` works on Node, Bun, Deno and
`workerd`. The tests of `StoreGate` pass unchanged.

*Decided for step 2, with the reasons:*

- **The name** is `hinojs/resilience`, as planned. Nest's package has the same name, so whoever looks finds it.
- **`timeout(ms, call, { signal })`**. It rejects with the timeout also when the call ignores the signal or
  makes an error of its own of the abort. It ends when the function returns, so a body is read inside.
- **`retry(call, options)` must be told `safe: true` or an `idempotencyKey`**, by its types and at run time.
  The other way, to repeat only errors that prove that nothing was done, was dropped: even a refused connection
  can come after a redirect of a call that was carried out. The key is given to each attempt, which has to
  send it.
- **The wait is a random part of the whole backoff**, 0 to 100%, and not 50 to 100% as in `Locks`. It spreads
  callers best, and R2 and the transactions had just this, so they could move without a change.
- **`total` ends the attempt that runs**, and a wait that does not fit into it is not begun: then the last
  error is thrown, which says more than a timeout.
- **A 4xx is not tried again and is no failure for the breaker**, except 408, 425 and 429, by the `status`
  field that Hino's exceptions and `ClientError` have. `when` and `counts` replace the rule.
- **A call that its caller broke off counts as nothing** for the breaker, else a few clients that leave would open
  it for all. It is known by the signal, `run(call, { signal })`, and not by the error. The first version took every
  `AbortError` and everything that is no `Error` for an abort, and a review found the cost: a time limit
  made with an `AbortController`, or a client that throws `{ status: 503 }`, was never counted and never tried
  again. Without the signal a client that leaves is counted, and the guide says so. An abort whose reason is a
  timeout is a failure.
- **A call that began before the breaker opened is ignored when it ends**, also after the same review: a slow
  answer closed an open breaker at once, and late failures made the rest longer. `StoreGate` keeps the old way,
  since its behaviour was not to change and its test asks for it: `Circuit` has an argument for it.
- **The breaker counts failures in a row**, as `StoreGate` did, and no percentage: no window and no numbers to
  tune. A service that fails every second time does not open it, and the guide says so. While it is half-open
  one call tries, and one that never ends gives its place up after one more rest, since Cloudflare can end a
  request in the middle.
- **No option for a log line or a listener.** The functions know no app and no logger. The errors are logged where they
  end, and the changes are in the trace.
- **`resilienceErrors()` is a mapper for `mapError`** and no plugin, as `databaseErrors()` is: there is nothing to
  inject, to start or to stop.
- **`otel()` is told through one list in the process** (`src/resilience/watch.ts`), because a function does not know its
  app. An attempt is a span and a change of the state an event of the active span. Without `otel()` it costs
  one look at an empty list. With two apps the last `otel()` is told, so nothing is there twice.

*Step 1 and step 3, what there was and what became of it.* The counting of the breaker (`Circuit`, `Probe`) and the loop
of the retry (`repeat`) are parts of their own, which `circuitBreaker` and `retry` are made of. Hino's own calls use
those and not the public functions: they would otherwise be new spans in every trace, one for each transaction.

| Where | What it promises | Now |
| --- | --- | --- |
| `StoreGate` (locks, idempotency, webhooks) | after 3 calls in a row without an answer in 1 s, refuses for 1 s, then one tries | **moved** onto `Circuit`; its test is unchanged |
| `Probe` in the cache and the rate limit | one caller tries a store that has rested | **moved** beside `Circuit`, with its time as an argument |
| `r2Storage` | 3 repeats after any error, random waits up to 100, 200 and 400 ms | **moved** onto `repeat`, with the same numbers |
| `transaction({ retry })` of `hinojs/drizzle` | again after 40001 and 40P01, random waits up to 20 ms doubling to 500 | **moved** onto `repeat`, with the same numbers |
| the rest of the cache's and the rate limit's breaker | the cache rests after one late answer and for 2 s; the rate limit after one late answer or several errors; both go on without the store | stays: other rules for when it opens and what an error means |
| `answerOf`, `within` of the cache, the limit of the rate limit | an answer in 1 s | stays: a store takes no signal, so there is nothing to abort, and an answer from memory needs no promise |
| `s3Storage` | 3 repeats after a broken connection, a silence, 429 or 5xx, a new signature each time | stays: the last response is returned and not thrown, `unsure` is carried from one attempt to the next, and the signal lives on for a body that is read later |
| `durableStores`, the sockets of Cloudflare | 2 repeats after 20 and 100 ms, 50 to 150% of it, only for `retryable` | stays: other waits, chosen to fit into the second that the plugins give a store |
| waiting for a lock, and extending it | asks again until `wait` is over | stays: a held lock is no error, and a lost one has rules of its own |
| `Mailer`, queueing again | waits of 250, 1000 and 4000 ms | stays: they grow by four and are not random |
| `jwtAuth({ jwks })` | `AbortSignal.timeout`, and a pause after a failure | stays: no repeat, and the error in the log would be another one |
| queues, Cloudflare Queues, the outbox's relay | attempts that outlive the process | stays: they are kept in Redis, in the platform or in a table |
| health checks, events, gauges, closing, sockets | give up waiting, or connect again | stays: nothing there takes a signal, or it is no retry of a call |

*Not changed:* the version, and the tables of versions above.

*Done when* the three functions are released with a guide and an example, step 3 is done or dropped
with its reasons, and the row "Retries, timeouts, circuit breakers" of `docs/comparison.md` says yes.

**M43. The repository layer and the outbox on SQLite.** Added on 2026-12-26, from the same list. M23
left SQLite out: its one `Db` type is PostgreSQL's, and SQLite's is another, with a synchronous
variant. It was "to do when someone asks", and M40 asks: the database of Cloudflare is D1, which is
SQLite, and Bun and Node have SQLite built in. Without this milestone `hinojs/drizzle` and
`hinojs/outbox` cannot be used on Workers except through Hyperdrive.

It was to wait for the final Drizzle 1.0. **Decided by the owner on 2026-12-27: it does not wait**, and is built on the
installed `drizzle-orm` 1.0.0-rc.6, as `hinojs/drizzle` is. Step 1 of M40, which settles how a Worker gets its database, is done.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | a trial: `Repository` over `node:sqlite`, libSQL and D1, and what differs from PostgreSQL. **Done**, see below | Opus, high | Fable, high |
| 2 | the types and the repository for SQLite, passing the tests that PostgreSQL passes. **Built**, see below | Opus, high | Fable, high |
| 3 | `databaseErrors()` for SQLite's codes, and `testDatabase()` on a database in memory. **Built**, see below | Sonnet, medium | Opus, medium |
| 4 | the outbox on SQLite. **Built**, see below | Opus, high | Fable, high |
| 5 | the guide, an example on `node:sqlite`, why D1 is left out, and the lines of `docs/comparison.md`. **Built**, see below | Sonnet, medium | Opus, medium |

*Step 1, to find out.* Whether one `Repository` can serve both databases or a second entry is needed;
transactions, since D1 has batches and no transaction that stays open across awaits; the synchronous
drivers; row locks, which SQLite does not have, so `concurrency` of M26 and the relay of the outbox
need another way to claim rows; cursors over SQLite's types. If the trial shows that D1 cannot keep
what the repository promises, D1 is left out with the reason, and the milestone is SQLite on Node, Bun
and libSQL.

*Step 4.* The outbox writes its row in the transaction of the change, and that promise is the whole
point of it. Where a driver cannot give it, the outbox refuses to start there and does not weaken it.

**Step 1 done on 2026-12-27.** Real code ran on drizzle-orm 1.0.0-rc.6: Drizzle's drivers, a copy of `src/` changed for
SQLite, and this repository's own tests against that copy. Databases: `node:sqlite` of Node 26.15 (SQLite 3.54), in
memory and in a file; `@libsql/client` 0.18 (SQLite 3.45), in memory and in a file; D1 on the local workerd of wrangler;
and Bun 1.5. The scripts are not in the repository. `@libsql/client` is a new dev dependency, for the tests of step 2.
**Not tried:** a real D1, SQLite in a Durable Object, and speed (another measurement ran on the computer, so the times
here are only orders of size). libSQL over HTTP and Node 22 were tried in step 2.

*Transactions, which decide the design:*

| Driver | Drizzle's own `transaction()` | A statement from outside while one is open |
| --- | --- | --- |
| `node:sqlite`, `bun:sqlite` | **does not hold an `async` function.** The log is `begin`, `commit`, and then the insert. A function that wrote and then threw left its row, in both | is inside the transaction, for there is one connection: it is told "stored" and a rollback takes it away |
| libSQL, a file | works, with savepoints | a read sees the state before; a write and a second transaction are refused with `SQLITE_BUSY`: of ten at once one got through |
| libSQL, in memory | works | all are refused, with `TRANSACTION_ACTIVE` |
| D1 | refused: "please use the state.storage.transaction()" for `begin`, `savepoint` and `exec` | - ; `batch()` is all or nothing |

- **Waiting in the driver does not help inside one process.** With a `timeout` the driver waits synchronously, so the
  transaction it waits for cannot go on: a 5 ms timer fired after 390 ms, and then came the same refusal.
- **After a refusal libSQL's client keeps a broken connection**, until the garbage collector comes by. After writes that
  were refused beside a transaction, 18 of 20 later writes failed with nothing else open. Without WAL a
  refused write and then a read made the `commit` of the *open* transaction fail. `client.reconnect()` after a refusal
  cleared it, 3 times out of 3.
- **A transaction that reads first and writes later** (`deferred`, SQLite's default) is refused at once when someone else
  wrote in between (517, `SQLITE_BUSY_SNAPSHOT`), whatever the timeout is. One that begins `immediate` never is.
- **Savepoints** nest as in PostgreSQL. Two at once undo each other's work as there, so the checks of `savepoint()` stay.
- **Between two processes** on one file `immediate` transactions lost no update. While the driver waited, one process
  stood still for 1.7 s, and in another run 1 of about 1,100 failed. With `timeout: 0` and the waiting done by Hino,
  asynchronously, the longest pause was 38 ms.

*What the repository needs.* With only `getTableConfig` of `sqlite-core` in place of PostgreSQL's, everything worked on
`node:sqlite`, libSQL and D1 except: `transaction()` as above, `count(where)` (`::int`), `updateMany` and `deleteMany`
(a write inside `with`), `{ lock }` (no `for update`) and `checkHealth()` (no `execute`). With those changed and the
queue below, 52 of the 64 tests of `repository.test.ts` and `additions.test.ts` passed on `node:sqlite`, and the 8 of
`outlived.test.ts` on `node:sqlite` and libSQL, each in memory and in a file. The 12: four need `databaseErrors()` for
SQLite or a parameter that PostgreSQL refuses; seven are about PostgreSQL itself or the trial's setup (isolation levels,
microseconds, `int4`, PGlite, a class name); and one is a difference to document: **SQLite sorts `NULL` first,
PostgreSQL last.**

*Values.* A `timestamp_ms` column with the default `(unixepoch('subsec') * 1000)` holds whole milliseconds (200,000
tried), so a cursor needs no text for it. `sql<number>` is a `bigint` on Drizzle's `node:sqlite` driver, which
`JSON.stringify` refuses. SQLite refuses hardly any parameter: an id of 2^40 is a 404 and no 400. libSQL's client cuts a
text at NUL when it reads.

*Codes.* `node:sqlite` has `code: 'ERR_SQLITE_ERROR'` for everything and the number in `errcode`; libSQL has the number in
`rawCode` and the name in `extendedCode`; D1 has only the message. Unique 2067, primary key 1555, foreign key 787, check 275,
not null 1299, busy 5 and 517. A unique violation names its columns (`users.email`) or an index on an expression
(`index 'users_lower'`), a check its name, and a foreign key **nothing**.

*The outbox* was moved to SQLite in the copy. 75 of the 80 tests of `outbox.test.ts` and `given-up.test.ts` passed;
three of the five others have PostgreSQL's SQL in the test, one replaces a method of PGlite, one asks for the code
`42P01`. Rows are claimed with one `update ... where id in (...) returning`, which needs no `skip locked`, for there is
one writer at a time. It reads both halves from the index (`explain query plan`) and took 1 ms among 200,000 rows. Two
processes sent 3,000 messages, each once.

*Decided, for the next steps:*

- **D1 is left out**, by the rule above: it cannot keep `transaction()`, nor `afterCommit()` and the outbox, which rest
  on it. All other methods worked, so a repository without `transaction()` is possible there. It is not built, because a
  service would work or fail by its database. `defineDatabase` refuses a D1 database when it connects, and says why: the
  types take it. D1 stays with Drizzle itself and its `batch()`. For SQLite on Workers there is libSQL over HTTP.
  Drizzle's refusal names `state.storage.transaction()`, which is SQLite in a Durable Object: another database, and not
  tried.
- **A second entry, `hinojs/drizzle/sqlite`**, over the same code. The repository differs in six places, which become a
  small object for each database; the types (`Db`, the table, the options) differ everywhere, and PostgreSQL's stay as
  they are. The types of the second entry were tried: `with`, `columns`, filters and errors for wrong names work.
- **One connection and one queue**, first come, first served. A transaction has the database to itself, and every
  statement from outside waits, reads too, as in PGlite. 200 transactions at once that read, waited and wrote lost no
  update, on each driver. The cost: a transaction that waits for something slow holds up every request, so the guide
  says to keep that outside. Reads past an open transaction, on a second connection, come only when an application needs
  them.
- **`root` inside `transaction()` throws**, since it would wait for its own transaction for ever. On PostgreSQL it is
  another connection.
- **`node:sqlite` goes through a function of Hino's**, `nodeSqlite({ path, relations })`, made of
  `drizzle-orm/sqlite-proxy` and `node:sqlite`. Every query is then a promise that can wait, and the types are those of
  libSQL. It turns WAL on, gives safe integers as numbers, and leaves the waiting for another process to the queue. A
  database of Drizzle's synchronous drivers is refused, by the types and when it connects. Bun needs nothing of its own:
  it has `node:sqlite`, and the queue's trial passed there.
- **libSQL is Drizzle's own driver.** For a file or memory (`client.protocol === 'file'`) the queue goes in front of the
  client, and WAL is turned on. `reconnect()` follows a refusal, for a file only (point 3 below). Over HTTP there is no
  queue. For a file, the guide names `nodeSqlite` first.
- **Every transaction begins `immediate`**, with no option for it. So `{ lock }` is a plain read inside a transaction, where
  nobody else can write, and still throws outside one. `retry` stays and covers the busy codes.

*Settled after the review of step 1*, each with a script or a test:

1. **Every statement and every transaction holds the queue alone.** There are no passes to count. When the driver says
   busy, the turn is given back, Hino waits 1 to 50 ms without blocking, and asks again at the end of the queue. A
   transaction is repeated so only while its function has not begun. `executeMultiple()` of a libSQL client is never
   repeated: it stores each statement by itself, so a second run would store the first ones again. It is a
   `DatabaseBusyError` that says a part may be stored. So is `sync()`, for what half a sync leaves is not known.
2. **Nobody waits for ever.** `wait` of `defineDatabase()`, 10 seconds by default, covers the queue and the busy file
   together. Then it is a `DatabaseBusyError`, a 503, and nothing was done. `retry` does not wait a second time. A
   transaction that has the database for half as long is a warning in the log. `checkHealth()` never waits for a
   transaction: it takes the queue at once when it is free, and otherwise asks nothing. It says up
   while a transaction is within the limit, and down once one is over it, for then every query is refused. At shutdown
   those who wait are refused at once. `root` where the context was lost waits until the limit, and its transaction is
   rolled back.
3. **Why `reconnect()`:** a prepared statement that libSQL's native driver refused is not reset. It lives until the
   garbage collector comes, and keeps its old snapshot, so later writes on that connection are 517. With `exec()` this
   did not happen, but the client prepares everything. `reconnect()` closes all connections of the client: an open
   transaction loses its writes, loudly, and a database in memory loses its tables. So it is called for a file only,
   after a busy code only, and while the queue is held, when there is no transaction. The client's methods that are
   wrapped are checked by name; the peer range is `>=0.18.0`.
4. **`synchronous` stays `full`** in `nodeSqlite`. With `normal` a power cut can undo a transaction whose message was
   sent. The answer of `pragma journal_mode = wal` is checked, on both drivers; `wal: false` of `nodeSqlite` is for a
   file system without it.
5. **`nodeSqlite` has an entry of its own, `hinojs/drizzle/node-sqlite`.** `hinojs/drizzle/sqlite` imports no driver.
   The repository on libSQL ran on Node 22.12, which has no `node:sqlite` without a flag, and on workerd. A test reads
   the imports of each entry. `memoryDatabase()` for SQLite goes into `hinojs/drizzle/node-sqlite`, for it needs that
   module.
6. **libSQL over HTTP was tried**, with `libsql-server` (SQLite 3.47) in Docker, from Node and from a Worker on the
   local workerd: transactions, savepoints, rollback and one connection for each request work, and the 56 shared tests
   of the repository passed. What differs:
   - An error has **only the name of the primary code** (`SQLITE_CONSTRAINT`, `SQLITE_BUSY`) and SQLite's message. No
     `rawCode`.
   - The server drops a transaction in which nothing was sent for about 10 seconds (`STREAM_EXPIRED`), and one that
     others wait for after about 5 (`TRANSACTION_TIMEOUT`). Nothing of it is stored. Both are a 503.
   - Reads go on beside a transaction and see the state before it. Writes wait on the server. 30 transactions at once
     all came through, but took 4 seconds in one run and 46 in another. It is not for many writers.
   - D1 is refused there too, tried with the D1 of workerd, and so are the synchronous drivers, at the first query of a
     request.

*Also from that review:*

- **Codes** are read by the primary one, `code & 0xff`: 5 and 6 with all their kinds are a 503 (done in step 2). For
  step 3: unique (2067, 1555, 2579) and foreign key (787) are a 409, a check (275) only when it is named, and every
  other constraint (not null, trigger, datatype) stays a 500, as on PostgreSQL. Over HTTP the kind is read from the
  message (`UNIQUE constraint failed: ...`).
- **The keys of `databaseErrors()` in step 3 are the names of Drizzle's constraints**, `users_email_unique`, as on
  PostgreSQL. SQLite's message has the columns, and `getTableConfig` gives the name for them: unique columns,
  `unique()`, unique indexes and the primary key were tried. A check and an index on an expression are named by SQLite
  itself. A foreign key cannot be named, and the types should say so.
- **After each transaction** `node:sqlite` is asked whether one is still open: it is rolled back, and if that fails the
  connection is closed with an error in the log. libSQL's client does that itself when a connection comes back to it.
  When SQLite ends a transaction by itself (`raise(rollback)`, a full disk), the statements after it fail and are not
  stored alone.
- **An integer above 2^53** in a column of numbers is a `RangeError` on both drivers; `sql` on `node:sqlite` gives a
  `bigint`. **Not solved:** inside `with` Drizzle reads JSON, and such a number is rounded without an error, on both
  drivers. The guide has to say it.
- `behavior` cannot be given: every transaction is `immediate`. One queue for each client, also for two `Database`s on
  one client. `transaction()` of the libSQL client itself is refused, for it would be beside the queue.

**Step 2 built on 2026-12-27**, not yet reviewed. `src/drizzle/core.ts` has the repository for both, `types.ts` its
types, `index.ts` PostgreSQL's part with the same exports as before, `sqlite.ts` and `node-sqlite.ts` the two new
entries, `gate.ts` the queue and `sqlite-codes.ts` the codes. **`nodeSqlite` needs Node 22.16**, 24 or Bun, and says so
on an older one: 22.13 to 22.15 have a `node:sqlite` without `isTransaction` and `setReturnArrays`. libSQL runs from
22.12. The tests of the repository run on five databases: `on-*.test.ts` import them for `node:sqlite` and libSQL, in
memory and in a file. Of 64 tests 8 are skipped on SQLite: three are PostgreSQL's own, one is about its parameters, and
four wait for step 3. Four others have a line that differs, such as where NULL sorts. `sqlite.test.ts` has the queue,
other processes on the file, and what is refused. Not tried: an embedded replica of libSQL, `hinojs/drizzle/node-sqlite`
on Deno, a file on a network, and a real power cut.

**Step 3 built on 2026-12-27**, not yet reviewed. `databaseErrors()` of `sqlite.ts` reads the codes with
`failedConstraint()` of `sqlite-codes.ts`, and `memoryDatabase()` is in `node-sqlite.ts`. The tests of the repository that
waited for this run: 4 of 64 are still skipped on SQLite. Found while building:

- **`on delete restrict` is code 1811**, a trigger's, with the message `FOREIGN KEY constraint failed`. It is a 409 like
  787. Any other 1811 stays a 500.
- **The names are not all in the table config.** Drizzle Kit writes a primary key of several columns as `memberships_pk`,
  and `getName()` says `memberships_user_id_org_slug_pk`: both are keys. A column with `.unique()` without a name is
  written without one, and its key is `users_email_unique`.
- The tables are those of the relations of every `defineDatabase()` of the process. A constraint of another table, or an
  index with `desc()`, has no name here: it is the plain 409.
- `databaseErrors()` refuses a key that ends in `_fk` or `_fkey` by its type.
- Not tried against `libsql-server`: the message of a constraint over HTTP. The test makes the error that step 1 saw.

**Step 4 built on 2026-12-27**, not yet reviewed. `relay.ts` is the same for both databases, and what differs is SQL
in `postgres.ts` and `sqlite.ts` of `src/outbox`. There is no new entry: the schema of the application has
`sqliteOutboxTable()` of `hinojs/outbox` in place of `outboxTable()`, and the plugin is the same `outbox()`. A table
of the other database is refused by the types and at the start. All 80 tests of `outbox.test.ts` and
`given-up.test.ts` pass on `node:sqlite` in memory and on libSQL in a file, and `test/outbox/sqlite.test.ts` has what
is SQLite's own.

- **`autoincrement` is read from `sqlite_master`** when the app starts, and before each first look of a relay: the app
  does not start, and `flush()` rejects. A table that is not there yet is asked about again before a message is taken.
- **A sent message is deleted by its id and its `message_id`**, and so are the other writes of the relay.
  `autoincrement` is not enough alone: a migration that makes the table anew counts from the ids that are in it, so an
  outbox that was empty begins at 1 again, while a relay may still have the old message 1.
- **Two processes on one file**: 300 messages were each sent once. With a queue that fails each tenth time and a
  process that is killed, every committed message was sent and none that was rolled back. Deleting before the sending,
  leaving out the claim, the check or the `message_id` each made a test fail.

*For the guide:* a message is sent **at least once**, and a consumer has to know its id, as on PostgreSQL. What SQLite
adds:

- A relay's queries wait in the queue like all others. A claim lasts 60 seconds, and while a listener runs it is made
  longer every 5. While a transaction has the file, nobody can take a message, for that is a write too. But **a
  transaction that lasts for about 50 seconds or more keeps the relay from making a claim longer, or from deleting
  what it has sent**. When it ends, another process may be first and send those messages again, with the same ids. One
  process alone does not: it knows what it has taken. After `wait` the relay's query is refused, which is a line in
  the log, and it tries again within 5 seconds.
- `synchronous` is `full` on both drivers: with `normal` a power cut could undo a commit whose message was sent. Who
  sets it otherwise on the connection gives that up.
- The times are those of the computer's clock, which `unixepoch()` reads: processes on one file have the same one.
- On Workers, over HTTP, messages are written and `flush()` in a `@Cron()` job sends them. The outbox tests pass
  against `libsql-server` 0.24.33 with its data in memory (`test/outbox/on-libsql-server.test.ts`, with `LIBSQL_URL`),
  and three processes on it sent each message once. On Docker's disk under Windows a write took 0.2 s to some
  seconds, and tests ran out of time. The server has `synchronous` at `normal` and refuses to change it: the guide
  names what a power cut can undo.

*Changed by step 2:* `memoryDatabase()` of step 3 is `nodeSqlite` in memory with the migrator of `drizzle-orm/node-sqlite`
on the same connection, which was tried. In step 4 the table's id **has to be `autoIncrement`**: without it SQLite gave
the id of a deleted row to the next one, and a relay that reports late would delete a message that was never sent. **The
outbox checks this when it starts**, in the table that is in the database, and refuses to start without it. "Never" is
8640000000000000, the last date of JavaScript, and `power()` is not used, which D1 does not have. Step 5 has no example
on D1; `docs/cloudflare.md` says why, and shows libSQL over HTTP. It also takes the lines for SQLite out of
`test/examples-cover.test.ts`.

**Step 5 built on 2026-12-27**, not yet reviewed. SQLite is a section of `docs/repositories.md` and of `docs/outbox.md`,
with lines in `cloudflare.md`, `runtimes.md`, `comparison.md`, `database.md`, `concurrency.md` and the README, and
`examples/sqlite` is an app on `node:sqlite`. From the review of step 3: a loosely typed map of `databaseErrors()` and the
`changes` of `memoryDatabase()` are said in their doc comments and the guide, and a name with its kind that a server sends
as `code` (`SQLITE_CONSTRAINT_UNIQUE`, `SQLITE_BUSY_SNAPSHOT`, `SQLITE_LOCKED_SHAREDCACHE`) is read by its prefix.
`pnpm check:runtimes` runs `nodeSqlite` with a transaction, a rollback, a repository and the health check, and passed on
Node 24, Bun 1.5.0 and Deno 2.9.10. `pnpm check:migrations` was not run.

Not planned: MySQL. It has no `returning`, so the repository would need a second query for each write,
and no application asked. It stays under "Still not planned".

*Done when* the repository's and the outbox's tests pass on PostgreSQL and on SQLite (`node:sqlite` and libSQL) in CI,
and `docs/cloudflare.md` says why D1 is not there.

**M44. The core of `hinojs/graphql`.** Added on 2026-12-26. An endpoint for GraphQL that is safe as it
comes, in place of `@hono/graphql-server` and the 60 lines that `docs/graphql.md` has an application
write around it. It calls `graphql` itself, which is about as much code as the middleware (some 100
lines over `parse`, `validate` and `execute`), and that is the only way to be rid of the two things
that no code around the middleware changes: a field that is not nullable and fails is a `500`, and
refused queries go to `console.error`. `graphql` is an optional peer dependency. Nothing in the entry
is only on Node.

What the trial of 2026-12-26 found is the list of what it must do, and `examples/graphql` has each as
code with a test already:

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | the interface: a plugin or a helper for `mount`, and what a resolver gets | Design: Fable | Opus, high |
| 2 | the request: `POST` and JSON only, a body limit, the status of each kind of answer | Opus, medium | Fable, high |
| 3 | errors: logged with Hino's logger, hidden from the client, Hino's exceptions with a code | Opus, medium | Fable, high |
| 4 | limits: depth by default, introspection off in production, rules of the application's own | Opus, medium | Fable, high |
| 5 | the guide rewritten, the example moved onto the entry, the lines of `docs/comparison.md` | Sonnet, medium | Opus, medium |

*Step 1, to settle.* Whether it is a plugin, which could add the endpoint to `app.routes()` and to the
boot checks, or a function that returns a router for `mount`, which needs nothing new in the core.
The second is tried first. Resolvers stay what they are in the example: an injectable class whose
methods get the arguments and the Hono context. The schema is GraphQL's own (`buildSchema` or a
`GraphQLSchema` of any library), and the entry does not change the one it is given, as `hideErrors`
of the example does.

*Step 2.* A query in the URL is not taken, nor a form, which another site can post with the user's
cookies. The answer follows the GraphQL over HTTP specification for `application/json`: `200` with
`errors` once the query ran, also when `data` is null, and `400` for a query that is refused before
it runs. The specification is read first, and the version is named in the guide.

*Step 3.* One of Hino's exceptions below `500` keeps its message and gets `extensions.code` and
`extensions.status`; `mapError` of the app is asked for the application's own error classes;
everything else is logged with the request's logger and answered as "Internal error". With
`hinojs/otel` on, the operation's name is on the span of the request.

*Step 4.* `depthLimit` of the example with a default, and `validationRules` for more. Depth is not
cost, and the guide keeps saying so. The rate limit (M27) covers the endpoint as it covers any
mounted router. With introspection off in production, a tool that makes types for a client from the
schema (GraphQL Code Generator, `gql.tada`) reads it from a file or from a server in development,
and the guide says so in a sentence.

Not in the core, and in M45 since later on the same day: resolvers as decorated classes with guards
on a field, subscriptions, batching for each request, the cost of a query, GraphiQL, and a schema
made from Hino's contracts.

*Done when* the example passes its tests on the entry without code of its own for errors, forms and
limits, the two faults above have a test each, and the guide shows `hinojs/graphql` first and
`@hono/graphql-server` as the other way.

**Done on 2026-12-27, as 0.51.0.** It was written while measurements kept the computer quiet, and run
afterwards. The design is in `docs-design-graphql.md`.

Step 1 settled: `graphql()` is a plugin whose only content is one entry in `mount`. That needs nothing new in
the core, and M45 can add to it without a change in how an application writes the endpoint. A resolver gets
`(args, c, info)`, and the schema that is given stays as it is: `execute` gets a `fieldResolver` that looks in a
table made at boot.

What differs from the plan or the design, and why:

- **Introspection is off everywhere** unless `introspection: true`, not only in production. The core does not
  know what production is, a Worker has no `NODE_ENV`, and a missing variable would open the schema.
- **The depth rule measures each fragment once.** The rule of the example followed every spread again, so 60
  fragments that spread one another twice were 2^60 steps, within every other limit.
- **An error with a list in `path`** is passed on by `graphql` as if it were its own, with its message and
  without `originalError`. The design sends what has no `originalError` as it is, which would show such a
  message to the client. Whatever is not a `GraphQLError` is hidden.
- **The body limit is Hino's own** (`bodyLimited`, as `hinojs/brace-auth` uses it) and not Hono's: it also counts
  a body that a middleware has replaced or unpacked.
- **Ten lines for a request** are counted by a logger in between, warnings too, and not by giving
  `_resolveError` a silent logger from the eleventh error on: an error below 500 writes no line, and must not
  use one up.
- **A field of `Subscription`** needs a `subscribe` in the schema or a method, and not a `resolve`: `resolve`
  there only shapes an event. Its method is not in the table, since M45 gives it to `subscribeFieldResolver`.
- **A `GraphQLError` is for the client only when the application threw it.** GraphQL throws the same class for a
  value that a scalar or an enum cannot write, with the value in the message. What resolvers throw is noted
  where they are called. A schema with functions of its own (`resolve`, `isTypeOf`, `resolveType`) is copied at
  boot, and the functions of the copy are wrapped, so the one that was given stays as it is. The copy keeps the
  order of the schema: the second review found that `lexicographicSortSchema`, used at first, sorts the types of
  a union and so changes which `isTypeOf` wins. For that the `fieldResolver` is always there, also with an empty
  table.
- **`maxRootFields`, 10 by default**, with the code `TOO_MANY_FIELDS`: aliases put many sign-ins into one request
  of the rate limit.
- **The error of an application's scalar** for a value of the client is a `warn` in the log, and its message is
  cut from the answer.
- **A query text over 8 KiB is not cached**, and `graphql` before 16.15 stops the boot.
- **The statuses are those of the GraphQL over HTTP draft** (https://http-spec.graphql.org/draft/, read on
  2026-12-27 through a summary): `400` for what cannot be read, `422` for a request that can be read and is wrong,
  for both media types. The design had `400` for both kinds. One recommendation is not followed: `294` when `data`
  comes with `errors`. The number is not registered, so the answer stays `200`.
- **No `WeakMap<App, ...>`:** M44 keeps nothing about an app outside of its router.
- **One more file**, `src/graphql/table.ts`, for the checks at boot and the table.
- **The peer range is `^16.15.0`**, the version whose sources were read. The first 16 with `maxTokens` and
  `hideSuggestions` could not be looked up; an older one would ignore them without a word. Lower it when the
  changelog of `graphql` was read.
- **`@hono/graphql-server` stays a development dependency:** the guide shows it as the other way, and
  `check:guides` compiles that block.

Still open:

- The names `graphql.operation.name` and `graphql.operation.type` are those of OpenTelemetry's conventions, where
  they are in development and may still change.
- A mistake of the client that GraphQL finds only while the query runs, such as `null` in a variable with a
  default for an argument that is not nullable, was an internal error of that field. Since part 5 of M45 it is
  `BAD_REQUEST`, and not logged.
- `hinojs/graphql` works on `workerd`. It has a check in `test/runtimes/features.ts` for Bun and Deno, which CI
  runs.
- A mounted router without a guard and without middleware never ended its request scope. Fixed in 0.52.0.

**M45. `hinojs/graphql` past its core.** Added on 2026-12-26: the six things that M44 left out, and
two added later on the same day: types for the front end, and a whole project as an example. Each
part is a release of its own and none holds up another, except where the order below says so. All of
it is after M44, and what M44 settles in its step 1 (a plugin or a router for `mount`) decides how
much of part 4 needs the core. Nothing here was tried: what is said about `graphql`, GraphiQL and the
`graphql-ws` and `graphql-sse` protocols is from memory and is checked against their documentation
first.

| Part | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | GraphiQL, the page to try queries in | Sonnet, medium | Opus, medium |
| 2 | batching for each request (DataLoader) | Sonnet, high | Opus, medium |
| 3 | the cost of a query | Opus, medium | Fable, high |
| 4 | resolvers as decorated classes, and guards on a field | Design: Fable. Build: Opus, high | Fable, high |
| 5 | subscriptions | Design: Fable. Build: Opus, high | Fable, high |
| 6 | a schema made from Hino's contracts | Trial: Fable, high | Fable, high |
| 7 | types for the front end: a file from the schema, and typed queries in `hinojs/client` | Design: Fable. Build: Opus, high | Fable, high |
| 8 | a whole project as an example, with a front end, that uses every part | Opus, medium | Fable, high |

*Order.* 1, 2 and 3 are small and separate, and come in that order of size. 4 before 5: a
subscription is a field, so it gets its guards the way part 4 decides. 6 starts with a trial that may
end it. 7 is after 4, when the shape of the schema and the codes of the errors are settled, and does
not wait for 5 or 6; subscriptions get their types when both are there. 8 grows with the
parts: it is begun with M44 and each part adds its piece to it, so that no part is released without
an application that uses it.

*Part 1, GraphiQL.* An option that answers a `GET` of a browser with the page, as `ui` of
`hinojs/openapi` does for Swagger UI, and by the same rules: one fixed version from jsDelivr with an
`integrity`, or the application's own files for a strict `Content-Security-Policy`. Off unless it is
asked for, and refused in production unless that is asked for too, since it comes with introspection.
The page sends the token or the cookie that the guards of the endpoint need; how is in the guide.

*Part 2, batching.* A query for 50 books and the author of each asks the database 51 times unless the
50 are collected and asked for at once. To build: a loader that is one for each request, collects
the keys of one tick, calls a function of the application once with all of them, and gives each
caller its own row or its own error. To settle: whether it is Hino's own, some 80 lines with no
dependency, or the `dataloader` package as an optional peer; and where it lives, which is probably a
provider with `Scope.REQUEST`, so that nothing is kept from one user for the next. The guide gets a
section on the problem itself, with the number of queries before and after from the example.

**Done on 2026-12-27, as 0.52.0.** It was written while measurements ran on the computer and checked
afterwards. Decided, each with its reason:

- Hino's own `Loader<K, V>`, an abstract class with `load(keys)`, which returns a map. No `dataloader`: it
  would be an optional peer for little code, and the loader has to end with the request anyway. A map,
  because the commonest mistake with DataLoader is an array that is shorter or in another order.
- In an entry of its own, `hinojs/loader`, and not in `hinojs/graphql` as the design of M44 and M45 had it: any
  service that reads one by one can use it, without `graphql` installed. Its guide is `docs/batching.md`
  and its example `examples/batching`, which counts 51 calls and 2. `docs/graphql.md` links to the guide.
- The end of the turn is `setImmediate`, else `setTimeout(run, 0)`, and not `process.nextTick` as in the
  design. On Cloudflare Workers with `nodejs_compat`, `unenv` makes `nextTick` a `queueMicrotask`, which runs
  before callers a few awaits behind have asked. Nothing would fail, there would only be more calls.
- The constructor asks for `CONTEXT`, so the container itself refuses a loader that is a singleton, with its
  usual message. No plugin has to check. A transient one is refused too, since each who injects it would have
  another and nothing would be collected. The injection context now says the scope of what is being
  created, so this also sees a scope that `{ provide, useClass, scope }` gives.
- A batch that fails is forgotten, so a later `get()` tries again. An `Error` for one key is kept. A rejected
  row that nobody awaits does not end the process.
- After the end of the request `get()` rejects, and so does what still waits. A request-scoped
  object beside the loaders ends them, so a subclass can have an `onRequestEnd` without `super`. A `load()`
  that fails after the end is logged, since nobody waits for it.
- No `prime()` and no function for the key, as `dataloader` has: nothing has asked for them.
- A batch runs in the async context of whoever asked first, and so in that caller's transaction or in none.
  The guide says to read without a loader inside a transaction.

The gap that the design suspected is real: with no middleware and no guard in front of a mounted
router, `guarding()` in `src/app.ts` gave no handler, and nothing ended the request scope. It is not only
`public: true`, but any mount of an app without guards. For a loader it matters little, since its rows go
with the context, but a connection given back in `onRequestEnd` would have leaked. Fixed where the
router is mounted, with one handler that only ends the scope. A route that is put on `app.hono` by hand
is still outside, as the guide on dependency injection says.

To measure: that handler is on `<path of the mount>/*`, so in an app without middleware it also runs for
controller routes under the same prefix, one more handler and promise for each request. Measure it with
`pnpm bench:frameworks`. If it shows, wrap only the router's own handlers.

*Part 3, cost.* The depth limit of M44 lets a flat query for a million rows through. A validation
rule adds up a query before it runs: a weight for each field, one by default, multiplied by the size
of each list on the way down. The size comes from an argument such as `first`, which then has a
largest value, or from a number that the schema gives for the field. Over the limit of the endpoint
the query is refused with a `400` that names its cost and the limit. To settle: where the weights
are written, a directive in the schema or a table beside it, and whether the cost of an answered
query is given to the rate limit (M27), so that a caller pays by cost and not by request. Checked
against a library that does this already before anything is written.

*Part 1 is done, on 2026-12-27, as 0.53.0.* It is
`src/graphql/page.ts` with `test/graphql/page.test.ts`, and the options `ui`, `uiAssets` and `uiInProduction`.

- **GraphiQL 4.1.2 and React 18.3.1, not the current GraphiQL 6.1.2.** Looked up on 2026-12-27 in the npm registry
  and in the CDN example of GraphiQL
  (https://raw.githubusercontent.com/graphql/graphiql/main/examples/graphiql-cdn/index.html). That example loads
  modules of 6.1.1 that esm.sh builds, through an import map with `integrity`. The two of them that were fetched
  (`react@19.3.1` and `graphiql@6.1.1?standalone`) are two or three lines that import the real file from another URL,
  which has no `integrity` in the map, so the browser would not check the code that runs. 4.1.2 (2025-06-06) is the
  last release of GraphiQL 4, whose package has one file for a script tag; the packages of 5.2.2 and 6.1.2 have none.
  Its README calls that build deprecated. React 19 has no such file either, and GraphiQL 4 takes 18.
- The files, with the hashes in `page.ts` computed from what jsDelivr sent; unpkg sent the same bytes:
  `graphiql@4.1.2/graphiql.min.js` (1066442 bytes) and `graphiql.min.css` (418449),
  `react@18.3.1/umd/react.production.min.js` (10751), `react-dom@18.3.1/umd/react-dom.production.min.js` (131835).
- **The page has a fetcher of its own**, of a few lines, and not `GraphiQL.createFetcher`: that one is made for
  subscriptions and parts of answers, which the endpoint does not have.
- A page on the path of the endpoint, or under it, stops the boot: the guards of the endpoint would answer.
  So does one behind other guards, of a mounted router or of `guardUnknownPaths`, whose paths the app keeps in
  `_guardedPlaces` for it (found by the review).
- **The stop in production is a second check and no guarantee**: many places have no `NODE_ENV`. The guide says so.
- **Seen in a browser**, on the example: the page draws, a query is answered with the token typed under "Headers",
  and the schema is read with it after "Re-fetch GraphQL schema". The page under a strict `Content-Security-Policy`
  was not tried. Look at GraphiQL 6 again when it can be loaded as files that are checked.

*Part 3 is done, on 2026-12-27, as 0.53.0.* It is
`src/graphql/cost.ts` with `test/graphql/cost.test.ts`, and the option `cost`. To settle was: the weights are in a table beside the schema, and
the cost is not given to the rate limit, which has no call to charge more than one. Compared first with
`graphql-query-complexity` (https://github.com/slicknode/graphql-query-complexity, `src/QueryComplexity.ts` on
`master`) and with IBM's cost directives
(https://github.com/IBM/graphql-specs, `docs/cost-spec.html`), both read on 2026-12-27. What came from them, or
differs from the design:

- **`list`**, which is `sizedFields` of IBM: `first` is an argument of the field that returns a page, and the list is
  in the page. Without it no list by cursor could have its size from the query.
- **Several arguments in `size`**, and the largest counts, as IBM says for `first` and `last`.
- `@skip` and `@include` are followed with the variables, and of an interface or a union the most expensive type
  counts, as in both. As IBM has it, a weight is not written on a field of an interface. The library adds up a
  fragment at every spread and stops at a number of nodes; here each set of fields is added up once for a type.
- **An item costs 1 at least**, and a page at least its size. By the design `books(first: 1000000) { __typename }`
  cost 1.
- **A negative size is refused**, and so is a missing one: a negative limit is none at all for some databases.
- **The status is `422`** and not `400` as above: M44 settled that for a query that can be read and is refused.
- Weights on arguments and types, and sizes in input objects, are left out: a number is the way there.
- A field that two fragments ask for counts twice, as in the library. The cost is then too high.
- **A list of plain values needs a size when its field has an `Int` argument** (found by the review): `tags(first: 1000000)`
  cost 1. Without such an argument it costs its weight, or most schemas would not boot; the guide says so.
- A refusal does not name an argument that the caller did not write, since the schema may be closed.
- With `cost` on, the variables are read twice, once more by `execute`. The extra reading of three takes about
  2 µs, where running a query of 20 rows without a database takes 38 µs.

*Part 4, decorated resolvers and guards on a field.* The largest part. Today a resolver is a method
of an injectable class, and guards decide for the endpoint as a whole; a field that not everybody
may ask for checks in its own code. This part gives a field what a route has:

- `@Resolver()` on a class, and `@Query()`, `@Mutation()` and a decorator for a field of another type
  on its methods, with standard decorators and no parameter decorators, as everywhere in Hino. Nest's
  names are kept where the meaning is the same;
- `@UseGuards()`, `@Roles()`, `@Public()` and the metadata of the application's own on a resolver
  class or one field. A guard gets an `ExecutionContext` that says which field it runs for, and
  `context.c` is the request, so a guard written for a route works unchanged where it only reads the
  request;
- `requireGuards` covers fields: a field of `Query` or `Mutation` without a guard and without
  `@Public()` stops the boot, and a table like `app.routes()` lists the fields with their guards;
- a refusal is an error of that field, with `UNAUTHENTICATED` or `FORBIDDEN`, and the other fields of
  the query are answered.

To settle in the design, before any code: whether the schema stays the text of M44 and the classes
only attach resolvers to it (small, and the schema stays GraphQL's own), or the classes also make the
schema (what Nest calls code first, which needs a type for every argument and result and is most of
a library). The first is planned; the second belongs to part 6 or is not built. Also: the cost of a
guard that runs for each of 1,000 rows, which is why a guard on a field of a list's items is either
refused at boot or run once for the field and not for each row; `@Use()`, `@RateLimit()` and
`@Idempotent()` on a field, each allowed, or refused at boot with the reason, and none ignored; and
the permissions of M36 for a field.

*Part 4 is done, on 2026-12-27, as 0.55.0*, together with part 5, which builds on it. The design is
`docs-design-graphql-fields.md`, with the reason for each decision; its last section says what the build
changed. The code is `src/graphql/decorators.ts` and `src/graphql/fields.ts`, with
`test/graphql/resolvers.test.ts` and `test/graphql/field-guards.test.ts`. Settled:

- The classes only answer a schema that stays GraphQL's own. The field of another type is `@ResolveField()`.
- A guard runs once for a request and a field, for 1,000 rows and for every alias, and gets no arguments.
- `fieldGuards` are the guards of all root fields, for an endpoint that is `public: true` because of a `login`.
  The guards of the app are not copied to fields.
- `@Use()`, `@RateLimit()`, `@Idempotent()`, `@BodyLimit()` and a webhook's signature stop the boot, each with the
  reason. `@Permission()` works as it is.
- The guards and the metadata of a field are computed by `accessOf` in `src/http/router.ts`, the code that a
  route uses, so the two cannot differ.
- With `requireGuards`, the fields of a `public: true` endpoint are checked once a class has `@Resolver()`. An
  endpoint of 0.53 with `public: true` and plain classes starts as before.

*Part 5, subscriptions.* A subscription is a field that answers many times. Two ways to carry it, and
the design chooses one to build first:

- over `@Sse()`: one direction, plain HTTP, the guards and the shutdown of M10 as they are, and it
  works on Workers once M40 has streams. The `graphql-sse` protocol says how a client asks;
- over `hinojs/ws` (M33): the `graphql-ws` protocol on a socket, with its own messages for the start,
  the end and an error of each subscription. More to write, and on Cloudflare it waits for step 4 of
  M40.

The stream way is tried first, since it adds the least. In both, a resolver returns an async
iterator; an application gets one from `hinojs/events` or from an `EventLog`, and with several
instances from what M17 and M33 already carry between them. To settle: guards at the start and what
happens when a session ends meanwhile, as M33 settled for sockets; the limits on subscriptions for
each connection and each user; what a client that reconnects has missed; and the end of every
iterator at shutdown.

*Part 5 is done, on 2026-12-27, as 0.55.0*: built, reviewed, and seen in a browser in GraphiQL. The design is
`docs-design-graphql-subscriptions.md`, with the reason for each decision; its last section says what the build
changed. The code is `src/graphql/subscriptions.ts`, with `test/graphql/subscriptions.test.ts`. Settled:

- Server-sent events on the endpoint itself, in the distinct connections mode of `graphql-sse`, off by default.
  Not built: `graphql-ws`, the single connection mode, `GET`, replay.
- `@Sse()` and a subscription share one loop, `openEventStream` in `src/http/sse.ts`.
- What a method yields is the value of the field. Guards run once, at the start.
- Rights that are withdrawn: `maxAge` and `Subscriptions.disconnect(caller)`, which cut without `complete`, so that
  the client comes again and the guards see it. `caller` is asked after the guards of the field, since with
  `public: true` they are what finds the user.
- A `Loader` forgets its rows between two events.

Still to do: look at the GraphiQL page with a subscription in a browser; run the check in
`test/runtimes/features.ts` on Bun and Deno; try it on `workerd`; try the real `graphql-sse` client against it; and in
part 7 check that `readEvents` of `hinojs/client` takes `complete` with its empty `data:`, which it now yields as an
empty string.

*Part 6 is dropped, decided on 2026-12-27 when parts 4, 5 and 7 were designed, without the trial
being written as code.* The reasons hold whatever a trial would count. A route's schema reaches Hino as
Standard JSON Schema, which has no names for types, and GraphQL needs one for each, and separate ones for
input and output, so every schema would get an annotation. Routes are not a graph: nothing says that
`authorId` leads to an author, and the relations, which are the reason to want GraphQL, would be written by
hand with a resolver each, which is part 4. A field would run either the whole route, once for each row
and past what a loader can batch, or the handler alone, without its guards. What is left, flat routes as
flat fields, is what the REST API and the typed client already give.

*Part 6, a schema from Hino's contracts.* The idea: a route already has schemas for its input and its
answer, and the OpenAPI document is made from them through Standard JSON Schema, so a GraphQL schema
could be made from the same, and one definition would give REST, OpenAPI, the typed client and
GraphQL. It starts with a trial on `examples/shop`, and the trial answers these before anything else
is built:

- JSON Schema says less than GraphQL needs and more than it can say: there are no names for types
  unless the schema has them, unions without a field that tells the cases apart cannot be written,
  and input types and output types are separate in GraphQL;
- routes are not a graph. `GET /books/:id` gives a book, and nothing says that `authorId` leads to an
  author, so the relations, which are the reason to want GraphQL, would have to be written anyway;
- whether a field then runs the route with its guards, validation and filtering, which is safe and
  slow, or the handler alone, which is not safe.

If the trial shows that an application writes nearly as much as with a schema of its own, the part is
dropped and the reason is written here. That is the likely end, and the part is in the plan so that
it is tried once and not asked again.

*Parts 7 and 8 are built in M49*, as decided on 2026-12-27: part 7 before part 4, and part 8 as a store
with SvelteKit and BraceML, not as `examples/library`. What follows is their design and holds there,
except the order and the front end of part 8.

*Part 7, types for the front end.* The tools that give a front end the types of its queries (GraphQL
Code Generator, `gql.tada`) are a burden to set up: a configuration, plugins and a watcher, or a
parser of query text inside the type checker with a plugin for the editor. Hino bundles neither and
writes no copy of them. It solves the two halves apart, and the front end installs and runs nothing.

The first half is how the types of the schema reach the front end. The server writes one file from
the schema, `graphql-types.d.ts`, whose name is open, with a type for each type, input, enum and
union of the schema, and the schema's own text beside it. Text to TypeScript is small and always
gives the same file for the same schema, so Hino owns it. It reaches the front end the way the
manifest of `hinojs/client` does:

- in one repository, a function writes the file at boot in development, and a task (M35) writes it
  in CI, where a test fails when the file that is checked in is not the one the schema gives;
- in two repositories, the server in development answers with the file at a path of its own, never
  in production, and one command on the front end fetches it; or the server's CI publishes it as a
  small package. The guide shows both, and the first is the one to recommend.

The second half is the type of each query. A query is an object, and plain TypeScript infers what it
answers, with no build step and no plugin:

```ts no-check
const { book } = await client.graphql.query({
  book: { $: { id: '7' }, title: true, author: { name: true } },
})
// book: { title: string; author: { name: string } } | null
```

A field that the schema does not have, or an argument that is missing or of another type, is a
compile error. The arguments are sent as variables, so nothing is put into the text of the query.
An error has the codes of M44 (`NOT_FOUND`, `FORBIDDEN`) as a type, so a front end tests them
without strings of its own.

To settle in the design, before any code:

- the spelling of what is not a plain field: arguments (`$` above), an alias, the cases of a union or
  an interface, a fragment that several queries share, `@include` and `@skip`. Each gets one, or is
  left out with the reason. The spellings of the libraries that do this already (genql, Zeus) are
  read first, and so is how long the type checker takes on a schema of some hundred types;
- scalars of the application's own (`DateTime`, `Money`): the type each has on the client, and who
  turns the text of the answer into it;
- an answer with `data` and `errors` together: whether the call returns both or throws, and what a
  field that was refused is in the type. Part 4 makes this common;
- the other clients. The object can be made into a document with its types (`TypedDocumentNode`),
  which Apollo, urql and TanStack Query are said to take. Not checked; it is tried with one of them
  before the guide says so;
- subscriptions (part 5): the same object, answered as an async iterator, like `@Sse()` in
  `hinojs/client`;
- a query as text stays possible: the schema's text is written too, so GraphQL Code Generator and
  `gql.tada` work with their own setup, and the guide has a short section for each.

What it costs, and the guide says: a query is no longer GraphQL's own text, so one cannot be pasted
from GraphiQL. If the design finds that this weighs more than the setup it saves, the other way is to
write the file that `gql.tada` reads and keep the text; that file's form is another project's, so it
is the second choice.

*Part 7 is done, on 2026-12-27, as 0.56.0.* The design is `docs-design-graphql-client.md`, with the reason for each
decision; its last section says what the build changed. The code is `src/graphql/types.ts` and `src/client/graphql.ts`, with
`test/graphql/types.test.ts`, `test/client/graphql.test.ts` and `test/types/graphql-client.types.ts`. Settled:

- One file, `graphql-schema.ts`, and not a `.d.ts`: a variable needs the type of its argument at run time. It is made by
  `createGraphqlTypes(schema, { scalars })`, which returns text. No path of the server gives it.
- `createGraphqlClient(schema, options)`, and not `client.graphql`, whose names are controllers.
- `$` for arguments, `'name:field'` for an alias, `$on` for cases, a spread constant for a fragment, `false` for `@skip`.
- A scalar is `unknown` unless `scalars` names its type, and nobody parses it.
- `data` with `errors` throws a `GraphqlError` that has both; `partial: true` returns both.
- A subscription is an async iterable that asks again when the server cut it. `readEvents` keeps the empty string for
  `complete`, and the GraphQL client reads the names of the events.
- What compiles is not refused for fields with one name in the answer: `test/client/graphql-overlap.test.ts` compares the
  types with `validate` of `graphql`. The file names the scalars and enums in `$leaf` for it.
- No `TypedDocumentNode`. `document()` gives the text and the variables; Apollo and urql were not tried.

For the store of M49: the answer reaches the `PageData` of a SvelteKit `load` with nothing written by hand, also with
`declaration` on, and a field that the schema does not have fails the type check at the root, nested, under an alias, in a
case and in a constant. Both are in the types test, which TypeScript 7.1.2, 5.9.3 and 6.0.3 accept. `svelte-check` itself
was not run.

The time of the type checker, with `bench/graphql-types.ts`: 300 types of 12 fields, a `Query` of 600 fields, a union
of 30, 100 queries four levels deep. Measured once, on 2026-12-27, while other work ran on the computer:

| TypeScript | Check time | Instantiations | Memory |
| --- | --- | --- | --- |
| 7.1.2 | 0.61 s | 1.87 million | 108 MB |
| 6.0.3 | 6.17 s | 2.21 million | 494 MB |
| 5.9.3 | 6.06 s | 2.21 million | 490 MB |

Without the checks of names in the answer and of empty selections it was 0.53 s, 3.57 s and 3.46 s.

Completion was asked from the language service of 5.9.3, not looked at in an editor: it offers the fields, at the root, nested
and behind an alias, the arguments, the values of an enum, the cases and the fields of an input. Beside the fields of an
object with arguments it also offers `valueOf`, and in an empty selection the text `ask for a field here`, which is the
message of the error for one.

*Since 0.57.0, on 2026-12-27,* the client also sends typed documents of gql.tada and other tools (`gql.send`,
`gql.listen`), so "No `TypedDocumentNode`" above holds only for what `document()` gives. 0.58.0 and 0.58.1
followed. See M49.

*Part 8 is built as the store of M49*, done on 2026-12-28: its back end, pages and tests, with a guard on a
field and a subscription, the guides and a README in each of its two packages.

*Part 8, a whole project.* `examples/graphql` stays the small one: an endpoint, a guard and a test,
to copy from. This is a project beside `shop` and `helpdesk`, with its own README, whose name is
open (`examples/library` fits the books of the small one). It is a server and a front end in one
folder, because parts 1 and 7 can only be shown with a page that uses them. What is in it, and which
part each piece shows:

| Piece | Shows |
| --- | --- |
| books, authors, loans and reviews in a database, through `hinojs/drizzle` in memory | M44, and resolvers that are services |
| sign-in with a cookie, and readers, librarians and an admin | part 4: guards and roles on single fields, and `requireGuards` over the fields |
| a list of books with the author and the last reviews of each | part 2: the number of queries to the database, before and after, in a test |
| lists by cursor with a largest `first`, and a limit of cost for the endpoint | part 3: a query that is refused, with its cost in the answer |
| a book's page that shows a new review or a returned copy as it happens | part 5: a subscription, with a guard at its start |
| GraphiQL in development, signed in as the user of the page | part 1 |
| a front end of a few pages that asks through `hinojs/client` with the file of types | part 7: a compile error for a wrong field, in a test of the types |
| a mutation that fails for one field of two | the errors of M44 and part 4, and what the front end does with `data` and `errors` together |

The front end is as small as it can be and still be real: pages that list, show, change and listen,
built with Vite, which the repository has through Vitest and would get as a dependency of its own,
and with no framework for the pages unless the
design of part 7 needs one to show the other clients. It starts with one command, as the other
projects do, and needs no server beside it.

What it is for besides showing: it is the application that M45 lacks. Each part is first used here,
and what is awkward here is changed before the part is released. Its tests run in CI with the other
examples, and its README says for each feature where it is, in the form of `examples/README.md`
("I want to ...").

If part 6 is built, the project gets a route whose contract also gives a field; if it is dropped,
nothing here changes.

Not planned in any part: federation and stitching of several services, persisted queries, `@defer`
and `@stream`, uploads through GraphQL (a route with `hinojs/upload` does that), and a generator of
types from the text of queries, which is what the tools named in part 7 are for.

*Done when* parts 1 to 5 and 7 are each released with a section in the guide, an example or a part of
`examples/graphql`, and tests; part 6 is released or dropped with its reason; the types that part 7
infers are tested as types; the project of part 8 uses every part that was released, starts with one
command and passes its tests in CI; and
`docs/comparison.md` says for each what Hino has.

**M36, permissions. Done, 0.41.0.** Added on 2026-12-25, after a look at CASL
(`@casl/ability` 7.1) and accesscontrol (3.1). `@Roles()` asks which role a caller has. A
permission asks what a caller may do: an action on a kind of thing (`update` an `order`), and
then on one record (this order). Hino gets the seam for that question and no engine: the
application gives the rule as a function, and a plain function, CASL, accesscontrol or
better-auth's `userHasPermission` goes behind it. Hino imports none of them, as it imports
no library for sign-in. All of it is in `hinojs/auth`, and brace-auth gets nothing: its
README says that roles and permissions stay in the application.

```ts
// access.ts
import { permissionsOf } from 'hinojs/auth'

type Can = { order: 'read' | 'update' | 'refund'; report: 'read' }
export const Permission = permissionsOf<Can>() // a typed @Permission()

// app.ts
import { auth, PermissionGuard, SignedIn } from 'hinojs/auth'

const app = await createApp({
  controllers: [OrderController],
  plugins: [
    auth<User>({
      authenticator: () => inject(Sessions),
      // Runs once at boot in an injection context, and returns the rule.
      permissions: () => (user, need) =>
        user.role === 'admin' || (need.resource === 'order' && need.action !== 'refund'),
    }),
  ],
  guards: [SignedIn, PermissionGuard],
})

@Controller('orders')
class OrderController {
  #orders = inject(Orders)
  #access = inject(Access)

  @Permission('order', 'update')
  @Patch(':id', { params, body })
  async update(input: Input<typeof params, typeof body>, c: Context) {
    const order = await this.#orders.get(input.params.id)
    await this.#access.require(c, 'order', 'update', order) // 403 when it is not the caller's
    return this.#orders.update(order, input.body)
  }
}
```

Decided on 2026-12-26, and stronger than what follows where they differ:

- `@Permission()` brings its own guard, so there is no `PermissionGuard` to list or to forget.
- The rule has two steps: `permissions: () => (caller, c) => decide`. The middle function runs once
  per request, may be asynchronous and loads what is needed; `decide(need)` is synchronous. In a
  handler `const may = await access.of(c)` comes first, then `may.require('order', 'update', order)`,
  so a forgotten `await` does not compile, where before it would have let the action through.

As built, where it differs from the design below: the function is `definePermissions<Can>()`, a
resource is declared as `{ actions: 'read' | 'update'; subject: Order }`, and it returns
`Permission`, `Access` and `decide()`, which gives the rule its types. `may.can()` and
`may.require()` do not compile without the record; the wider question is `may.canSome()`. A
decorator for routes stops the boot where there is no route. What Hino cannot find is a handler
that never asks about its record: the guide has a test for that.

Built in this order. Step 1 decides whether the rest keeps this shape.

1. **Prototype the types. No public API before this passes.** `PermissionGuard` is a fixed
   class that knows no type, as `RolesGuard` is. `permissionsOf<Can>()` returns a decorator
   that takes only the pairs of `Can` and writes one fixed key, `PERMISSION_KEY`, so the
   guard reads what the typed decorator wrote. This is `callerKey<T>()` again (M24, step 1).
   To settle, each with a type test in `test/types/`:
   - a wrong resource, and an action of another resource, are compile errors;
   - `Access` takes the same pairs without a cast. `inject(Access)` has no type parameter,
     so the first choice is that `permissionsOf<Can>()` also carries the type for it:
     `inject(Access).for(Permission)`, or a typed token beside the decorator;
   - `@Permission()` without `permissionsOf` is not exported, so there is one way to write it.
2. **The decorator.** `@Permission(resource, action)` on a route or a controller, stored with
   `SetMetadata` under `PERMISSION_KEY`. Several on one route are all needed. What a route's
   own decorator does to the controller's is what `@Roles()` does today; a test pins it.
   The names are the application's: Hino knows no `create`, `read`, `own` or `any`.
3. **The rule.** `permissions: () => Permits<T>` is an option of `auth()`, and of `jwtAuth()`,
   `braceAuthPlugin()` and `betterAuthPlugin()`, which pass it on. It is a factory because
   both it and its result are functions, and the factory may `inject()`: grants that are
   kept in the database need a service. It is stored under a token, `PERMISSIONS`, beside
   the roles rule and not in the authenticator, so `signedInAs()` in a test keeps the rule,
   and a test that wants another rule overrides the token.
   `type Permits<T> = (caller: T, need: Need, c: Context) => boolean | Promise<boolean>`, and
   `Need` is `{ resource, action, subject? }`. The context is there for what is not in the
   caller: the scopes of an API key (`apiKeyOf(c)` of `hinojs/brace-auth`), or an ability
   that is kept for the request under a context key.
4. **`PermissionGuard`.** A route without `@Permission()` passes. For one with it the guard
   asks for the caller itself (a `401` without one, so it works without `SignedIn`), calls
   the rule once for each permission with no `subject`, and answers `403` when one is not
   `true`. Only `true` passes: a rule that returns a text, an object or `undefined` is a
   refusal and an error in the log, and a rule that throws is a `500`. Nothing fails open.
5. **`Access`, for one record.** A guard runs before the handler has loaded anything, and
   Hino has no pipes or parameter decorators, so the check of a record is a call in the
   handler or the service: `await access.require(c, resource, action, subject)` throws a
   `ForbiddenException`, and `access.can(...)` returns the boolean. It calls the same rule,
   with the `subject`. The guide says what this means for a rule: without a `subject` the
   question is "may the caller do this to some record", so a rule about ownership answers
   `true` there and decides when the record comes. A route that has only the guard has
   checked the kind and not the record.
6. **Two checks at boot**, in the `setup` that has `checkRoles`, so that `@Permission()` is
   never ignored without a word: a route with `@Permission()` that `PermissionGuard` does not
   guard stops the boot when `permissions` is given, and `PermissionGuard` on a route stops
   it when `permissions` is not. A `@Public()` route is left out, as for roles.
7. **Tests.** `401`, `403` and a pass, on a route and on a controller; several permissions on
   one route; an async rule; a rule that throws and one that returns no boolean; the rule
   gets the context; `Access.require` and `Access.can` with a record; both boot checks; the
   factory injects a service; `signedInAs()` keeps the rule; an override of `PERMISSIONS`;
   a WebSocket route (M33), where the guard runs once at the upgrade; a tool call of
   `hinojs/mcp`, which goes through `app.fetch` and so through the guard.
8. **Docs and an example.**
   - `docs/permissions.md`: the plain function first, then `Access`, then a recipe for each
     engine. CASL: `defineAbilityFor(user)` once for a request under a context key,
     `ability.can(action, subject ?? resource)`, and a route that sends `packRules()` to the
     frontend. accesscontrol: grants from the database, loaded in the factory. better-auth:
     `auth.api.userHasPermission`. brace-auth: the scopes of an API key. Each recipe is run
     once against the library before it is written down, above all accesscontrol's enforced
     `own` without a record, which was read in its README and not tried.
   - `docs/guards.md`, `docs/auth.md`, `docs/better-auth.md` (its line on permissions) and
     `docs/brace-auth.md` (API keys) point to it. `docs/coming-from-nest.md` and "Hino for
     agents" get the row: Nest's `PoliciesGuard` with `@CheckPolicies()` is `PermissionGuard`
     with `@Permission()`. `llms.txt` and the guides' index get the page.
   - `examples/permissions`, with a plain rule and no engine, so the example has no
     dependency to keep up with. Its test is in CI as every example's is.

Not in this change, and only if an application asks:

- **Rows the caller may read**, as CASL's `accessibleBy`. CASL has adapters for Prisma and
  Mongoose; for Drizzle there is `@noxify/casl-drizzle` (0.3), not tried. M26 chose row-level
  security for tenants because a filter in `Repository` does not reach nested `with`
  relations, and the same holds here. This would be the reason for a `hinojs/casl`.
- **Fields by permission**, as accesscontrol's `permission.filter(data)`. A response whose
  shape depends on the caller fits neither one response schema nor the typed client.
- **`requirePermissions`**, which would refuse a route without `@Permission()`. A test over
  `app.routes()` does it today, and the guide shows that test.
- **The permission in the OpenAPI document.** `route.metadata` has it for whoever wants it.

Not planned: a store for grants, an admin screen for them, role inheritance, and a language
for conditions. Those are the engine's.

**M46. Performance of error answers, uploads and events.** Added on 2026-12-27, from an analysis of
the benchmark of M41 (Hino 0.48.0). On a successful request Hino's own code is 1.2% to 2.5% of the
profile, and there is nothing there worth winning. What can be won is in error answers, uploads and
server-sent events. The expected gains are estimates, not measurements.

| Step | What | Expected | Builds | Reviews |
| --- | --- | --- | --- | --- |
| 1 | in-process measurements of a 404, a thrown 4xx, a 500 and an invalid body in `bench/run.ts`, and a script that lists all frames of one package from a `.cpuprofile` | the gains of steps 3 and 7 are smaller than the noise of the HTTP runs | Sonnet, medium | Opus, medium |
| 2 | the error of a 500 is not cleaned for a log that writes nothing | with `logger: false`, 30,700 requests a second become 38,000 to 41,000; little where errors are logged | Sonnet, medium | Fable, high: what a log hides is a matter of security |
| 3 | `problemResponse` gives the server a plain object of headers, not `Headers` | 1 to 2.5 µs less for each 4xx and 5xx | Sonnet, medium | Opus, medium |
| 4 | `uploadParts()` reads Node's request itself, where the request is the server's own | 70 uploads a second become up to 100 | Opus, high | Fable, high: limits on hostile input |
| 5 | left out: a second parser for forms with a `body` schema | | | |
| 6 | server-sent events: a profile first, then fewer promises for each event | at most 11%: 17.0 ms become 15.3 ms for an event to 1,000 clients | Sonnet, medium | Opus, medium |
| 7 | cheaper validation errors, only if step 1 shows 5% or more | up to 3 µs of 35 | Sonnet, low | Opus, medium |

*Step 2* is being built with the open items of finished milestones, as `Logger.isLevelEnabled()`; it
is not built a second time. This milestone measures it.

*Step 4.* The limits, back pressure and a client that goes away behave as they do now, and the web
path stays for the other runtimes.

*Step 5* stays out: two parsers would differ on odd input, and `uploadParts()` is the faster way
already.

*Step 6.* A client that goes away, a client that does not read and `close()` must still end both
waits of an event. The benchmark profiles only requests, so the events need a profile of their own.

*Step 6 is dropped, on 2026-12-27.* The profile: 90.7% in Node's sockets and streams, 3.3% in Hono, 2.8%
in Hino. Encoding without a promise and writing the frame without Hono's `writeSSE()` took the promises
per event and client from 33 to 24 (plain Hono: 22) and saved a median of 3.5% of the CPU time in 40
alternating pairs, 2 to 3% of it confirmed in one process. That is under the 5% that would pay for a
copy of Hono's framing.

*Step 7.* Two causes are possible and are told apart first. The constructor copies its options with
`...rest`: the fix changes nothing that can be seen. The stack trace is captured: the fix switches the
capture off around Hino's own `throw new ValidationException`, so that the stack is one line, which
`renderProblem` sees. That is a minor version; the rest of the milestone is patches.

*Measuring.* Not against the published numbers: `hino` and `hono-fast` in one run, before and after,
under a new `--name`. Step 2 counts when the five rounds of the error request no longer overlap the
old ones, step 4 at 90 uploads a second or more.

Not worth doing: the path of a successful request, middleware dispatch, small bodies, streams and path
parameters. Their cost is Hono's or Node's, or too small to matter.

*Done when* every step has its number before and after, or is dropped with the number that says why,
and `docs/benchmarks.md` says what changed.

*Done on 2026-12-27, as 0.56.1.* Measured 0.56.0 against 0.56.1 with other work going on, the runs
alternating, ten rounds of each. Step 1: the measurements in `bench/run.ts` and `bench/profile-frames.ts`.
Step 2 (0.49.0): no measurable difference today, 42,495 thrown errors a second with the check and 42,814
without. Step 3: 4% to 7% less CPU time for a 404, a thrown and an invalid body, within the spread of the
rounds. Step 4: 68 to 97 uploads a second, past the 90 that the step asked for. Step 5 stays out. Step 6
is dropped, see above. Step 7 is dropped: the stack trace costs 1.6 µs of about 39 µs, 4%.

**M47. Ready for 1.0.** Added on 2026-12-27, from a check of 0.53.1 against what a 1.0 promises. No
feature is missing. What is missing is the evidence that the interface can be frozen, and a statement of
what the freeze covers. This milestone does not release 1.0.0: that stays the owner's decision. It ends
when nothing but that decision is left.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | a stability contract: which entries are stable and which are experimental, a deprecation rule and a support policy | Fable, high | the owner |
| 2 | a check in CI that fails when the public types change without a changelog line | Sonnet, medium | Opus, medium |
| 3 | decorators: the risk written down, and a trial of what a change of the standard would cost | Opus, high | Fable, high |
| 4 | peer ranges closed at the major versions that are tested | Sonnet, medium | Opus, medium |
| 5 | the behaviours that a freeze would keep: each one decided, with a test | Opus, medium | Fable, high |
| 6 | what the guides claim and only a local run showed: run for real, or marked as not tried | Sonnet, medium | Opus, medium |
| 7 | the tests that fail now and then on Windows: fixed, or their cause written down | Sonnet, high | Opus, medium |
| 8 | Drizzle 1.0: the range moved to the final version when it is out | Sonnet, medium | Opus, medium |
| 9 | time in use: no breaking change for a set time, and an application that is not the owner's | the owner | |

*Step 1.* The package has 39 entries, and a 1.0 cannot promise all of them alike. A page
`docs/stability.md` has a table of them: stable, or experimental with the reason and with what would make
it stable. Experimental from the start: `hinojs/drizzle`, `hinojs/drizzle/factory`, `hinojs/drizzle/zod`
and `hinojs/outbox` while Drizzle is a release candidate, and whatever step 6 leaves as not tried. The
rule for a deprecation: the old name stays for at least one minor version with `@deprecated` and a
changelog line, and goes in the next major one. `testDatabase` and `TestDatabaseOptions` of
`hinojs/drizzle` are removed before 1.0 under that rule. `SECURITY.md` says which versions get fixes
after 1.0: the last minor version of the current major one, and the last of the one before it for six
months. The README, `docs/migrating.md` and `docs/comparison.md` say "before 1.0" until the release and
point to the page.

*Step 2.* API Extractor, or a script over `dist/**/*.d.ts`, writes one report for each entry into
`api/`. CI builds the reports again and fails when they differ from the committed ones, so that a change
of a public type is seen in the diff of its commit. A removed or narrowed export without a line under
"Changed" or "Removed" in the changelog fails too. This comes before the other steps, since they change
exports.

*Step 2, done on 2026-12-30* (b4a0df1): `scripts/check-api.mjs` writes `api/*.d.ts`, one report for each of the 43
entries, and `pnpm check:api` runs in CI. `pnpm api:update` writes them again after a change that is meant.

*Step 3.* TC39 moved Decorators and Decorator Metadata from Stage 3 back to Stage 2.7 in May 2026, and no
engine runs them. Hino's own use of the metadata is in `src/metadata.ts` and `src/polyfill.ts`. To do:

- `docs/build-tools.md` and `docs/stability.md` say this, and what Hino promises: the decorators of
  1.x keep working with the compilers that the guide names, in the versions that it names.
- CI already compiles with TypeScript, esbuild, SWC and the Vite plugin (`pnpm test:toolchains`). Each
  gets a lowest and a highest tested version in the guide.
- A trial on a branch, of which only the findings are kept: the controllers of `examples/basic-api`
  declared without decorator syntax, by calling the same functions by hand. If it takes a change of the
  core, that change is made now. If it works as it is, it becomes a section of the guide: the way out
  for an application whose compiler drops the standard form.
- Not done: support for the legacy decorators of TypeScript. Two forms would double the tests of every
  decorator.

*Step 4.* `bullmq >=5.0.0`, `zod >=4.0.0`, `croner >=9.0.0`, `ws >=8.17.1`, `nodemailer >=11.1.0`,
`esbuild >=0.21.0`, `@hono/node-server >=1.13.0`, `@hono/swagger-ui >=0.5.0`, `@braceml/html >=0.8.0`,
`@electric-sql/pglite >=0.3.0` and `@modelcontextprotocol/sdk >=1.32.0` accept major versions that do
not exist yet. Each gets an upper bound at the newest major version that CI installs, as `better-auth`
has. A new major version of a peer is then a minor version of Hino, after its tests pass. CI gets a
job that installs the lowest version of each range and runs the tests of that entry, so that the lower
bound is true too.

*Step 4, done on 2026-12-31* (a23f4fb, in 0.66.0): every peer has a floor that the tests pass on and a ceiling at
the major that was tested. Raised: `@hono/node-server` 2.1.12, `better-auth` 1.7.3, `bullmq` 5.59.0, `croner` 10.0.0,
`esbuild` 0.21.5, `zod` 4.2.0. `pnpm check:lowest` and the job `lowest` of CI test a copy with every peer at its floor.

*Step 5.* Known now, from "Open items from finished milestones": `reply(200, null)` on a route with a
schema for 200 sends an empty 200, and a `not_null_violation` stays a 500 in `databaseErrors()`. Each is
either changed before 1.0 or written into its guide as intended. Then one pass over `AUDIT.md`,
`AUDIT-0.41.0.md` and `REVIEW.md` for what was left alone, with the same question for each: is this the
behaviour to keep for the whole of 1.x. The answers go into the changelog of the version that makes them.

*Step 6.* Cloudflare ran on `workerd` and never on a deployed Worker. The handler for Azure Functions was
called on Node, not on an Azure host. In `docs/runtimes.md` most rows of Lambda say "not tried", and
`hinojs/outbox` and `hinojs/storage/s3` only load on Bun and Deno. For each: a run on the real thing,
with the date and the version in the guide, or the entry is experimental on that runtime in step 1. The
runs on Cloudflare, AWS and Azure need the owner's accounts and are named as open until then.

*Step 6, in part, on 2026-12-31* (a23f4fb): `pnpm check:runtimes` runs the outbox on PostgreSQL 17 and `s3Storage()` on
RustFS on Node, Bun and Deno, and passed whole. Open, for the owner's accounts: a deployed Worker, an Azure host,
Lambda on AWS, S3 on AWS and R2. The rows of Lambda that say "not tried" in `docs/runtimes.md` stay so.

*Step 7.* The list is under "Open items from finished milestones": the upload test of `test:workers`,
two tests of `examples/shop/servers.test.ts`, and the hooks that run out of time under load. A test that
fails one run in ten hides a real failure. The upload test is first, since its cause is known: the 413
comes before the body is read, and the client may see a reset.

*Step 8.* Waits for Drizzle. `latest` of `drizzle-orm` is 0.45.4 and the range is `>=1.0.0-rc.6`. When
1.0.0 is out: the range becomes `^1.0.0`, the tests run on it, and the repository layer and the outbox
leave the experimental list if nothing in them had to change. If Hino's 1.0 comes first, they stay
experimental in it, and that is allowed by step 1. M43 is not needed for 1.0: it adds, and breaks nothing.

*Step 9* cannot be built. The owner sets the time; the proposal is three months from the last version
that broke something, with brace-cms on each version within a week of its release. Until an application
of somebody else runs on Hino, "a community" stays in "What Hino does not have". What helps it: a line in
Hono's list of third-party projects, and one public application that is more than an example.

Left out: a guide for contributors and a second maintainer. Both matter for the years after 1.0 and
neither changes what 1.0 freezes. M43, the open parts of M45, M46 and M48 are not part of this: they add.

*Done when* `docs/stability.md` is on the site, CI fails on a change of the public types, every peer
range has an upper bound, steps 5 to 7 have an answer for each item, and the only things open are the
time of step 9 and the owner's decision.

**M48. Other ORMs.** Added on 2026-12-27. Hino has one database layer, for Drizzle. Only `hinojs/drizzle`
and `hinojs/outbox` import it: the core, the cache, the locks, the rate limits and the idempotency keys
have store interfaces of their own, so an application on another ORM already works, with its client as a
provider. Two things are missing for it: a guide that shows how, and the outbox, which it cannot use.
Downloads of a week on npm (20 to 26 December 2026): `drizzle-orm` 57 million, `kysely` 34, `@prisma/client`
25, `mongoose` 8.2, `typeorm` 6.5, `sequelize` 3.7, `@mikro-orm/core` 1.4.

No second repository layer. `src/drizzle/index.ts` has over 1,500 lines, and a twin of it for Prisma would
double what M47 freezes and what one person keeps working. Drizzle stays the one layer with `Repository`,
`paginate` and the factory. The others get a guide, examples that CI runs, and the outbox.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | a guide `docs/orms.md` for Prisma and Kysely, with an example of each | Sonnet, medium | Opus, medium |
| 2 | a trial: the outbox without Drizzle in the application | Opus, high | Fable, high |
| 3 | the outbox over an interface for the application's transaction, with adapters for Prisma and Kysely | Opus, high | Fable, high: a mistake loses or repeats messages |
| 4 | TypeORM and Mongoose: a section each, in the guides that exist | Sonnet, medium | Opus, medium |
| 5 | the index of the guides, the llms files, the site and the lines of `docs/comparison.md` | Sonnet, medium | Opus, medium |

*Step 1.* The guide has the parts of `docs/database.md`, each for both ORMs: the client as a provider that
closes at shutdown and answers the health check, a transaction that services share, the errors of the
database through `mapError`, and tests on a real database. It says what is not there: `Repository`,
`paginate`, the factory and `memoryDatabase`. Kysely first: it is the default of better-auth, which Hino
supports already, so an application with `hinojs/better-auth` may have it installed. Prisma's errors have
codes of its own (`P2002` for a unique violation), so its part has a mapper written out, not
`databaseErrors()`. To find out while writing: whether `databaseErrors()` can be used without Drizzle, since
Kysely passes the driver's errors on and their codes are PostgreSQL's. If it can, it gets an entry that does
not import `drizzle-orm`, and that is a minor version. The examples are `examples/prisma` and
`examples/kysely`, in the shape and the CI of M20. Prisma generates its client before the build; if that
does not fit the job of the examples, it gets a job of its own.

*Step 1, done on 2026-12-30.* `databaseErrors()` works without Drizzle: it reads only the codes of PostgreSQL
along the causes of an error. It is now `hinojs/postgres`, which imports no `drizzle-orm`, and `hinojs/drizzle`
wraps it and adds the two errors of the repository. Prisma is 7: `prisma@latest` is 8.0.1, but
`@prisma/client@latest` is still 7.10.1, and the guide says to install `@7`. Its client is generated before
`typecheck` and `test`, into a folder that git, Biome and the package leave out, and the examples run in the job
that has them. `mysql2` and `effect`, which `prisma` brings as a development dependency, are overridden to the
versions without their advisories; an application that installs `prisma` 7.10.1 gets them as they are. The review
found that the mapper of Prisma missed raw queries, whose errors are all `P2010` with PostgreSQL's code inside,
and that no test proved a rollback: both are fixed, the second in the example of Drizzle too. Not run: Linux,
Node 22 and 24, and the `postgres` job, which CI has.

*Step 2, to find out.* The outbox has two sides. `publish()` writes one row in the transaction of the
change. The relay claims, sends and marks rows on a connection of its own, in 523 lines of Drizzle with
PostgreSQL's `for update skip locked`, arrays and timestamps. Three ways, tried in this order:

1. Only the write goes over an interface, one `INSERT` as SQL with its values, and the relay stays on
   Drizzle with a pool of its own. The application installs `drizzle-orm` for the relay alone.
2. The relay is written in plain SQL over the same interface, and `hinojs/outbox` no longer imports Drizzle.
3. Neither holds, and the outbox stays for Drizzle with the reason in the guide.

Also to find out: how the outbox learns of the transaction. With `hinojs/drizzle` it enlists by itself
(`src/drizzle/enlist.ts`). Prisma hands a client of the transaction to a callback, and Kysely does the
same, so there the application has to pass it, as in `outbox.in(tx)`, or an adapter keeps it for the
request. And what tells the outbox that the transaction committed, so that it sends at once and does not
wait for the relay's next round. The trial is on a branch and only its findings are kept. It is done with
step 1 of M43 or after it: both cut the same seam, and it is cut once.

*Step 3.* The promise does not change: the message is written in the transaction of the change, sent after
the commit and not at all after a rollback. An adapter that cannot keep it is not written. The interface is
small, a function that runs one statement with its values in the caller's transaction, so that an
application can write the adapter for an ORM that Hino does not name. The adapters are `prismaOutbox()` and
`kyselyOutbox()`, or whatever names the trial settles, each an entry of its own with an optional peer. The
tests of the outbox run once for each adapter, on PostgreSQL. PostgreSQL only, as now; SQLite is M43's.
A minor version, and experimental as the outbox is (M47, step 1).

*Step 4.* TypeORM needs TypeScript's legacy decorators and `emitDecoratorMetadata`, and Hino needs both
off, so the two cannot be compiled together. `docs/coming-from-nest.md` already has the old app in a
package of its own; the section says how the new routes read the same database through a second, small
client while the entities move, and that TypeORM in the Hino package is not supported. Mongoose and the
driver of MongoDB work as a provider: one section in `docs/orms.md` with the shutdown and the health check,
and that the repository and the outbox are for SQL.

*Steps 2 and 3, done on 2026-12-31* (in 0.66.0), by way 2: the store is SQL text for every client, and
`kyselyOutbox()`, `prismaOutbox()` and `sqlOutbox()` are plugins of their own, experimental. A write through
`outbox.in(tx)` goes in only while the connection is in the transaction whose id was asked first. PostgreSQL 13 or
later. The cost of the extra question for the id was measured on 2027-01-02 (`bench/database/outbox-in.ts`): one
statement more for each message, about 0.3 ms on a server on the same machine; the number is in `docs/outbox.md`.

*Steps 4 and 5, done on 2026-12-30* (85f91c4): "TypeORM while both apps run" in `docs/coming-from-nest.md`, the
section for Mongoose and the driver of MongoDB in `docs/orms.md`, and the ORMs under "Database" in
`docs/comparison.md`.

Not planned: a repository layer for any ORM but Drizzle; adapters or guides for Sequelize and MikroORM,
which are small here, and MikroORM brings a unit of work and a request context of its own; MySQL, for the
reason under M43.

*Done when* the guide and both examples are on the site and run in CI, the outbox works from Prisma and
from Kysely or the guide says why not, and `docs/comparison.md` names the ORMs under "Database".

**M49. A store with SvelteKit, BraceML and GraphQL.** Added on 2026-12-27 by the owner, and built before
M47 and M48. A store of middle size: the pages are SvelteKit with BraceML templates, and every piece of
data that they show or change goes through `hinojs/graphql`. The types of every query and mutation of
the front end come from Hino. It has two purposes. It is the first application that uses
`hinojs/graphql` (M44 and parts 1 to 3 of M45), so what is awkward in it is found here and changed. And it
is the project that part 8 of M45 planned, with part 7 of M45 built for it.

What it changes in M45:

- Part 7 (types for the front end) is built here, before part 4, and not after it as M45 says. The
  risk: part 4 puts guards on single fields, which makes an answer with `data` and `errors` together
  common, and may change what a refused field is in the type. So the types stay experimental (M47,
  step 1) until part 4 is released.
- Part 8 is this store, not `examples/library`, and its front end is SvelteKit, not plain pages built
  with Vite. Parts 4 and 5 each add their piece to the store when they are built: guards on a field for
  the prices of a supplier, and a subscription for the stock of a product.

Where it lives: in the workspace of `integrations/`, beside the tracker, since SvelteKit is too large for
the repository's own workspace and `examples/` goes into the package on npm. Two packages, `store-api`
and `store`, whose names are open. `examples/shop` stays what it is, the JSON API; what is the same in
both (money, stock, a payment that is faked) is copied from it and not shared.

Where it starts: `brace-store` is the owner's store with SvelteKit and BraceML, in
`<template lang="braceml">` blocks through `@braceml/svelte`, with a back end on NestJS and Prisma. Its
pages are the start of the front end. It is small, and it is on SvelteKit 2; this one is on the
versions of `integrations/` (SvelteKit 3, Svelte 5, Vite 8) and is larger:

| Piece | Uses |
| --- | --- |
| a catalogue with categories, search, filters and pages by cursor | lists with a largest `first`, and the cost of a query (part 3) |
| a product's page with its photos, its variants, its stock and its reviews with their authors | `Loader` (part 2): the number of queries to the database in a test |
| a cart that lasts without a sign-in and is joined to the account at sign-in | mutations, and who the caller is without a session |
| a checkout with an address, a faked payment and an order | a mutation that fails for one field of two, and the errors of M44 on a form |
| an account: sign-in with a cookie, the orders and their state | the guards of the endpoint, and an answer that depends on the caller |
| an admin: products, stock and orders, for one role | what is refused, and where: in a resolver until part 4 is there |
| a photo of a product, uploaded by the admin | a route with `hinojs/upload` beside the endpoint: an upload does not go through GraphQL |
| GraphiQL in development, signed in as the user of the page | part 1 |

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | a trial: BraceML in SvelteKit 3, and one query from a `load` to Hino inside SvelteKit's server | Sonnet, medium | Opus, medium |
| 2 | the schema of the store and the text of all its queries, before any type | Opus, medium | Fable, high |
| 3 | the design of the types, judged on the queries of step 2 | Fable, high | the owner |
| 4 | the types: the file from the schema, and typed queries in `hinojs/client` | Opus, high | Fable, high |
| 5 | the back end of the store | Opus, medium | Fable, high |
| 6 | the pages | Sonnet, high | Opus, medium |
| 7 | tests, and a job in CI | Sonnet, medium | Opus, medium |
| 8 | what the store found in `hinojs/graphql`: fixed, or written down | Opus, high | Fable, high |
| 9 | the guides, the index of the examples and the site | Sonnet, medium | Opus, medium |

*Step 1, to find out.* Whether `@braceml/svelte` works with SvelteKit 3 and Vite 8, which `brace-store`
has not tried, and with `svelte-check`, so that a type error inside a template is still reported with
its line. How the pages reach Hino is known for routes: `docs/sveltekit.md` puts Hino inside SvelteKit's
server under `/api`, a `load` calls it through SvelteKit's own `fetch`, which stays in the process, and
the browser uses the same typed client over HTTP. To find out is whether all of that holds for the
endpoint of GraphQL: a `POST` for a query that only reads, the cookie, and the answer of the server
that the browser does not ask for a second time. If BraceML does not
work on these versions, that is fixed in BraceML first, and this milestone waits for it.

*Step 2.* The schema is written as an application would write it, with no thought for the types: an
interface or a union where the store has one (a line of the cart that is a product or a voucher),
scalars of its own (`Money`, `DateTime`), arguments, input objects and lists by cursor. Then every query
and mutation that the pages need, as GraphQL text, some twenty to thirty. These are the cases of step 3:
a design that cannot say one of them is not finished.

*Step 3.* Part 7 of M45 has the two halves and the list to settle, and it holds here. In short: the
server writes one file of types from the schema, and a query is an object whose answer plain TypeScript
infers, so the front end installs no generator and runs no watcher. What the store adds to that list:

- the types reach a `load` and from there the page: `PageData` of SvelteKit has the type of the answer
  with nothing written by hand between them;
- inside a BraceML template the fields of the answer are typed as in Svelte's own markup, which step 1
  shows or does not;
- the file of types is written by `store-api` and read by `store` in one workspace, the first way of
  part 7. A test fails when the file that is checked in is not the one the schema gives;
- how long `svelte-check` takes on the store with the types, against without them.

The rule that says the wish is met: in `store` no type of an answer or of an argument of the API is
written by hand, and none comes from a tool other than Hino. A check in CI looks for it: the package
has no generator among its dependencies, and a query with a field that the schema does not have fails
`svelte-check`. If the design finds that queries as objects cost more than they save, the second choice
of part 7 holds: Hino writes the file that `gql.tada` reads, and the queries stay text. The owner
decides between them on the findings, before step 4.

*Step 4.* As part 7 says. A minor version, with a section in `docs/graphql.md` and in `docs/client.md`,
and experimental for the reason above. The types that are inferred are tested as types, on the queries
of step 2.

*Step 5.* Resolvers are services, the database is `hinojs/drizzle` on PostgreSQL in the process, the
payment is faked as in `examples/shop`, and the mail is printed. Sign-in is as the tracker of
`integrations/` has it, unless step 1 finds a reason against it. It starts with one command and needs no
server beside it. The limits of M44 and the cost of part 3 are set to what the pages need and no more,
and a test has a query that is refused. Introspection and GraphiQL are for development only.

*Step 6.* Every page is BraceML, and every piece of data is a query of step 2: no route of the API is
called for data, except the upload. The pages are rendered on the server and work there without
JavaScript where a store should: the catalogue, a product, the cart and the checkout as forms. The
styles are the store's own and small; it is an example of the data, not of a design.

*Step 7.* The back end has tests of its own, as `examples/shop` has. The pages are tested in a browser
by the `e2e` package of `integrations/`: find a product, put it in the cart, sign in, pay, see the
order, and as the admin change the stock. `svelte-check` runs in CI, with the test of the types of
step 3. A job of its own, so that the examples of the package stay fast.

*Step 8.* While steps 5 and 6 are built, a list is kept in this file: what `hinojs/graphql` made hard,
what its guide did not say, and what an error looked like on a page. Each item is then fixed, as a patch
or a minor version of its own, or goes to the part of M45 that it belongs to, with the reason. Expected,
and not known: access in resolvers without part 4, a list by cursor together with the cost, and scalars
of the application's own.

*Step 9.* `docs/graphql.md` and `docs/sveltekit.md` each get a section that points to the store,
`docs/views.md` says that BraceML also writes the pages of a SvelteKit front end and where to see it,
and `docs/examples.md` and `docs/comparison.md` get their lines. The page of `brace-store` on the site
is not changed: that store stays the comparison of BraceML with HTML.

Not planned: a real payment provider, a design system, translations, and the store as a starter of
`create-hinojs`. Subscriptions and guards on a field wait for parts 5 and 4 of M45.

*Done when* the store starts with one command and passes its tests in CI; every page takes its data
through GraphQL with types that Hino gives, and the check of step 3 passes; the types are released and
in the guides; and every item of the list of step 8 is fixed or has its place in M45.

*Steps 1 to 7 are done, on 2026-12-27.* The trial; the schema and 31 operations; the typed operations (28
said exactly as objects, 3 another way); the back end; the pages; tests and CI. `store-api` has 222 tests,
six browser tests with Playwright run against the store built with each set of operations, and the CI job
`store` passes on GitHub.

*Step 8.* The list is `integrations/store-api/FOUND.md`, section "Triage". Items 1 to 9 are fixed in 0.56.0
and 0.56.1. Items 10 to 19, gaps of the guides, are being written into them. Items 20 to 26 are wishes,
below. Four are withdrawn. The typed client had six gaps of its own (`integrations/store/TYPES.md`). 0.57.0
closed five: the messages, the selection that conditions left empty, a type for the arguments of a field
(`ArgumentsOf`), the wrong advice for an extra argument, and `slug && {...}` with a string. The sixth is below.

*Decided by the owner on 2026-12-27:* Hino keeps its own generated types and the object form, and also sends
the typed documents of gql.tada and other tools. Released as 0.57.0 (`gql.send`, `gql.listen`, a printer of
its own, `TypedDocument`), 0.58.0 (`createGraphqlClient` without the file of the schema) and 0.58.1 (options
in the place of a document's variables are refused, a bug that the store's second set found). The store
has its 31 operations twice, as objects (the default) and as gql.tada text, switched with
`STORE_OPERATIONS=tada`. A test compares the answers (`integrations/store/TADA.md`).

*Step 9 done on 2026-12-28, and M49 with it.* The store is in the guides for GraphQL, SvelteKit and views, in the
index of the examples and in the README of `integrations`, and each of its packages has a README. Ten gaps of the
guides that the store found (items 10 to 19 of `FOUND.md`) are closed. The site was generated again and the
live pages were checked.

*The wishes done on 2026-12-28, as 0.59.0:* items 20 to 26 of `FOUND.md`. The store uses `defineLoader()`, the
option `scalars`, `graphqlCost()`, the logger of `memoryDatabase()`, and `paginate()` for one of its lists
(`integrations/store-api/FOUND.md`).

Still open:

- From the move to 0.59.0: `paginate()` takes no `with`, columns or extra fields, and its cursor has no direction.
  These keep the store's other lists by hand.
- From the move to 0.59.0: `checkValue()` takes no `detail`, so the store kept its own check.
- From the move to 0.59.0: a loader of `defineLoader()` written in the call has no name in errors without the option
  `name`, and the example of the guide has none.
- TYPES.md: `extensions.reason` and `extensions.issues` of an error are `unknown`, so the store casts them.
- TYPES.md: in the object form, a spread of a fragment constant replaces a key and does not merge it, without
  an error. `CheckoutDetails` joins `lines` by hand.
- TADA.md: `send` of a subscription and `listen` of a query are no error at the call, since the type of a
  document does not say which it is.
- Known and not Hino's: gql.tada's `A[] & B[]`, `null` for a value with a default, and its `__typename` that
  the answer does not have (TADA.md).
- TADA.md: the store's switch uses `typescript.config`, which SvelteKit 3.7 calls deprecated.
- TADA.md: documents of GraphQL Code Generator are only checked as types, and no real editor was tried.
- Not verified anywhere: the store on a real PostgreSQL server and with real concurrency, behind a proxy, and
  with a screen reader.

**M50. The audit of 0.58.1.** Added on 2026-12-28, from `AUDIT-0.58.1.md` (11 high, 26 medium and 22 low
findings, four groups about the documentation and the tools, six proposals). The findings are claims until
they are tried, as in M37: each step first reproduces its findings on 0.58.1, then fixes those that hold with
a test that fails without the fix, and names those that do not hold with the reason. Read in the code before
the plan was written: H1 to H5, H7 to H9, H11, D1, M1, M8, M12 and M18. H8 was run.

| Step | Findings | Where | Builds | Reviews |
| --- | --- | --- | --- | --- |
| 1a | H1 (mutations only), H2, M15, M16, M18, frame headers for GraphiQL | GraphQL, its client | Opus, high | Fable, high |
| 1b | H4 (wildcards), H5 (no `Content-Type`), H6 (parts 1 and 2), H7, M1, `openapi()` as a mount, frame headers for Swagger UI | `app.ts`, `src/http`, OpenAPI | Opus, high | Fable, high |
| 1c | H9, M10, a test that keeps H8 away | WebSockets | Opus, medium | Fable, high |
| 1d | H11 (the accepted parts), D1 | workflows, scripts | Sonnet, medium | Opus, medium |
| 1e | `mcp()` as a mount (M17) | MCP | Opus, high | Fable, high |
| 2a | M2 to M6 | Cloudflare, the container, SSE | Opus, medium | Opus, high |
| 2b | M7, M8, M9, M13, M14 | both auth plugins, JWT, BraceML, mail | Opus, medium | Fable, high |
| 2c | M11, M12 (the `+` in a path, plain `http://`, the ETag) | uploads, S3 | Opus, medium | Opus, high |
| 2d | M19, M20 | MCP, the client, OpenAPI | Opus, medium | Opus, medium |
| 2e | M21 to M26 | Drizzle, outbox, stores, resilience | Opus, medium | Fable, high |
| 3 | the low findings, D2 to D4, a new `docs/security.md` | the rest | Sonnet, medium | Opus, medium |

Steps with the same number touch different files and can run at the same time. Step 1 is 0.60.0, since it
refuses what was accepted before (0.59.0 was released while this was planned; the steps are built on it). Step 2
is 0.61.0 if it adds or refuses anything, and a patch otherwise. Step 3 is a patch. When Fable is out of its
limit, Opus does its reviews.

Found while building, for step 3: `integrations/`, which the weekly audit now looks at, has 25 advisories (22
high, 3 moderate, on 2026-12-28), and that run fails until they are gone. All come from packages of
packages (`tar`, `minimatch` and `parse5`), so it takes `overrides` or an ignored advisory with its reason.
Also for step 3, from the last review of step 1: two mounts at one path boot, and only the first answers,
while `app.mounts()` lists both (stop the boot); and `guardedBy()` of the GraphiQL page takes a path that is
guarded at itself alone, in front of `files/:id?`, as guarded below too, which only refuses a boot that could
pass. And one user is not counted for a second time within a request, so a limit by user of a
guarded controller below the path of a public mounted router is not applied (older than M50). And a body that a guard or an `afterGuards` step puts in the place of the request is not
counted against `bodyLimit` (as before 0.58.1 too; the guide says so from step 1b on). And the browser test "two people work on a project" of the SvelteKit example failed once in CI
on a commit that changed only this file (`toHaveURL(/search=nothing/)`, run 52263986437). From the review of step 2e, both older than M50: a
`date()` column that holds `infinity`, a BC date or a year over 9999 gets a cursor that `paginate()` refuses,
and `relay.flush()` after `stop()` resolves when nothing is in flight.
From step 2d: the client cannot call a route with a literal `:` in a segment (`/items:batchGet` throws
`missing path parameter batchGet`).
The advisories of `integrations/` are ignored, each with its reason, in `integrations/pnpm-workspace.yaml`
(no newer version of what brings them in exists), and the browser test failed because it typed before the page
was hydrated. The SvelteKit example itself still overwrites what a user types into its filter before that
(`sveltekit/src/routes/projects/[id]/+page.svelte`).

*Not a bug, found while building step 2e* (a part of M26): the cache rests a store only after it timed out, not
after it failed at once. `docs/cache.md` says so, since an error that comes at once holds no request, and a
test keeps it.

Step 1 done on 2026-12-28, 0.60.0. Reviews by Fable found what the builders had left in it: aliases under
`__schema` that still passed every limit, `@Permission()` that was not asked again in a mutation, a limit by
user that a public MCP endpoint lost, and `openapi()` answering before a controller of the same path. All
are in the release, with an SQL injection through the `direction` of `paginate()` (since 0.59.0) that the
audit had not found.

Step 2 done on 2026-12-28, 0.61.0. Reviews found what the builders had left in it: brace-auth answering
`500` on another copy of Hono, a request that still ended without its hooks, a cursor over a JSON `null`, and
OpenAPI documents naming a route that does not answer. All are in the release.

Step 3 done on 2026-12-28, 0.61.1. Reviews found a new boot stop that refused working pairs of routers, a
client that sent `:version` where it had filled a parameter, and a false claim about ArkType in the new
security page. All are fixed in the release. *Left, since a fix would refuse what works today or is not small:*
a webhook id with a `.`, key checks of `memoryStorage()`, `defineMessages` translations that repeat the source,
`404` instead of `405` for other methods of an MCP endpoint, a publish timeout of the Redis transport, the
constraint names of two SQLite databases with the same tables, and the OpenTelemetry operation name of an outer
span after an error. Two narrow leftovers of the reviews: two routers that differ only in an exact `all()`
behind `use()` middleware stop the boot, and `flush()` between `drain()` and `stop()` resolves without looking.
Tests that fail now and then under load: `stores.workers.ts`, and "reads come through while transactions go on
and on" in `test/drizzle/sqlite.test.ts`.

*What the accepted high findings become.*

- **H1, mutations.** The guards of a field are asked again before each field of `Mutation`, where the
  loaders forget their rows already. The caller is still looked up once for a request, so the rule of the
  guide stays: sign-in and sign-out go alone in an operation.
- **H2.** Only `__typename` stays free. `__schema` and `__type` count for the depth, the root fields and
  the cost, with room for the query that GraphiQL sends.
- **M15, with proposal 3.** A default limit for the number of fields after the fragments are expanded,
  also when `cost` is off. With the defaults a query of about 400 tokens asks for about 10^8 fields: eight
  levels of fragments, each with ten aliases of the next.
- **H4, wildcards.** A path of a mounted router that its guards would not cover stops the boot: one with a
  `*`, an optional parameter at its end or a pattern with a `/`. A controller with such a prefix boots as
  before (0.44.0 has tests of it), and with `guardUnknownPaths` its guards are asked at the path in front
  of the `*` or the parameter too.
- **H5, first half.** A body without a `Content-Type` is a `415`. A form says more than strings only this
  way, so it is what a page of another site could send that a form cannot.
- **H6, parts 1 and 2.** The limit of the body is applied to every route with a `body` schema and to
  `@Options()`. A request that a step of a plugin replaces, in an app without middleware, is tried first.
- **H7.** `ownAnswer()` does not read `c.res` when it is set to `undefined`: reading it makes a response
  with the headers that `forgetBody()` is taking off.
- **H9.** A socket whose caller was signed out before it opened sends nothing of what waits for it. Another
  close, such as the handler's own `socket.close()`, still lets it arrive.
- **H10, M17 and proposal 1: `openapi()` and `mcp()` as a mount, as `graphql()` is.** Both get `guards` and
  `public`. The `guards` of the app run in front of the document, of Swagger UI and of the MCP endpoint
  unless it says `public: true`, and `requireGuards` stops the boot when it has neither. `middleware`
  stays. For MCP the check of the origin and the limit of the body stay in front of the guards, and a
  tool call still runs the guards of its route. M37 had declined this (step 1), when both guides said
  that the endpoints are open. Reversed by the owner on 2026-12-28: `graphql()` was built as a mount
  after that decision, so the three differed, and `requireGuards` promised more than it kept. An app
  whose guard reads a bearer token makes Swagger UI `public` or keeps `middleware` such as `basicAuth`,
  as a browser sends no token when it opens a page. Both Swagger UI and GraphiQL forbid being framed.
- **H11.** A prerelease is published under the tag `next`, not `latest`. The `pack` job runs the lint, the
  type check, the tests and `check:pack`. `create-hinojs` is published only when its version of `hinojs`
  is on npm. `integrations` goes into the weekly audit and into Dependabot.
- **D1.** The regular expression in `scripts/check-guides.mjs` is from before the package was renamed and
  lets every broken import of `hinojs/*` pass. Guides that fail once it is right are fixed in the same step.

*Not taken over.* For the next audit: each line has the reason, and a finding that comes again needs an
argument that is not answered here.

Found while step 1b was built, and moved here from its step:

- **M1, a number for `trustProxy` when the peer's address is unknown.** That the header is read then is
  documented (`docs/rate-limiting.md`) and tested, and the recipes for Lambda and Azure
  (`docs/runtimes.md`) depend on it: nothing there knows the peer. Refusing it would break them.

Decided before, and the audit has no new argument:

- **H3, a shared check of the refusals in front of the guards** (an optional `peek` of the store). M37,
  step 2: a round trip to the store for every request. The count is shared already, so each instance
  learns of the lockout at its next refusal: the limit plus one guess for each further instance in a
  window, and not an open door. The guide for rate limits gets this number if it does not have it.
- **H5, second half, forms only where a route asks for them.** M37, step 1. What keeps a page of another
  site out is in the authenticators (`crossSiteSafe`), and not in what reads the body.
- **H6, part 3, counting a body whose length is known.** M37, step 1, and measured in M38: it halves the
  speed of a small `POST`. A request with a wrong length over a service binding or `app.fetch()` is made
  by the application's own code, and a server reads no more than the length says.
- **`reply(200, null)` and the response schema** (a low finding). Declined in the second audit and in M37;
  it is under "Open items from finished milestones". The types refuse it.
- **A deep freeze of the configuration** (a low finding). M37, step 3.
- **Proposal 6, the adapters as packages of their own.** Decided on 2026-12-26: `hinojs` stays one package.
- **Upper bounds for the peer ranges** (D4) are not declined: they are step 4 of M47 and are not repeated here.

Does not hold:

- **H8, an unhandled rejection after the time for a handshake is over.** `Promise.race` listens to both
  promises, so a rejection of `next()` that comes later is handled. Tried on Node 26: none is reported.
  Step 1c keeps a test of it.
- **M10, an unbounded queue of messages that a socket sends.** The first handler that has to be waited for
  pauses the socket, so only what was read already can wait (measured: under 200 KB). Step 1c keeps a test.
- **H11, `--provenance`.** Trusted publishing adds the provenance by itself.
- **M12, `x-amz-acl` on a signed upload.** S3 refuses an `x-amz-*` header that is not signed. The
  `Content-Encoding` is known: `get()` refuses such an object on purpose and says why, and the one who
  uploads spoils only the own object.
- **The scripts of the locks without `redis.replicate_commands()`** (a low finding). From Redis 5 on, the
  effects of a script are what is replicated.
- **`sideEffects` and `READS_NO_ROLES.add()`** (D4). A module of which an export is used keeps its
  statements. Only a module that nobody uses is dropped, and then nothing needs what it would have added.
- **Proposal 5, a helper to test one service.** `createService()` and `startService()`, since 0.45.0.

Declined for what they are:

- **H1, the guards of a field for each event of a subscription.** The guide says that no guard runs for
  an event: the caller is looked up once when the stream opens, so a guard would answer the same.
  `Subscriptions` cuts the streams of a user whose right was taken away, and `maxAge` ends the others.
- **H4, the guards of a mounted router in front of routes below its path.** More guards are asked, never
  fewer. The guide for rate limits says it, and `docs/controllers.md` gets the sentence.
- **H10, Swagger UI refused in production.** GraphiQL is, as it needs introspection. Swagger UI shows only
  the document, and the documentation of a public API in production is an ordinary use. Behind the app's
  guards, which is the default from 0.60.0 on, it needs the gate even less.
- **H11, an environment with an approval for publishing.** The owner chose to publish without one on
  2026-12-27, and the workflow says so.
- **H11, a push that fails for an advisory in a development tool, and `bench/frameworks` in the audit.**
  The weekly run fails for them. The versions of the benchmark are fixed for its numbers and run nowhere.
- **D2, removing the old audits, `REVIEW.md` and the four design files.** They are what the milestones
  answer, and none is in the npm package. Each old audit gets a line that names the milestone which
  answered it, and `SECURITY.md` the reviews that it does not list.
- **D4, `llms-full.txt` and the sources in the source maps.** The guides are in the package for coding
  agents (M9), and the sources for a debugger.
- **D4, cancelling a run of CI for a newer push.** Every push goes to `main`, where each commit keeps its
  result.
- **`Accept-Language: de_AT`** (a low finding). An underscore is no language tag, and browsers write `-`.
- **Proposal 4, presigned POST policies for S3.** A new feature, and not every S3-compatible service takes
  them. It waits until an application asks, as the adapters for Azure and SQS do (M39, step 5).

*Step 3, `docs/security.md`* (proposal 2). The settings that matter for safety are in 29 guides, and no
page says what to switch on before production. The page is a list, each line with the option, what happens
without it and a link to its guide, and it repeats no guide: `requireGuards` and `guardUnknownPaths`,
`trustProxy`, cookies and requests from other sites, `bodyLimit` and what it does not cover, Redis, S3,
GraphQL, OpenAPI and MCP as mounts, WebSockets, and what the logs leave out. Then what Hino leaves to the
application, and the known limits that this milestone declines. It is written after step 1, whose mounts
change two of its lines, and it goes into the index of the guides, `llms.txt`, `for-agents.md` and the site.

*Done when* every finding of the audit is fixed with a test, or is named here or in its step with the
reason, the three releases are out, and the live site has the new guide.

**M51. The tracker with Angular, and torioki in three trackers.** Added on 2026-12-29 by the owner. Done on
2026-12-29. The tracker of `integrations/` is built with Next.js (React), SvelteKit and
Nuxt (Vue). Angular has no example at all. This milestone adds the tracker with Angular, and makes
[torioki](https://pavlovt.github.io/projects/torioki/), the owner's HTTP client with a cache, the client of
the trackers with React, Vue and Angular. The API, `integrations/api`, stays as it is, and so does the
tracker with SvelteKit.

What is known, read on 2026-12-29 in the documentation of torioki and not tried:

- Hino's typed client takes `api.fetch` of torioki as its `fetch`, and from 0.62.0 its `request()` gives a
  call that torioki's `query` takes as its source. `integrations/` is on `hinojs` 0.53.2 and has to move to
  0.62.0 or newer first.
- React has `useQuery()` and Next.js has `torioki/next` for the App Router. The tracker with Next.js is
  server components and server actions, so most of its calls are made on the server, where torioki keeps no
  answer of a signed-in user unless the call says whose it is (`scope`).
- Checked on 2026-12-29: torioki 0.24.0 has `query` and `action` in `torioki/vue` and `torioki/angular`,
  and `torioki/nuxt`, and the review of their server part is done. Nothing here waits for torioki any more.
- Confirmed by the owner on 2026-12-29: "React" and "Vue" are the trackers that exist, with Next.js and
  Nuxt. They go over to torioki; no new front end is built for them.
| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | A trial, thrown away after it: Hino inside Angular's server, so that one process answers the pages and `/api`; and torioki in each of the three, with a page that is rendered on the server and one call that is made in the browser. What it finds is written here before step 2 | Opus, high | the owner reads the result |
| 2 | `integrations/` on the newest `hinojs`, and the client of `tracker-api` made so that a front end can give it a `fetch` | Sonnet, medium | Opus, medium |
| 3 | `integrations/angular`: the pages of the tracker, with torioki. It passes `e2e/tracker.spec.ts` as the fourth project | Opus, medium | Fable, high: sign-in and whose answer is kept |
| 4 | torioki in `integrations/nextjs` and `integrations/nuxt`. Both still pass the browser test, and a test counts the requests that the cache saves | Opus, medium | Fable, high: one user's answer must not reach another |
| 5 | The guides: a new `docs/angular.md`, torioki in `docs/web-frameworks.md`, `docs/nextjs.md` and `docs/nuxt.md`, `integrations/README.md`, the index, `llms.txt`, `for-agents.md` and the site | Sonnet, medium | Opus, medium |

What torioki still lacks when the trackers are built is not built here: it is written down in torioki's
plan, with the code that showed it, as the store of M49 did for Hino. No version of `hinojs` comes from this milestone unless step 2
finds something to change in the client.

*Done when* four trackers pass one browser test, three of them through torioki, and the live site has the
guide for Angular.

*Step 1, done on 2026-12-29.* It works in all three: one process answers the pages and `/api`, with the real
`tracker-api`, and the server's calls stay in the process. 200 pages at once for two users and a visitor gave
none another's answer. Run as production builds with Angular 22.3, Next 16.5.3, Nuxt 4.7.1, `hinojs` 0.62.0
and torioki 0.24.0. For steps 2 to 4:

- A `request()` given to `query` was not handed over from the server: Hino adds `accept` to every call, and
  torioki left out any call with a header. Fixed in torioki 0.24.1, as the owner decided, so `tracker-api`
  needs no workaround; steps 3 and 4 use 0.24.1 or newer. A call to which Hino adds another header (one
  with a body, an app versioned by a header, headers of the typed client) still stays on the server.
- Calls of the typed client through `api.fetch` are cached and never handed over: they are for writes and for
  pages that only the server draws. What the browser needs goes through `query` or `client(url, call)`.
- **Only the clients of one request** (`provideTorioki`, `requestClient`, the Nuxt module). A client of the
  module whose `fetch` adds the visitor's cookie gave one user the other's list. No `scope` with them: an
  answer with one is not handed over.
- Set `staleTime`, or a guard and its page each ask `/api/me`. A guard reads what was handed over before it
  asks.
- Angular: `@electric-sql/pglite` in `externalDependencies`; `allowedHosts`, or every page is a `400`;
  `Cache-Control: private, no-store` by hand; `isMainModule` around `serve`, since `ng build` runs
  `server.ts`; its own not-found state, since a `404` answer leaves the HTML at "loading".
- Next.js: pages that only the server draws gain little from torioki. Step 4 decides which pages become
  client components with `useQuery`.
- Nuxt: `torioki/nuxt` is a direct swap, and `event.fetch` already answers in the process.
- Not tried: live changes for a second user, shutdown, a proxy, `e2e/tracker.spec.ts`.
- The client of `tracker-api` already takes a `fetch`, so step 2 is the move to the newer `hinojs`, done on
  2026-12-29.

*Steps 3 and 4, done on 2026-12-29*, with torioki 0.24.1. `integrations/angular` passes the browser test as the
fourth project, and Next.js and Nuxt call through torioki. Fable reviewed both and no answer of one user
reached another. What it found is fixed: Angular replaced an open page when one reload in the background
failed; Next.js kept a user's own write out of the kept answers when the change stream did not deliver; no
test had a second person on the same tab. Every answer under `/api` is now `private`, set once in
`tracker-api`.

**M52. The store with re-runes, in React, Vue and Angular.** Added on 2026-12-29 by the owner. Steps 1 to
3d and the guides of step 4 are done. Decided by the owner the same day: the stores are wanted, the trial in React comes first and lives in
the repository of re-runes (`D:\work\small\re-runes`), how it reaches GraphQL is the builder's choice, and
the other stores follow only after the trial is built and what it found in re-runes with GraphQL is fixed. The store with SvelteKit and BraceML (M49) stays as it is. The idea is the same
store with [re-runes](https://pavlovt.github.io/projects/re-runes/), the owner's runes for React, Vue and
Angular, on the same `store-api`. It would show re-runes more than Hino, since the Hino part is the same
each time.

The question was how well re-runes works with a GraphQL back end. Read on 2026-12-29 in the documentation
and the examples of re-runes and torioki and in the store; nothing was run:

- It works, and re-runes neither helps nor hinders GraphQL. `resource(source, fetcher)` takes any function
  that gives a promise. A query is `resource(() => variables, (variables, { signal }) =>
  gql.send(Document, variables, { signal }))`, with `createGraphqlClient` of `hinojs/client` and the
  documents of gql.tada that the store has in `operations-tada/`. The types come through unchanged.
- No example and no page of re-runes uses GraphQL, and both libraries say of themselves that they are new.
  Its shop example (`examples/shop-resource`, about 400 lines, in the three frameworks) has a fake REST
  server in the page.
- There is no cache by object, as urql and Apollo have. Each `resource` keeps its own answers, by its
  variables. A mutation that changes a cart does not reach a query that shows the cart: the code names the
  resources and calls `set()` or `invalidate()` on each. The store's schema is kind to this, since its
  mutations answer with the whole `Cart`, `Order` or `Product`, which `set()` takes when the query and the
  mutation select the same fields.
- A list by cursor works as one key for each page. A list that grows while it is scrolled is not there.
- The subscription `stockChanged` fits: `gql.listen` feeds `set()` of the resource.
- Server rendering is there in all three (`load()`, `dehydrate()`, `hydrate`), but the store with SvelteKit
  does every call on the server, in `load` functions and form actions. A store with `resource` fetches in
  the browser, so it is another design and not a translation.
- torioki does not belong under GraphQL. Every operation is a `POST` to one path: a query is cached only
  when its call says `cache: true`, and without that it counts as a write and drops the cache. Dropping by
  path means nothing with one path. So the store uses Hino's GraphQL client alone, and torioki stays with
  the tracker (M51).

The risk is the size, not the technique: three front ends of about 6,500 lines each, in Hino's repository,
that repeat one Hino feature. So the first step is small and decides the rest.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | The trial, in the repository of re-runes, as one of its `examples/`: the shop without the admin (catalogue, search with its suggestions, a product with its live stock, cart, checkout, sign-in, orders) in React with re-runes, on `store-api` unchanged. Its GraphQL part: `createGraphqlClient` of `hinojs/client` with documents of gql.tada, each query a `resource`, each mutation a function that calls `set()` with its answer or `invalidate()`, and `gql.listen` for the stock; no second cache. It gets `store-api`, a private package of `integrations/`, from a clone of Hino beside the repository of re-runes, as the owner decided; nothing is published for it. It is M61 of the roadmap of re-runes, and what it finds is M62 there. It passes the shop part of `e2e/store.spec.ts`. It reports the lines against the SvelteKit store, the requests, which resources each mutation has to name, and what is missing in re-runes and in Hino | Opus, high | Fable, high |
| 2a | What step 1 found in re-runes with GraphQL, fixed there (M62) and released as `@re-runes/*` 0.15.0 | Opus, high; the release: Sonnet, medium | Fable, high |
| 2b | What step 1 found in Hino, the four points below | Sonnet, medium | Opus, medium |
| 3a | `integrations/store-react`: the shop of the trial moves here, with the documents of the queries in a package of their own. It passes the shop part of `e2e/store.spec.ts` | Sonnet, medium | Opus, medium |
| 3b | The admin in `store-react`, with re-runes. It is the model of the two after it: which resources each mutation drops is decided here. The whole of `e2e/store.spec.ts` passes | Opus, medium | Fable, high: what an admin sees and what is kept after sign-out |
| 3c | `integrations/store-vue`, shop and admin, after `store-react`. The documents of the queries are shared; the rune files are not, since each imports its own package of re-runes | Sonnet, medium | Opus, medium |
| 3d | `integrations/store-angular`, shop and admin, after `store-react` | Sonnet, medium; Opus if it fails its review twice | Opus, medium |
| 4 | The guides and the site: `integrations/README.md` with the store as one back end and its front ends, `docs/graphql.md`, and a page in re-runes about GraphQL | Sonnet, medium | Opus, medium |

Decided by the owner on 2026-12-29, after step 1 and M62 of re-runes:

- The stores live in `integrations/`: `store-api`, `store` (SvelteKit, unchanged), `store-react`,
  `store-vue` and `store-angular`, and the documents of the queries in a package that all four read. They
  use the published `@re-runes/*` packages, 0.15.0 or newer, which holds what M62 fixed.
- They have the admin too, as the SvelteKit store does, and pass the whole of `e2e/store.spec.ts`. So step 3
  starts in React: the trial moves here as `store-react` and gets the admin, and Vue and Angular follow it.

A step built by Opus or reviewed by Opus goes to the `opus` agent, one built by Sonnet to the session or the
`sonnet` agent, and a Fable review to a reviewer that runs on Fable. 3c and 3d can run at the same time, each
in its own folder; the lockfile of `integrations/` is committed by one of them at a time.

*Steps 3a to 3d, done on 2026-12-29.* `store-react`, `store-vue` and `store-angular`, shop and admin, run the
whole of `e2e/store.spec.ts` on `store-api`, but for the test without JavaScript, which only the store with
SvelteKit can pass; the documents of the queries are `store-documents`. The reviews found, and the code now
has tests for: the previous visitor's name kept after a change of session in another tab; a late answer of an
older cart change over a newer one; pages with a user's data brought back by Back after a sign-out (the
tracker with SvelteKit had this too, from before these milestones); an admin who lost the role seeing the old
lists. Not verified: a browser other than Edge and Chrome for the pages kept for Back.

*Step 1, done on 2026-12-29*, in `examples/store-graphql` of re-runes. The answers and what re-runes has to fix
are under M61 and M62 of its roadmap. It runs on `store-api` unchanged. What it found in Hino, for step 2:

- Stopping `listen` of the GraphQL client by its signal throws, so leaving a page needs a `catch`: end the
  loop quietly, or say so in `docs/graphql.md`.
- `extensions` of a GraphQL error has no type for an application's own fields: a type parameter.
- `MIGRATIONS_DIR` and `DATA_DIR` of `store-api` are relative to the folder it is started from: resolve the
  first from the package.
- `stockChanged` does not give `inStock`, so the page computes it.

*Step 2b, done on 2026-12-29.* `listen` keeps throwing when its signal stops it, as `fetch` does, and the
guide says so and catches it. The fields are typed by an interface that an application adds to, not by a type
parameter, which `instanceof` would turn into `any`. `MIGRATIONS_DIR` is resolved from the package;
`DATA_DIR` stays where the app is started. `stockChanged` needed no change: a page selects
`product { inStock }`, which is read anew for each event, and `store-react` does so.

*Done when* the trial passes the browser test, what it found is fixed, and the stores that the owner
decided on in step 2 are built and pass it too.

*The closing audit of M51 and M52.* Asked for by the owner on 2026-12-29. When all the applications are built,
Fable 5.2 (high) audits how the work went, how re-runes and torioki performed in them, and what to improve in
each. Its raw material is `AUDIT-APPS-NOTES.md`; the report goes to `AUDIT-APPS.md`. Done on 2026-12-29; its twelve suggestions for torioki, re-runes and Hino
wait for the owner to choose.

**M53. What the audit of the applications asks for.** Added on 2026-12-29 by the owner: "Fix all found bugs and
implement all reasonable suggestions." The numbers are those of section 2 of `AUDIT-APPS.md`.

| Step | What | Builds | Reviews |
| --- | --- | --- | --- |
| 1 | torioki 0.25.0: a write of one's own loads once (1), and the status of a failed call is handed over (3). Built by a session of torioki's repository | that session | with step 2 |
| 2 | torioki, after 0.25.0: `followChanges` shared between pages (6), `api.send(call)` (7), `query.stop()` (9), what a server action dropped (10), and its size measured (12) | Opus, high | Fable, high |
| 3 | re-runes: a ticket for `set()` (2), a group that is cleared on Back and in other tabs (5), a resource that asks only while it is `on` (8), one rune file for three frameworks (4), the first read of deep state (12) | Opus, high | Fable, high |
| 4a | Hino: `refusalOf` and `serveApp` (11) | Sonnet, medium | Opus, medium |
| 4b | Hino: the test of the Cloudflare stores that fails now and then with "Body has already been read" | the session | with step 4a |
| 4c | The trackers: does a session that is renewed while a server renders a page reach the browser? Fixed where it does not | Opus, medium | Fable, high |
| 5 | The releases of the three | the session | |
| 6 | The applications use what is new, and their own code for it goes. Angular keeps answers longer than a second, Next.js does not load torioki where no page uses it, and a test counts the requests of a write | Opus, medium | Fable, high |
| 6b | A React app with re-runes and torioki together, asked for by the owner on 2026-12-29: the task tracker as a single-page app, in `integrations/react`, on a shared `integrations/tracker-client`, with a thin check of that package in Vue and in Angular. Its own steps and models are below | see below | see below |
| 7 | The flows of the audit are counted again, and the guides and the sites say what is new | Sonnet, medium | Opus, medium |

**Steps 1 to 5 are done** (2026-12-29): `hinojs` 0.64.0, `@re-runes/*` 0.16.0 and `torioki` 0.26.0 are on npm. The size of
torioki was measured and left as it is: the optional parts would save about 1.3 kB of 14.

**Step 6 is done** (2026-12-30), reviewed and fixed. For step 7: the request counts of Nuxt and Angular are to be measured
again, since a change of page now asks `/api/me`, and a tab that stays on its page can still write once as the person who
signed in in another tab.

**Open when the work paused** (2026-12-30), besides 6b and 7:
- CI of 6df761c was still running.
- Told to the session that works in torioki and re-runes: a shared `*.rune.ts` with no import of `@re-runes/core/runes`
  does not build with Vite and pnpm (`publicHoistPattern` in `integrations/` hides it), and a Next.js page loads twice
  after its own server action.
- The website was not checked in a browser after the last push of the guides.

**Pause after step 6**, asked for by the owner on 2026-12-29: 6b and 7 start when the owner says so.

**Started on 2026-12-30**, with `/execute-plan plan`. Decided by the owner then:

- The run takes everything open: 6b and 7, then M48, then the steps of M47 that need neither the owner, the owner's
  cloud accounts nor Drizzle 1.0.
- A fault of torioki or re-runes is fixed there, with a test first, and committed to `main`. The session publishes
  nothing to npm: the owner or the session of those repositories releases. Until then an app has a marked,
  temporary workaround. This replaces "released" in the rule below.
- `tracker-client` takes `bind` from a neutral entry, `torioki/re-runes`, which the plugin of re-runes reads as
  `torioki/re-runes/react`, `/vue` or `/angular`, as it reads `@re-runes/core/runes`. torioki had only the three
  entries, so a rune file had to name its framework. It is torioki 0.31.0 and `@re-runes/*` 0.19.0, both unreleased.
- Every app moves to torioki 0.30.0 and `@re-runes/*` 0.17.1 first, and its browser tests pass again. The stores
  have to, since the workspace hoists one copy of `@re-runes/*`; the trackers do so that R7 compares one version.

The state of the run is in `NOTES.md`.

**Steps 6b and 7 are done** (2026-12-30). 6b: `integrations/react`, `tracker-client`, `tracker-vue` and
`tracker-angular` run on torioki 0.31.1 and `@re-runes/*` 0.19.0, both released by the owner, with no bridge and no
workaround left; the guide is `docs/re-runes.md`, and the measurement is in `AUDIT-APPS.md`. 7: the flows were counted
again (`AUDIT-APPS.md`), the proxy of Next.js leaves a prefetch alone, so that it does not renew a session that the
browser then loses, and the board of SvelteKit waits for both of its calls. Open after it:

- A write on the board of Nuxt and of React asked once more than needed: the event of the change feed came before the
  answer of the write and dropped what was asked for after it. Fixed on `main` of torioki (029327e), in no release yet;
  the apps get it with the next version of torioki.
- A write on the board of Next.js still loads the project and its tasks twice.

**The steps of 6b, the React tracker with re-runes and torioki.** It starts after step 5, on the published versions:
the size work of step 2 changes how torioki's client is made, so an app written before it would be written twice.
The pages and the texts are those of the other four trackers, since the same browser tests run on all of them.

**Both libraries moved after this was planned** (noted by the owner on 2026-12-30). Before R1, read the changelogs of
the versions that are on npm then, and build on those: `torioki` 0.27.0 has `bind(api)`, so the app names its client
once and writes `query`, `action` and `stream` without it. `torioki` 0.28.0, not released on 2026-12-30, adds a
`resource` of `bind(api)` on `bindResource` of `@re-runes/*` 0.17.0: a write of the client has it asked for again. If
both are out by then, R2 uses them where they fit, and R8 compares `query` with that `resource`, not with the plain
one. A sample or a rule of this plan that the new versions make wrong is corrected in the plan first.

**One full app and two thin checks** (decided with the owner on 2026-12-30, in place of three full apps). What is
new in 6b is torioki inside re-runes, and that is in rune files, which no framework owns. re-runes in React, Vue and
Angular is covered by the three stores, on one `store-client`. Two more full trackers would be the pages of R3 and
R4 written twice more, on the same rune code. What one React app cannot show is where the life of a framework's
component meets torioki's work: a `query` that stops when its component goes, a change of `followChanges` that
arrives outside Angular's change detection, Vue's proxies around what torioki returns, and the build. So the data
of R2 is a package of its own, `integrations/tracker-client`, as `store-client` is, and V1 and A1 check it in Vue and
in Angular with one page each.

| Step | What | Done when | Model | Review |
|---|---|---|---|---|
| R1 | The frame: `integrations/tracker-client`, a package of rune files as `store-client` is, and `integrations/react` with Vite, the plugin of re-runes and React's compiler, as `store-react` has it. `server.js` gives the API of `tracker-api` and the built app with `serveApp`, and the headers and hidden files are checked. The CSS of the trackers, in the workspace, `pnpm build` and `typecheck` | the built app opens, `/api/me` answers, an unknown `/api` path is a 404 of the API | Sonnet, medium | with R2 |
| R2 | The data, in the rune files of `tracker-client` and without a page or an import of a framework: torioki's client with the types of the API, the address as state, the session, a `query` each for the projects, a project, its tasks and a task, and an `action` for each write. The changes of a project come through `followChanges` with `writeId`. Nothing of one person is left after a sign-out, in another tab, or on Back | unit tests: a write is one request and one load, another person's change loads once, a stop aborts, a refusal is shown with its fields, and a second account sees nothing of the first | Opus, high | Fable, high |
| R3 | The pages for signing in and up, the list of projects, the header with the sign-out and its failure, "Not found" | each works in a browser, with labels and errors as the tests ask | Sonnet, medium | with R6 |
| R4 | The board with its filters in the address, the task with its comments and files, the settings with members and the deletion. What somebody has typed stays when a change of another person arrives | the same | Opus, medium | with R6 |
| R5 | The browser tests: `tracker.spec.ts`, `back.spec.ts` and `cache.spec.ts` run on this app too, with a fifth port, and in CI. The two checks that need a server that renders (the status 404 of a page, and the content in the first HTML) get the form of a single-page app: the page says "Not found". `session.spec.ts` is left out: the browser calls the API itself, so a renewed cookie reaches it. One test counts the requests of a write | all pass three times in a row, and the other four apps still pass | Opus, medium | with R6 |
| V1 | The check in Vue: `integrations/tracker-vue`, with Vite and the plugin of re-runes as `store-vue` has it, on `tracker-client` unchanged. The sign-in and the board with its live changes, and no other page. The tests of R2 that are about the life of a component run again through a mounted Vue component | those tests pass: a component that goes aborts its request, another person's change loads once and is shown, and nothing of one person is left after a sign-out. One browser test, on a port of its own and in CI: the change of another person appears on the board | Opus, medium | with R6 |
| A1 | The same check in Angular: `integrations/tracker-angular`, as `store-angular` is built, on `tracker-client` unchanged. A change that arrives through `followChanges` is shown without a click or another event | the same tests through a mounted Angular component, and the same browser test | Opus, medium | with R6 |
| R6 | The code review of the finished app, of `tracker-client` and of the two checks, asked for by the owner: all of its code and tests, for faults, data of one person that another could see, requests that are not needed, wrong use of re-runes and torioki, and code that is harder than it has to be | each finding is fixed or answered with a reason, the tests pass again, and Fable has seen the fixes | Fable, high; the fixes Opus, medium | Fable, high, of the fixes |
| R7 | The measurement: requests and loads of the audit's flows, the size of the bundle and the lines of code, beside the four trackers, and torioki's `query` beside `resource`. What was awkward goes to `AUDIT-APPS-NOTES.md` | a table in `AUDIT-APPS.md`, with the commands that give it | Sonnet, medium | the session checks the numbers |
| R8 | The guide: when to take `query` of `torioki/re-runes` and when `resource`, with code from the app. A page in Hino's docs, the README of `integrations/`, and links from the re-runes pages of both libraries. The sites | the live pages have it | Sonnet, medium | Opus, medium |

- R1 and R2 are one after the other. R3 and R4 run at the same time, each in a worktree of its own, because they
  touch different pages. R7 and R8 come after the review of R6 and its fixes, so what they measure and show is final.
- V1 and A1 start after R2 and run beside R3 and R4, each in a worktree of its own: a fault of `tracker-client` that
  only one framework shows is then found before the pages of React are built on it. Their browser test joins R5.
  Neither changes `tracker-client` for its framework: what does not work unchanged is a fault of re-runes or torioki.
- After R7 the owner decides on a second full tracker. It is built only if V1, A1 or the React app showed faults that
  depend on the framework, and then in Angular first, which differs most from React. `integrations/angular`, the
  tracker with torioki alone, stays as it is.
- A fault found in torioki or re-runes is fixed there and released, and not worked around in the app. The session does
  that, with a test in that library first.
- The app, `tracker-client` and the two checks are not published to npm and need no version of their own.

6b is the tracker and not the store: the store speaks GraphQL, where every operation is a `POST` to one path, and
torioki keeps and drops answers by path (see M52). The tracker's API is REST, which is what torioki is for.

Left out: packages of torioki for each framework, only to make the lockfile of a workspace shorter. A suggestion
that proves not worth its cost while it is built is left out too, and the reason is written here.

### Open items from finished milestones

- M41: an upload read into memory is about 2.4 times slower than on Fastify in the benchmark,
  where `formData()` copies the body. Not changed: the copies are made by Hono's `parseBody()`
  and by `formData()` itself. Another parser would change what is read and refused, and
  `c.req.raw.formData()` would leave nothing for whoever reads the body again. `uploadParts()`
  is the way around it.
- CI runs `pnpm test:e2e`, Node 26 and the `postgres` job, and all of them pass on GitHub
  (run of 2026-12-23, at 0.23.0).
- `hinojs` 0.47.0 and 0.48.0 are on npm.
- Tests that fail now and then on a developer's Windows machine, seen on 2026-12-27:
  "reads an upload as it arrives, up to the limit" of `test:workers` (about one run in ten, also
  at 0.49.0: the 413 comes before the body is read, and the client may see the connection reset
  instead), and, under load, two of `examples/shop/servers.test.ts`. CI passes them. Under load on the same machine, now and then also: the hooks of
  `test/storage/storage.test.ts` and of the server examples run out of time, and in `test:workers`
  the bundle tests, two tests of the shared stores and one of the WebSockets. All pass alone.
- Two tests that measure memory are sensitive to load and are to be made steadier. Each failed once on
  2026-12-27 and passed when run again: "nothing over the limit is held in memory"
  (`test/http/body-limit-server.test.ts`, on a developer's machine) and "memory stays flat while a large file
  goes through" (`test/upload/upload.test.ts`, in CI's coverage job, 110 MB against a bound of 100).
- A `not_null_violation` (`23502`) stays a `500` in `databaseErrors()`: PostgreSQL names no
  constraint to map it by, and a missing value is the application's to say in its schema.
- `reply(200, null)` on a route whose `responses` has a schema for 200 sends an empty 200 (L3 of
  the second audit). The types refuse it, and a test has it that way.
- Two gaps in how a stream ends, found by the reviews of 0.56.0 and 0.56.1 and not fixed. Both are in
  `src/http/sse.ts`, for GraphQL subscriptions, and the second for `@Sse()` too.
  - A client that leaves while a `@ResolveField()` of an event is still running: `onRequestEnd` runs
    before that field is done, so what the field still uses may be given back. Seen in a test that was
    not kept. Waiting for the pending `next()` would make a hand-written iterator whose `next()` never
    settles take all of `streamGrace`; the runner would have to follow the running event itself.
  - A `finally` that throws while the source still runs `next()`, as with a handler that waits on the
    signal or on `feed()` when the client leaves, is not logged: the error rejects the pending
    `next()`, which is ignored after an abort. Logging it needs a rule that leaves out the
    `AbortError` that a handler throws to stop. Read in the code, not reproduced.
- On libSQL from a file or in memory the process can crash, for `libsql` 0.5.29 can close a connection
  twice (libsql-js#247, see the guide on repositories). Also seen in CI: `test/drizzle/sqlite.test.ts`
  on Windows with Node 22, at 0.56.0. It goes when a fixed `libsql` is out.

Left open by the run of 2026-12-30 and 2026-12-31 (0.65.0 and 0.66.0):

- M47 step 7, the shop test: under four parallel copies `examples/shop/servers.test.ts` fails on the second pass
  with `55P03` (lock timeout, `lock_timeout: 5_000` in `examples/shop/database.ts`) on a row of `orders`, and its
  `afterAll` runs out of 60 seconds. It may be a real fault of `AbandonedOrders.cancel()`
  (`examples/shop/orders/abandoned.ts`), not only load. A change that made the test accept a `503` was not
  committed, since it would hide a lock timeout; it is kept outside the repository, in
  `D:\work\ai\hino-notes\shop-servers-test.diff`. The items of `test:workers` of that step were not looked at.
- "nothing over the limit is held in memory" (`test/http/body-limit-server.test.ts`) still fails under load after
  b4a0df1: in three full runs of 2026-12-31 with `read ECONNRESET`, and it passes alone. The same run once had a
  20 second timeout in "the entries: neither driver is loaded" (`test/drizzle/sqlite.test.ts`) and a failure of
  "one that cannot be sent does not hold up the others" (`test/outbox/on-libsql.test.ts`); both pass alone.
- M47 step 1: `testDatabase` and `TestDatabaseOptions` of `hinojs/drizzle` are deprecated and still there. Removing
  them breaks an application that uses them, so it is a minor version of its own, before 1.0.
- M47 steps 3 and 5 were assigned to Opus, which was out of quota, and are not started.
- M47 step 6: nothing ran on a deployed Cloudflare Worker, on an Azure host, on Lambda in AWS, or against S3 of
  AWS or R2. These need the owner's accounts. `pnpm check:lowest` leaves out `create-hinojs.test`, the server test
  of `otel`, `examples/prisma` and three single tests, for reasons that its script names.
- M48 step 2: what the question for the id of the transaction costs was measured on 2027-01-02 (see the step). The
  audit of 2027-01-02 read `src/outbox/relay.ts` line by line and found A-3, fixed in 0.67.0.
- The guide for Prisma does not say that 7.10.1 has two open advisories.
- M53: the fix of torioki for the request that a write on the board of Nuxt and of React asked too many (029327e)
  is on its `main` and in no release. `indexedDBStore` of torioki and Hino's stores ignore `except` of
  `deleteTags`. A write on the board of Next.js loads the project and its tasks twice.
- `CLAUDE.md` does not name `check:api` and `check:lowest` among the checks of CI. `check:api` asks for a
  changelog line that names the changed export in backticks, also when the change only adds: the owner may want
  that rule looser.
- The merge commit 8dfe5a2 has a folder of the developer's machine in its message. It is pushed and was not
  rewritten.
- The developer's machine: drive D: is a hard disk that holds the repositories and Docker's image, and under load
  the tests time out there. A run that counts is made on a copy on the SSD, with PostgreSQL in memory
  (`--tmpfs /var/lib/postgresql/data`).

### Order of the open milestones

The move to Hono 5 came before all of them and is done, so everything below is built and
tested on the version applications use.

1. **M13**, done.
2. **M10** (streaming), **M9** (docs for agents) and **M20** (examples for agents), done.
3. **M21** (Drizzle), done. It uses M20's shape and CI for examples and M13's
   `mapError`, and it belongs in the first release, because nearly every application has
   a database.
4. **M14** and **M15**, done.
5. **M22** (plugin additions), done. It came before the two plugins that are still to be
   written, M11 and M12, so that they are built on the interface a third party gets.
   Its addition, `Plugin.middleware`, is done too.
6. **M23** (`hino/drizzle`), done.
7. **M16**, **M17**, **M19**, **M11** and **M12**, done.
8. **M24** (`hino/auth`) and **M25** (`hino/better-auth`), done. M25's probe was done
   before M24, so M24's key was written knowing the session's type.
9. **M26** (database additions), done.
10. **M27** (rate limiting), **M28** (uploads) and **M29** (OpenTelemetry), done.
11. **M30** (cache), done.
12. **M31** (locks, idempotency), done, before **M32** (outbox, webhooks), done, whose consumers need it.
13. **M33** (WebSockets), done. **M34** (storage), done.
14. **M35** (tasks), done. **M36** (smaller additions, permissions), done.
15. **M37** (the audit of 0.41.0), then **M38** (performance), whose measuring can start once
    step 1 of M37 is released.
16. **M39** (running in the cloud): its steps 1 and 2 need nothing that is open and can come at
    any time, the others after step 2 of M37.
17. **M41** (against other frameworks), after M37, M38 and M39 and before v1.
18. **M18**, then **M40** (Cloudflare), which starts from M18's smoke test on Workers.
19. **M42** (retries, timeouts, a circuit breaker) needs nothing that is open and can come at any
    time; before M18 it must use nothing that is only on Node.
20. **M43** (SQLite), after step 1 of M40. It no longer waits for the final Drizzle 1.0; its step 1 is done.
21. **M44** (`hinojs/graphql`), done. It needs nothing that is open. It comes last of these, since no
    application uses GraphQL yet and the guide covers the need until one does; before M18 it must
    use nothing that is only on Node.
22. **M45** (`hinojs/graphql` past its core), after M44, its parts in their own order. Part 5 over
    sockets on Cloudflare waits for step 4 of M40.
23. **M46** (performance of error answers, uploads and events), after the open items, which change
    the same files; step 1 first.
24. **M49** (a store with SvelteKit, BraceML and GraphQL), before M47 and M48, as the owner decided on
    2026-12-27. It needs M44 and parts 1 to 3 of M45, which are done, and it builds part 7 of M45
    before part 4.
25. **M47** (ready for 1.0), last, since every milestone before it may still change an export. Its
    step 2 can come at any time, and is worth having early. Step 8 waits for Drizzle 1.0 and step 9 for
    time.
26. **M48** (other ORMs). Steps 1 and 4 need nothing that is open and can come at any time. Steps 2 and
    3 come with step 1 of M43 or after it, since both change how the outbox reaches the database. It
    adds, so 1.0 does not wait for it.
27. **M50** (the audit of 0.58.1), before M47 and M48: its step 1 is a security matter, and it changes
    exports that M47 would freeze.
28. **M51** (the tracker with Angular, torioki in three trackers). What it needs is out: `hinojs` 0.62.0
    and torioki 0.24.0. It adds examples, so 1.0 does not wait for it.
29. **M52** (the store with re-runes). Step 1 is built, in the repository of re-runes. Step 3 comes after
    M51, since both change `integrations/` and its browser tests.

Decided on 2026-12-26: M18 and M40 are built before v1 after all, since a change that they need in the
core is cheaper now. Step 5 of M39 (adapters for Azure and SQS) stays out until an application asks. No
1.0.0 at the end of this list: that is a decision of its own. M47 prepares it and does not take it.

### Models for the open milestones

Chosen on 2026-12-25 from Anthropic's guides on choosing a model and on effort. Opus 5.6 and
Sonnet 5.6 start at `medium` and go higher only where it is worth the cost; Fable 5.2 starts at
`high`. Fable costs twice what Opus does, and Opus twice what Sonnet does. So: Sonnet for work
that is well scoped once its interface is settled, Opus for work that reaches into the core or
runs concurrently, and Fable for the design that is hardest to change later and for the
review of what is a security or a data-loss matter.

| Milestone | Builds it | Effort | Reviewed by | Why |
| --- | --- | --- | --- | --- |
| M27 rate limiting | Opus | medium | Fable, high | reaches into the request order; a trusted header is a security matter |
| M28 uploads | Opus | medium | Fable, high | streaming and limits on hostile input |
| M29 OpenTelemetry | Opus | medium | Opus, medium | touches HTTP, queue, cron and events, and must cost nothing when off |
| M30 cache | Sonnet | high | Opus, medium | small interface; the races of `getOrSet` need more than `medium` |
| M31 locks, idempotency | Opus | high | Fable, high | concurrency; a mistake runs a payment twice |
| M32 outbox | Opus | high | Fable, high | a mistake loses or repeats jobs, and a test seldom shows it |
| M32 webhooks | Sonnet | medium | Fable, high | one guard, but a signature check |
| M33 WebSockets | Design: Fable. Build: Opus | high | Fable, high | the largest new interface, across guards, client and instances |
| M34 storage | Sonnet | medium | Opus, medium | one interface and adapters; the path rules of the disk adapter get the review |
| M35 tasks | Sonnet | medium | Opus, medium | mostly `createApp` without `listen`, and a guide |
| M36 permissions, authenticators | Opus | medium | Fable, high | access control |
| M36 the rest | Sonnet | medium | Opus, medium | separate, well-scoped changes |
| M37 to M52, without M18 | see their tables | | | a model for each step |
| M18 other runtimes | Sonnet | medium | Opus, medium | CI and smoke tests |

If a step fails its review twice, it goes up one effort level, and then to the next model.
Milestones are built one at a time: nearly all of them change `package.json`, the guides'
index and the changelog.

## Performance rules

- No scanning and no reflection: controllers are listed explicitly, metadata is read once.
- Singletons are built at boot; nothing is resolved per request unless a service opts into
  request scope.
- The per-route chain is assembled at registration; an unconfigured feature costs nothing.
- Response filtering can be switched off per app for hot paths.
- Views are compiled at boot; a request only runs the compiled function.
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
- **Agent docs (M9):** `npm pack` lists the guides and `llms.txt`; every link in
  `llms.txt` resolves.
- **Streaming (M10):** a test reads the events from `app.request()`; aborting the request
  runs the generator's `finally`; `close()` ends an open stream within the grace period.
- **Views (M11):** a page rendered through `app.request()`; boot fails for a view that
  does not exist; a `NotFoundException` on an HTML route renders the error view with
  status 404.
- **MCP (M12):** a client from the official SDK lists the tools and calls one; a guarded
  tool without credentials is refused; invalid input comes back as a tool error; a route
  without `@Tool` is not listed.
- **Database (M21):** the example's tests run on PGlite with the committed migrations
  applied: a user is created and read back without `passwordHash`, a second user with the
  same email is a 409, `/health` reports the database, and `close()` closes the client.
  `drizzle-kit check` passes, and `drizzle-kit generate` writes nothing, which proves the
  migrations match `schema.ts`. The guide's TypeScript blocks compile (M20).
- **Core extension points (M13):** a mapped domain error answers with its status as
  problem+json; a middleware class receives an injected service; a typed key read in a
  handler has the type the guard set (a type test); `onRequestEnd` runs once per request,
  in reverse order, and receives the error when the handler threw.
- **Contracts and routing (M14):** an invalid cookie is a 400; a body over the limit is a
  413; `text/plain` to a route with a `body` schema is a 415; two versions of one route
  answer on their own paths or headers and both appear in the OpenAPI document.
- **Operations (M15):** readiness answers 503 after `close()` starts while liveness stays
  200; the access log has one line per request with the request id.
- **DI additions (M16):** `injectAll` returns every multi-provider in registration order;
  two services that reach each other through `inject.lazy` boot and work.
- **More than one instance (M17):** two apps sharing one lock adapter run a cron job once.
- **Other runtimes (M18):** the smoke test passes under Bun, Deno and workerd in CI.
- **Cloudflare (M40):** the example runs on workerd in CI; each store passes the tests of the
  Redis one.
- **Resilience (M42):** a call that hangs ends at its timeout and its signal is aborted; a call
  that fails twice and then answers is made three times; an open breaker refuses without calling,
  and lets one call through after its rest.
- **SQLite (M43):** the repository's tests pass on PostgreSQL and on SQLite in CI.
- **GraphQL (M44):** an error in a resolver is in the log and not in the answer; a field that is
  not nullable and fails is a `200` with `errors`; a query sent as a form, in the URL, or deeper
  than the limit is refused before it runs.
- **GraphQL past the core (M45):** 50 books with their authors are two queries to the database; a
  flat query over the cost limit is refused before it runs; a field without a guard stops the boot
  under `requireGuards`, and a refused field leaves the others answered; a subscription gets its
  events in order and ends at shutdown; a query for a field that the schema does not have fails
  the type check, and the file of types that is checked in is the one the schema gives.
- **Starter (M19):** a project made by `create-hino` installs, type-checks and passes its
  own test in CI.
- **Examples for agents (M20):** every example type-checks and passes its own test in CI;
  the guides' code blocks compile; `npm pack` lists `examples/` and `llms-full.txt`; a test
  compares the folders in `examples/` with the links in `examples/README.md` and
  `llms.txt`, so none is left out. Before a release, by hand: a coding agent in an empty
  project, with Hino installed and no other instructions, is given three tasks (a
  resource with validation and a 404, a guarded route with its test, a cron job that puts
  work on a queue). The result must type-check, pass its tests and use nothing from Nest.
  Each failure becomes an example, a wrong and right pair or a better error message.
- **Benchmark:** `pnpm bench` prints the comparison table; result recorded in the README.
- **Rate limiting (M27):** the request over the limit is a 429 with `Retry-After`; two apps on
  one store share the count; a forged `X-Forwarded-For` changes nothing without a trusted
  proxy.
- **Uploads (M28):** a body over the default limit is a 413; a file too large or of another
  type is a 400 that names its field; memory stays flat while a large file is streamed.
- **OpenTelemetry (M29):** with an exporter in memory, a request that adds a job gives one
  trace with both spans; `pnpm bench` shows no cost without the plugin.
- **Cache (M30):** many callers of one key run the function once; an entry ends with its
  lifetime; a tag drops its entries in two apps.
- **Locks and idempotency (M31):** only the owner releases a lock; two equal requests at the
  same time run the handler once; two callers with the same key do not meet.
- **Outbox and webhooks (M32):** a transaction rolled back sends nothing; a crash between the
  commit and the sending loses nothing; a wrong or old signature is refused.
- **WebSockets (M33):** a guarded socket without credentials is refused before the upgrade; an
  invalid message does not reach the handler; `close()` ends open sockets.
- **Storage (M34):** one set of tests passes on every adapter.
- **Tasks (M35):** a task runs with the app's services, and the process ends by itself
  or says what keeps it alive.
