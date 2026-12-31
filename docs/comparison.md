# Hino and other frameworks

This page compares Hino with NestJS, Fastify, Express and Hono, for somebody who is choosing.
It is written by Hino's author, so read it with that in mind. What it says about the others
was checked against their own documentation on 2026-12-26, and links to it. If something is wrong or
out of date, please [open an issue](https://github.com/pavlovt/hino/issues).

| | Version compared | First on npm | Downloads in a week | Runtime dependencies |
|---|---|---|---:|---:|
| Hino | 0.66.0 | 2026 | new | 1, and Hono as a peer |
| NestJS (`@nestjs/core`) | 12.7.6 | 2017 | 23.9 million | 6, and its peers |
| Fastify | 5.12.10 | 2016 | 24.7 million | 15 |
| Express | 5.3.0 | 2010 | 204.7 million | 28 |
| Hono | 5.0.6 | 2021 | 124.4 million | 0 |

The downloads are npm's count for 19 to 25 December 2026. They include installs by other packages
and by CI, so they show how widespread a package is and not how many applications use it. The
dependencies are the direct ones of the package in the first column.

## In short

- **NestJS** has the most in it, the largest community of the structured frameworks, and
  commercial support. It is the safe choice for a large backend.
- **Fastify** is a mature HTTP server with schemas, logging and a set of official plugins. The structure
  of the application is yours.
- **Express** is the smallest idea and the one most people know. Nearly everything is a library
  that you choose.
- **Hono** is small, has no dependencies and runs on every JavaScript runtime.
- **Hino** gives a Hono application the structure that Nest has: controllers, dependency injection,
  guards, jobs. It is young, made by one person, and has not reached 1.0.

## What decides it most often

**Do you want a structure, or to choose your own?** Nest and Hino decide where a service, a check
of access and a job go. Fastify, Express and Hono leave that to you, which is less to learn and,
in a small service, less to read.

**Can you depend on a young project?** For something that many people will maintain for years,
the answer for Hino is probably no today: there is no 1.0, no support policy, and little to find when you
search for an error. [Stability](stability.md) says which entries are experimental and what is
promised from 1.0 on.

**Where does it run?** Hino is tested on Node, Bun and Deno, not all of it on each, and its Lambda
handler in AWS's runtime interface emulator, not on AWS: see [runtimes](runtimes.md). It also runs on [Cloudflare Workers](cloudflare.md), which was tried
on `workerd`, Cloudflare's runtime, and not deployed to a real account. Plain Hono is still the
better choice there when the size of the bundle or the start time counts, or when the Worker is one
route: Hino adds code that is loaded and an app that is made at the first request.

## The same route in each

One user by id, with a checked parameter and an answer that leaves out the fields that are not in the
schema. The setup of the application is left out.

Hino: the route has one contract. The compiler checks the handler against it, both what goes in and
what comes out.

```ts no-check
const getUser = { params: z.object({ id: z.coerce.number() }), response: User }

@Controller('users')
class UserController {
  private users = inject(UserStore)

  @Get(':id', getUser)
  get({ params }: Input<typeof getUser>) {
    return this.users.find(params.id)
  }
}
```

NestJS 12, with its [Standard Schema](https://docs.nestjs.com/application/validation) support. It needs
`StandardSchemaValidationPipe` registered on the application:

```ts no-check
@Controller('users')
export class UserController {
  constructor(private readonly users: UserStore) {}

  @UseInterceptors(StandardSchemaSerializerInterceptor)
  @SerializeOptions({ schema: User })
  @Get(':id')
  get(@Param('id', { schema: z.coerce.number() }) id: number) {
    return this.users.find(id)
  }
}
```

Hono 5, with [`defineHandler()`](https://hono.dev/docs/helpers/handler), which its documentation marks
as experimental:

```ts no-check
app.get(
  '/users/:id',
  defineHandler({ param: z.object({ id: z.coerce.number() }), response: User })(
    (c, { param }) => users.find(param.id),
  ),
)
```

Fastify, with JSON Schema. `userSchema` is the JSON Schema of a user. In TypeScript, the
type of `request.params` comes from a type provider:

```ts no-check
app.get(
  '/users/:id',
  {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
      response: { 200: userSchema },
    },
  },
  async (request) => users.find(request.params.id),
)
```

Express, with a schema library called by hand:

```ts no-check
app.get('/users/:id', async (req, res) => {
  const params = z.object({ id: z.coerce.number() }).safeParse(req.params)
  if (!params.success) return res.status(400).json({ issues: params.error.issues })
  res.json(User.parse(await users.find(params.data.id)))
})
```

## Feature by feature

- **yes**: in the package itself, or in one of its own entries, as `hinojs/queue`.
- **a package name**: a separate package from the same project.
- **library**: nothing from the project itself that we found. You choose a library and connect it.

### Structure and types

| | Hino | NestJS | Fastify | Express | Hono |
|---|---|---|---|---|---|
| Dependency injection | yes, `inject()` | yes, by constructor | `@fastify/awilix` | library | `@hono/tsyringe` |
| Units of an application | classes, no modules | [modules](https://docs.nestjs.com/modules) | [encapsulated plugins](https://fastify.dev/docs/latest/Reference/Encapsulation/) | routers | sub-applications |
| Decorators | standard (TC39) | TypeScript's `experimentalDecorators` | none | none | none |
| Written in TypeScript | yes | yes | JavaScript, with its own types | JavaScript, [types by the community](https://expressjs.com/en/starter/installing.html) | yes |
| Input types from the schema | yes | declared beside it, usually with `z.infer` | with a [type provider](https://fastify.dev/docs/latest/Reference/Type-Providers/) | library | yes |
| Client typed from the server, without generated types | [yes](client.md), with a generated list of routes (JSON) | [a shared package](https://docs.nestjs.com/recipes/nextjs) | library | library | [yes](https://hono.dev/docs/guides/rpc) |

### Requests

| | Hino | NestJS | Fastify | Express | Hono |
|---|---|---|---|---|---|
| Validation | yes, any Standard Schema library | yes, classes or Standard Schema | yes, JSON Schema | library | yes, `hono/validator`; from a schema with `@hono/standard-validator`, `@hono/zod-validator` and others, or `defineHandler()` (experimental) |
| Response limited to its schema | yes | yes, with an interceptor | [yes](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/) | library | yes (experimental) |
| OpenAPI | yes | `@nestjs/swagger` | `@fastify/swagger` | library | `@hono/zod-openapi` |
| Default form of an error | `application/problem+json` | JSON | JSON | HTML | text |
| Versions of an API | yes | [yes](https://docs.nestjs.com/http/versioning) | by a route constraint | by path | by path |
| Uploads | yes | yes | `@fastify/multipart` | `multer` | yes |
| Server-sent events | yes | yes | `@fastify/sse` | by hand | yes |
| WebSockets | yes, `ws` | `@nestjs/websockets`, Socket.IO or `ws` | `@fastify/websocket` | library | yes; on Node with `ws` |
| GraphQL | [yes](graphql.md), subscriptions over SSE, [typed queries](graphql.md#types-for-the-front-end) for a front end, also with [gql.tada](graphql.md#graphql-text-with-gqltada) | `@nestjs/graphql` | library (`mercurius`) | library | `@hono/graphql-server` |

An example that uses GraphQL, its guards, subscriptions and typed queries together is the
[store](https://github.com/pavlovt/hino/tree/main/integrations/store-api).

### Access

| | Hino | NestJS | Fastify | Express | Hono |
|---|---|---|---|---|---|
| Check of a token | yes, JWT | `@nestjs/authentication` | `@fastify/jwt` | library | yes, JWT |
| Sign-in, sessions, two factors | through better-auth or brace-auth | `@nestjs/authentication` | `@fastify/passport`, `@fastify/session` | `express-session` and libraries | `@hono/auth-js`, `@hono/session` and others |
| Permissions | yes | `@nestjs/authorization` | library | library | `@hono/casbin` |
| Refuses to start when a route has no access rule | yes, `requireGuards` | no; its authentication module closes every route by default | no | no | no |
| Rate limit | yes | `@nestjs/throttler` | `@fastify/rate-limit` | library | library |

### Around the requests

| | Hino | NestJS | Fastify | Express | Hono |
|---|---|---|---|---|---|
| Queues | yes, BullMQ or memory | `@nestjs/bullmq` | library | library | library |
| Schedules | yes | `@nestjs/schedule` | `@fastify/schedule` | library | library |
| Events in the process | yes | `@nestjs/event-emitter` | library | library | `@hono/event-emitter` |
| Cache for services | yes | `@nestjs/cache-manager` | `@fastify/caching` | library | library |
| Outbox, locks, idempotency keys | yes; the outbox for PostgreSQL and SQLite with Drizzle, for PostgreSQL also with Kysely or Prisma (experimental) | `@nestjs/outbox`, `@nestjs/locks`, `@nestjs/idempotency` | library | library | library |
| Retries, timeouts, circuit breakers | [yes](resilience.md) | `@nestjs/resilience` | `@fastify/circuit-breaker` | library | library |
| Mail, file storage, translations | yes | `@nestjs/mail`, `@nestjs/storage`, `@nestjs/i18n` | library | library | library |
| Database | Drizzle, a [repository layer](repositories.md) for PostgreSQL and SQLite (experimental); guides for [Kysely, Prisma, Mongoose and the MongoDB driver](orms.md) | Drizzle, TypeORM, Sequelize, Mongoose | plugins for PostgreSQL, MySQL, MongoDB, Redis | library | library |
| Kafka, RabbitMQ, NATS, gRPC | library | `@nestjs/microservices` | `@fastify/kafka` | library | library |
| Durable workflows | library | `@nestjs/workflows` | library | library | library |
| Tools for AI agents (MCP) | yes | `@nestjs/mcp` | library | library | `@hono/mcp` |

### Running it

| | Hino | NestJS | Fastify | Express | Hono |
|---|---|---|---|---|---|
| Runtimes | Node 22.12 and newer; also tried on [Bun, Deno and Lambda's emulator](runtimes.md), and on [Cloudflare's `workerd`](cloudflare.md), not deployed | Node; it [can run on a Worker](https://docs.nestjs.com/faq/cloudflare-workers), not officially supported | Node, and [serverless platforms](https://fastify.dev/docs/latest/Guides/Serverless/) | Node | [every JavaScript runtime](https://hono.dev/docs/) |
| Test without a port | `app.request()` | `app.inject()` on the Node and Fastify adapters; Supertest on Express | `inject()` | library | `app.request()` |
| Replace a service in a test | yes | `@nestjs/testing` | by hand | by hand | by hand |
| OpenTelemetry | yes | [general instrumentation](https://docs.nestjs.com/observability/opentelemetry), or its own service Observe | `@fastify/otel` | library | `@hono/otel` |
| Support policy | none yet | no dates that we found; [paid support](https://enterprise.nestjs.com) | [written down](https://fastify.dev/docs/latest/Reference/LTS/) | [written down](https://expressjs.com/en/support/) | none that we found |

## Speed

With a database in the request, Hino, Fastify, Express and Nest on its Node adapter tie. Without one, Fastify is the
fastest: it is ahead of Hino in six of 16 requests and ties in all others but one, some of them only because two of its five rounds
were slow. Hino is ahead of Express in most, and costs little on top of Hono. Hino is
slow with an unexpected error and with a large upload that is held in memory. The numbers, the reasons and the limits are in
[Benchmarks](benchmarks.md).

## When to choose which

### NestJS instead of Hino

- The project is large, will live for years, or has several teams.
- You need a GraphQL schema made from classes, GraphQL subscriptions over WebSockets, microservice transports, durable workflows or Socket.IO.
- You want to hire people who know the framework, or to buy support.

Hino instead of NestJS: you like Nest's way of working, and want it without modules, on standard decorators,
with the handler's types checked against its schemas, and with Hono's middleware. Most of what Hino has,
Nest 12 has too, so the reason is how it is written and not how much there is. [Coming from
Nest](coming-from-nest.md) shows the differences in code.

### Hono instead of Hino

- The size of the bundle or the start time counts, as on Workers or at the edge.
- It is small: a few routes need no controllers and no injection.
- You prefer functions to classes.

Hino instead of Hono: the application has services, jobs and access rules, and you do not want to design
how they fit together. A Hino application is still a Hono application, so existing routes and middleware
can stay: see [Middleware](middleware.md).

### Fastify instead of Hino

- You want a proven server with JSON Schema and a small core, and will choose the rest.
- You already use its plugins, or need its written support policy.

Hino instead of Fastify: you want controllers, injection, guards and jobs decided for you.

### Express instead of Hino

- The application exists already and works.
- You depend on middleware that was written for Express.
- Everyone on the team knows it, and that matters more than types and validation.

Hino instead of Express: you start something new in TypeScript and want validation, types and errors
without assembling them.

## What Hino does not have

GraphQL schemas made from classes and GraphQL subscriptions over WebSockets ([GraphQL](graphql.md) has them over SSE), microservice
transports, Socket.IO, durable workflows, a repository layer for MySQL or for D1,
code generators, a stable 1.0, and a community.
