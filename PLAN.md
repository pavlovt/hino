# Plan: Hino, an application layer for Hono

**First: move to Hono 5.** Added on 2026-12-23, not started, and it comes before every open
milestone. Hino's peer range is `hono ^4.6.0`, so an application on Hono 5 cannot install
it; Brace CMS is on Hono 5.0.1.

- Change the peer range and the dev dependency to `hono ^5.0.0`. Open: whether `^4.6.0`
  stays in the range as well.
- Hono 5 needs Node >= 22.12, so `engines.node` rises from `>=22` to match.
- Check `@hono/node-server` and `@hono/swagger-ui` against Hono 5, and raise their ranges
  if they need it.
- Run everything on Hono 5: `pnpm typecheck`, `pnpm test`, `pnpm test:toolchains`,
  `pnpm test:e2e` and `pnpm bench`, then update the docs and the benchmark table.
- Known on 2026-12-23: the unit tests pass with Hono 5.0.1 in place of Hono 4 (56 tests;
  the BullMQ, toolchain and e2e tests were not run). The types were not checked.
- It breaks applications on Hono 4, so it is a minor version (0.6.0).

Status on 2026-12-23: all milestones, M0 to M8, are done (core, HTTP, contracts, guards,
lifecycle, Node, testing, config, schedule, events, OpenAPI, queues, typed client), with docs and
the site section. Open: publishing to npm, a benchmark against Nest, adapters for other runtimes.
Nothing is published to npm. The version follows the milestones: 0.5.0 after M8.
M9 to M12 (docs for coding agents, streaming, BraceML views, MCP) were added on 2026-12-23
and are not started.
M13 to M19 (gaps found in a review of the code on 2026-12-23) were added the same day and
are not started. M13 is the next milestone to build, after the move to Hono 5; see "Order
of the open milestones".
M20 (examples for coding agents) was added the same day and is not started. It goes with M9.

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
was checked against Hono 4.13 on 2026-12-23. It becomes the guide `docs/middleware.md`
with M9, because an agent that knows Nest will look for a Nest package first.

### Where middleware goes

```ts
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { timeout } from 'hono/timeout'

@Controller('reports')
@Use(cors({ origin: 'https://app.example.com' })) // every route of this controller
class ReportController {
  @Post('import', importReport)
  @Use(bodyLimit({ maxSize: 5 * 1024 * 1024 }), timeout(30_000)) // this route only
  import({ body }: Input<typeof importReport>) {}
}

const app = await createApp({
  controllers: [ReportController],
  middleware: [requestId(), secureHeaders()], // every request
})
```

- **Order:** app middleware, controller middleware, route middleware, then guards, then
  the handler. Several in one `@Use()` run left to right.
- **App middleware** runs for every request the app answers: controllers, the health
  endpoint, plugin routes such as the OpenAPI document, and a 404.
- **`@Public()` skips guards, not middleware.** A token check attached with `@Use()` on a
  controller also rejects that controller's public routes.
- **Middleware is not a guard.** `requireGuards` and `app.routes()` do not see it, so a
  route protected only by `jwt()` fails boot under `requireGuards`, and the route audit
  shows it as unprotected.
- **Middleware cannot inject services** until M13. A check that needs a service is a
  guard, because guards are resolved from the container.
- **Errors.** Middleware that throws Hono's `HTTPException` with its own response
  (`basicAuth`, `bearerAuth`, `jwt`, `csrf`, `bodyLimit`, `ipRestriction`) sends that
  response as it is, usually plain text. One that throws without a response (`timeout`)
  is rendered as problem+json. Where the body must be problem+json, pass the
  middleware's own error option, for example `bodyLimit({ maxSize, onError })`.

### Which middleware for which need

| Need | Middleware | Attach to | Notes |
|---|---|---|---|
| CORS | `cors()` from `hono/cors` | app or controller | |
| CSRF | `csrf()` from `hono/csrf` | app | for cookie sessions and HTML forms (M11) |
| Security headers | `secureHeaders()` from `hono/secure-headers` | app | |
| Request id | `requestId()` from `hono/request-id` | app | read it with `c.get('requestId')` |
| Access log | `logger()` from `hono/logger` | app | until M15 adds `accessLog` |
| Body size limit | `bodyLimit({ maxSize })` from `hono/body-limit` | app or route | until M14 adds `bodyLimit` |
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

