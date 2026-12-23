# Plan: Hino, an application layer for Hono

**Hono 5. Done on 2026-12-23, as 0.6.0.** The peer range is `hono ^5.0.0` and
`engines.node` is `>=22.12`, Hono 5's own minimum. Hono 4 is not in the range: only one
major version is tested, and an application on Hono 4 stays on Hino 0.5. No source file
changed. `@hono/node-server` 2.1 and `@hono/swagger-ui` 0.6 already accept Hono 5. On Hono
5.0.4: `pnpm typecheck`, `pnpm test` (57 tests), `pnpm test:toolchains`, `pnpm test:e2e` and
`pnpm bench` pass; the BullMQ test needs Redis and was not run. Every `hono/*` module named
under "Hono middleware for what Hino does not build" exists in Hono 5.

Status on 2026-12-23: all milestones, M0 to M8, are done (core, HTTP, contracts, guards,
lifecycle, Node, testing, config, schedule, events, OpenAPI, queues, typed client), with docs and
the site section. Open: publishing to npm, a benchmark against Nest, adapters for other runtimes.
Nothing is published to npm. The version follows the milestones: 0.5.0 after M8, 0.6.0 for
Hono 5, 0.7.0 for M13, 0.8.0 for M10, 0.9.0 for M9 and M20, 0.10.0 for M14, 0.11.0 for M15, 0.12.0 for M16, 0.13.0 for M22, 0.14.0 for its addition, `Plugin.middleware`, 0.15.0 for M17, 0.16.0 for M19.
M9 to M12 (docs for coding agents, streaming, BraceML views, MCP) were added on 2026-12-23.
M10 (streaming) is done (0.8.0). M9 is done (0.9.0). M11 and M12 are not started.
M13 to M19 (gaps found in a review of the code on 2026-12-23) were added the same day.
M13 is done (0.7.0). M14 is done (0.10.0). M15 is done (0.11.0). M16 is done (0.12.0). M17 is done (0.15.0). M19 is done (0.16.0). M18 is not started.
M20 (examples for coding agents) was added the same day and is done with M9 (0.9.0).
M21 (a guide and an example for Drizzle and Drizzle Kit) was added the same day and is done.
It has no version of its own. M11 and M12 are open; see "Order of the open
milestones".
M22 (plugin additions and a guide for writing a plugin) and M23 (`hino/drizzle`, a
repository layer for Drizzle) were added the same day. M22 is done (0.13.0), and so is
`Plugin.middleware`, which was added to it afterwards (0.14.0). M23 is not started.
The site section was last generated before 0.6.0: the guides added since (streaming,
middleware, Hino for agents), the examples and the new llms files are not on the site yet.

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
"ORM" stays on the list.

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
test/                 mirrors src/, plus types/ and toolchains/
examples/             README.md (index by task), basic-api/, and one folder per feature (M20):
                      controllers/  validation/  dependency-injection/  guards/  auth-jwt/
                      middleware/  errors/  config/  lifecycle/  testing/  jobs/  events/
                      queues/  openapi/  client/  streaming/  site/  mcp/
                      and drizzle/ (M21), with its schema, Drizzle Kit config and migrations
                      shipped in the npm package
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
- A `ScheduleAdapter` for Workers Cron Triggers.
- A page that lists what is Node-only: `hino/node`, `hino/braceml`, `hino/queue/bullmq`.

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
boot. M21 gives the reasons for the last two.

### Open items from finished milestones

- `bench/` compares Hino with plain Hono only; the comparison with Nest is missing.
- CI now runs `pnpm test:e2e` and Node 26 (added with M9). Neither has run on GitHub yet:
  check the first run after the next push.
- 0.1.0 was never published to npm; publishing still waits for a go-ahead.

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
6. **M23** (`hino/drizzle`), after M22: `databaseErrors()` needs its list of error
   mappers, and events after a commit follow its convention for a package's events.
   Step 1 of M23, the type prototype, depends on nothing and can be done at any time.
7. **M16**, **M17** and **M19**, done. **M11** and **M12** in any order.
8. **M18** after v1.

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
