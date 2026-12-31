<p align="center"><img src="docs/banner.png" alt="Hino: structure for Hono" width="100%"></p>

# Hino

**An application layer for [Hono](https://hono.dev).** Controllers, dependency injection,
validation, guards, lifecycle and jobs, with Nest's decorator names on standard (TC39)
decorators. No `reflect-metadata`, no `experimentalDecorators`, and the result is still a
plain Hono app.

> Status: before 1.0, so a minor version may break something; the changelog says what. Everything on this
> page is implemented and tested. [Stability](docs/stability.md) says which entries are experimental.

```ts file=users.controller.ts
import { Controller, Get, Injectable, type Input, inject, NotFoundException, Post } from 'hinojs'
import { z } from 'zod'

const User = z.object({ id: z.number(), email: z.email() })

@Injectable()
class UserStore {
  private users = new Map<number, z.infer<typeof User> & { passwordHash: string }>()

  find(id: number) {
    return this.users.get(id)
  }

  create(email: string) {
    const user = { id: this.users.size + 1, email, passwordHash: '...' }
    this.users.set(user.id, user)
    return user
  }
}

// One declaration per route: validation, handler types and the response shape.
const getUser = { params: z.object({ id: z.coerce.number() }), response: User }
const createUser = { body: z.object({ email: z.email() }), response: User }

@Controller('users')
export class UserController {
  private users = inject(UserStore)

  @Get(':id', getUser)
  get({ params }: Input<typeof getUser>) {
    const user = this.users.find(params.id)
    if (!user) throw new NotFoundException(`No user with id ${params.id}`)
    return user // passwordHash is not in the response schema, so it is not sent
  }

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return this.users.create(body.email)
  }
}
```

```ts file=main.ts
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { UserController } from './users.controller.js'

const app = await createApp({ controllers: [UserController], health: true })
await listen(app, { port: 3000 }) // graceful shutdown on SIGTERM and SIGINT

// app.hono is a plain Hono instance: mount it, export it, add routes to it.
```

```ts file=users.test.ts
import { createTestApp } from 'hinojs/testing'

const app = await createTestApp({
  controllers: [UserController],
  overrides: [{ provide: UserStore, useValue: fakeStore }],
})
const response = await app.request('/users/1') // no server needed
```

## What Hono does not give you, and Hino adds

- **Controllers and dependency injection.** `@Injectable()` classes are created on first
  use and wired with `inject()`. No modules, nothing to register.
- **One contract per route.** A [Standard Schema](https://standardschema.dev) (zod, valibot,
  arktype) validates the request, types the handler and filters the response. A handler
  whose types disagree with its schemas does not compile.
- **Cookies, several responses, body limits and API versions** are part of the same
  contract: a `cookies` schema, `responses` with `reply(202, value)`, `bodyLimit`, and
  `@Version()` with the version in the path, a header or `Accept`.
- **Guards you can audit.** `@UseGuards`, `@Public`, `@Roles`, and `requireGuards`, which
  refuses to boot when a route has no access rule. `app.routes()` lists every route with
  its guards.
- **Errors as `application/problem+json`**, from Nest-style exception classes, with one
  `mapError` function for the errors your own services throw.
- **Middleware that can inject.** Any Hono middleware works with `@Use()`; a class with
  `use(c, next)` gets services the way a guard does.
- **Rate limiting.** `rateLimit()` and `@RateLimit()`, counted in memory or Redis, by address
  or by caller, and `clientAddress(c)`, which believes only the proxies you name.
- **Cache.** `inject(Cache)` in a service, with a lifetime and tags, in memory or Redis. Many
  callers of one key run its load once, and what is deleted while it loads is not stored.
- **Requests that are safe to send again.** `@Idempotent()` runs a request with an
  `Idempotency-Key` once, and gives a repeat the first answer.
- **Locks.** `locks.run(name, work)` lets one instance at a time do the work, with a lock in
  Redis that is extended while it runs.
- **Calls to other services.** `timeout()`, `retry()` and `circuitBreaker()` around one call. A retry asks why
  a second attempt does no harm, and an open circuit answers `503` with `Retry-After` ([guide](docs/resilience.md)).
- **Uploads.** A file is a field of the schema, with its size and type; `uploadParts()` streams
  a large one to its destination without holding it in memory. A controller's routes take
  bodies up to 1 MiB unless you say otherwise.
- **Webhooks received.** `webhookSignature()` checks the HMAC signature and the time of a
  webhook over the bytes that were sent, and the route keeps its `body` schema.
- **Mail and translations.** `inject(Mailer)` sends through a queue, over SMTP or into a list for
  tests ([guide](docs/mail.md)); `hinojs/i18n` has messages with typed keys in the caller's
  language, also for validation ([guide](docs/i18n.md)).
- **File storage.** `inject(Storage)` keeps files on the disk, in an S3-compatible store or in
  memory for tests, streams them in and out, and signs URLs with which a browser uploads and
  downloads straight from the store.
- **Tasks from the command line.** `runCommands()` runs a seed or a backfill with your services
  and without the server, with typed arguments and a console. Nothing consumes jobs or runs
  schedules beside production.
- **Streaming.** `@Sse()` turns an async generator into server-sent events, with an abort
  signal for a client that left and for shutdown.
- **WebSockets.** `@Socket()` is a route of a controller, behind the same guards, with a schema
  for each event of each direction. Rooms over several instances through Redis, limits that are
  on by default, a check of the origin, and a typed client that connects again.
- **Cloudflare Workers.** `createWorker()` runs the same app on Workers, with Cron Triggers,
  Cloudflare Queues, Durable Objects for shared state and sockets, Hyperdrive and R2
  ([guide](docs/cloudflare.md)). Tried on `workerd` on one machine, not deployed to an account.
- **Pages.** `@Render('home')` makes a route a server-rendered page from a
  [BraceML](https://github.com/pavlovt/braceml) view, with error pages, beside the API
  routes of the same app. Every view is compiled at boot.
- **GraphQL.** `graphql()` puts an endpoint behind the same guards, with services or decorated classes as
  resolvers; a field can have guards, roles and `@Public()` of its own. Errors are logged and hidden, and depth, size and reading the schema are limited unless you say otherwise. A query can be
  refused by its cost, and a GraphiQL page can be switched on for development. A front end writes its queries as objects and gets
  typed answers, without a plugin. It can also send the documents of gql.tada
  ([guide](docs/graphql.md), [a store built on it](https://github.com/pavlovt/hino/tree/main/integrations/store-api)).
- **Tools for AI agents.** `@Tool()` makes a route a tool, and `mcp()` serves the tools
  over the Model Context Protocol. A tool call is a request to the route, so its guards,
  schemas and errors are the ones it already has.
- **Typed configuration** checked at boot, with every invalid variable listed at once.
- **Lifecycle.** Bootstrap and shutdown hooks, liveness and readiness endpoints, an access
  log with request ids, and graceful shutdown
  on Node.
- **A typed client.** `client.users.get({ params })` is checked against the controller, with
  no code generation for the types.
- **OpenAPI 3.1 for free.** The document is generated from the same route schemas, with a
  Swagger UI page.
- **Work outside requests.** `@Cron`, `@Interval` and `@Timeout` jobs, typed in-process
  events, and typed queues (in memory, or Redis through BullMQ), with the same injected
  services. Running jobs finish before shutdown.
- **An outbox.** `outbox.add()` stores a job or an event in the transaction of the data and sends
  it after the commit, so neither a crash nor a Redis that is down loses it.
- **OpenTelemetry.** `otel()` makes a span for each request, named by its route, and for each job,
  schedule and listener. The trace goes with a job from the request to the consumer, and its id
  is in the log.
- **Plugins.** Schedules, events, queues and OpenAPI are plugins, built on an interface
  that is yours too: providers, controllers, an error mapper, and `setup`, `start`, `stop`.
- **Repositories over Drizzle.** `class UserService extends Repository('users')` has
  `findMany`, `getById`, `insert` and `paginate` for its table, and one transaction
  reaches every service without a `tx` argument. Optional, for PostgreSQL and SQLite. On
  [Kysely, Prisma or MongoDB](docs/orms.md) the database is a provider of your own.
- **Testing.** `createTestApp` replaces any provider with a fake.
- **Ready for coding agents.** An agent knows Nest and writes `@Body()`, constructor
  injection and `@Module`. Each of those fails with an error that says what to write, and
  the package carries its guides and one tested example per feature for the agent to read.

## What it costs

Everything is decided at boot; a request passes through one closure. Measured in-process
against plain Hono doing the same work by hand (`pnpm bench`, Hino 0.56.1, Hono 5, Node 26, median
of 9 rounds):

| Route | plain Hono | Hino | Hino / plain |
|---|---:|---:|---:|
| GET, no schema | 498,988 req/s | 452,580 req/s | 90.7% |
| POST, validated JSON body | 192,288 req/s | 162,401 req/s | 84.5% |
| GET, guarded | 316,950 req/s | 338,089 req/s | 106.7% |

That is the framework alone. Two whole applications with their databases are measured over HTTP
too: an [orders API](examples/orders/README.md) and [Brace CMS](https://github.com/pavlovt/brace-cms).
On the CMS with 10,000 posts, plain Hono was ahead of Hino 0.48.0 by more than the noise in two
requests with little work of their own, by 12% and 8%. The numbers, what varied and what they do
not show are in [Performance](docs/performance.md).

## Documentation

Start with [Getting started](docs/getting-started.md), or see the [full index](docs/README.md).
`pnpm create hinojs my-app` copies a small working project, from
[`packages/create-hinojs`](packages/create-hinojs/README.md).
Choosing a framework? [Hino and other frameworks](docs/comparison.md) compares it with NestJS,
Fastify, Express and Hono, and [Benchmarks](docs/benchmarks.md) measures them. Coming from Nest? Read [Coming from Nest](docs/coming-from-nest.md).

[`examples/`](examples/README.md) has small apps for one feature each and a few whole projects, all with tests, and an
index by task. Working with a coding agent? [Hino for agents](docs/for-agents.md) lists
every Nest habit with the code to write, and [Getting started](docs/getting-started.md#with-a-coding-agent)
has a block for the project's `AGENTS.md`. The guides and examples are also in the npm
package, with `docs/llms.txt`.

## Build tools

Hino uses standard decorators and decorator metadata. `pnpm test:toolchains` runs the same
decorated class under each tool:

| Tool | Works | Notes |
|---|---|---|
| `tsc` (TypeScript 5.2+, 7.x) | yes | `target` below `ESNext`, `lib` includes `ESNext.Decorators` |
| esbuild 0.21.5+ | yes | `target` below `esnext` |
| tsx | yes | no configuration |
| SWC | yes | `jsc.transform.decoratorVersion: "2023-11"` |
| Vitest 5 / Vite 8 | with a plugin | add `decorators()` from `hinojs/vite` |
| Node.js type stripping | no | Node does not run decorator syntax yet |

## Development

```powershell
pnpm install
pnpm test             # unit and integration tests, the examples, the guides' code blocks
pnpm test:coverage    # the same, with the coverage of src; fails under the thresholds
pnpm typecheck        # includes compile-time checks in test/types
pnpm test:toolchains  # tsc, esbuild, tsx, SWC, Vitest
pnpm test:declarations # an application that builds with `declaration: true` against the package
pnpm test:e2e         # the example app over real HTTP
pnpm check:migrations # the examples with a database: their migrations match their schemas
pnpm check:starter    # the project that create-hinojs makes installs, builds and runs
pnpm check:pack       # the package has every file that `exports` names, and nothing else
pnpm bench
```

The roadmap is in [PLAN.md](PLAN.md).

## Licence

MIT