Single package, ESM only, Node >= 22, `hono` as a peer dependency, subpath exports.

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
                      sse.ts  render.ts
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
test/                 mirrors src/, plus types/ and toolchains/
examples/             README.md (index by task), basic-api/, and one folder per feature (M20):
                      controllers/  validation/  dependency-injection/  guards/  auth-jwt/
                      middleware/  errors/  config/  lifecycle/  testing/  jobs/  events/
                      queues/  openapi/  client/  streaming/  site/  mcp/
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

**M9. Docs for coding agents.** Agents know Nest and will write `@Body()`, constructor
injection and `@Module`, because Hino uses Nest's names.

- `docs/llms.txt`, also written to the website by `scripts/website.mjs`. It links the
  guides and every example (M20).
- A "Hino for agents" page that lists every difference from Nest, built on
  `docs/coming-from-nest.md`.
- The guides included in the npm package (`files` in `package.json`), so an agent can read
  them in `node_modules`.
- Error messages for the mistakes a Nest habit causes (a class injected without
  `@Injectable()`, `inject()` called outside construction, a controller not passed to
  `createApp`) that say what to write instead.

**M10. Streaming.** `@Sse()` on a route of any method. The handler returns an async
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

**M13. Core extension points.** Four small changes to the core, each one something a real
application needs before it needs queues or a client.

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

**M15. Operations.**

- **Health:** `health: { live, ready }` gives two endpoints. Liveness answers 200 without
  running any check. Readiness runs every `checkHealth()` and answers 503 from the moment
  `close()` starts. `listen()` gets `shutdownDelay`, a wait between that moment and
  closing the server, so a load balancer stops sending requests first. `health: true`
  keeps today's single endpoint.
- **Logging:** `Logger.child(fields)`; a logger bound to the request, carrying the request
  id when `hono/request-id` is in use; and `createApp({ accessLog: true })`, one line per
  request with method, path, status and duration.

**M16. Dependency injection additions.**

- **Multi-providers:** `{ provide, useValue, multi: true }` and `injectAll(Token)`, for
  lists that several parts of an application add to (health checks, error mappers).
- **Lazy injection:** `inject.lazy(Token)` returns a getter that resolves on first use, to
  break a cycle on purpose. Boot still checks that the provider exists. An ordinary cycle
  stays a boot error.

**M17. More than one instance.**

- **Cron lock:** `@Cron(expr, { lock: true })` with a `LockAdapter`
  (`acquire(name, ttl)`), so one instance runs the job. In-memory by default; a Redis
  adapter beside the BullMQ one in `hino/queue/bullmq`, on the same connection.
- **Events between instances:** an `EventBus` transport adapter that publishes an event to
  every instance. Work that must run once belongs in a queue (M7), and the events guide
  says so.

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

M20 was added on 2026-12-23. Like M9 it needs only what is built and belongs in the first
release.

**M20. Examples for coding agents.** An agent writes what it has seen. It has seen a great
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

### Open items from finished milestones

- `examples/jobs`, listed in the repository layout, does not exist; only
  `examples/basic-api` does. M20 adds it with the other examples.
- `bench/` compares Hino with plain Hono only; the comparison with Nest is missing.
- CI does not run `pnpm test:e2e`, and its Node versions stop at 24 while the benchmark
  runs on 26.
- 0.1.0 was never published to npm; publishing still waits for a go-ahead.

### Order of the open milestones

1. **M13**, because each part is small, touches only the core and blocks real
   applications first.
2. **M10** (streaming), then **M9** (docs for agents) and **M20** (examples for agents)
   together. All three need only what is built. M9 and M20 belong in the first release,
   and M20 after M10 means the first set of examples includes streaming.
Before all of them comes the move to Hono 5 (at the top of this plan), so that everything
after it is built and tested on the version applications use.

3. **M14** and **M15**. M8 (typed client) is already built, so M14 also changes the
   client to read the response map.
4. **M11**, **M12**, **M16**, **M17** and **M19** in any order.
5. **M18** after v1.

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
