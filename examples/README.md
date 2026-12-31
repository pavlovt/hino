# Hino examples

Small apps for one feature each, and a few whole projects. No folder needs another, so one
can be copied alone. Each has at least:

- `app.ts`: the code, or for a project its root, with a comment at the top that says what it
  shows, which guide explains it, and what Nest would have had in its place. It exports the
  app's `options` and `buildApp()`.
- `main.ts`: starts it.
- `app.test.ts`: calls its routes through `createTestApp`, so it also shows how to test.

All of them are type-checked and tested with the package, so they match the version they
come with.

```powershell
npx tsx examples/controllers/main.ts
```

## Where do I start

- **My first app:** [basic-api](basic-api/app.ts), the features together in one small API.
  [Getting started](../docs/getting-started.md) makes a new project.
- **A whole project:** [shop](shop/app.ts) is an API with a database and payment,
  [helpdesk](helpdesk/app.ts) has pages and live updates, and
  [better-auth](better-auth/README.md) is a small one with accounts.
- **One feature:** find it below by task, open its `app.ts`, then its test.

## By task

### Whole projects and first app

| I want to                                                       | Example                                        |
| --------------------------------------------------------------- | ---------------------------------------------- |
| see the features together in one small API                      | [basic-api](basic-api/app.ts)                  |
| see a whole API project: orders, payment, database, permissions | [shop](shop/README.md)                         |
| take a payment: idempotency key, provider, signed webhook, mail | [shop](shop/payments/payments.service.ts)      |
| keep stock right when many order at once                        | [shop](shop/products/products.service.ts)      |
| have one place that loads a record and checks its owner         | [shop](shop/orders/order-access.ts)            |
| choose memory or real servers by the environment                | [shop](shop/adapters.ts)                       |
| see a whole project with pages, forms and live updates          | [helpdesk](helpdesk/README.md)                 |
| sign in with a cookie on pages and a token for programs         | [helpdesk](helpdesk/accounts/authenticator.ts) |
| refuse forms from other sites (CSRF)                            | [helpdesk](helpdesk/app.ts)                    |
| let an AI agent work with the rights of its user                | [helpdesk](helpdesk/tickets/tickets.api.ts)    |

### Routes, requests and responses

| I want to                                                            | Example                              |
| -------------------------------------------------------------------- | ------------------------------------ |
| write a controller: paths, status codes, headers, redirects          | [controllers](controllers/app.ts)    |
| return `201`, `204` or a redirect                                    | [controllers](controllers/app.ts)    |
| validate a request body, path parameters or a query string           | [validation](validation/app.ts)      |
| remove fields from a response, such as a password hash               | [validation](validation/app.ts)      |
| read and check cookies                                               | [validation](validation/app.ts)      |
| answer with one of several statuses, such as `200` or `202`          | [validation](validation/app.ts)      |
| limit the size of a request body                                     | [validation](validation/app.ts)      |
| keep responses filtered by their schema                              | [validation](validation/app.ts)      |
| keep two versions of an API side by side                             | [versioning](versioning/app.ts)      |
| share routes between controllers, and keep their guards              | [inheritance](inheritance/app.ts)    |
| answer with an error                                                 | [errors](errors/app.ts)              |
| turn my own error classes into HTTP errors (Nest's exception filter) | [errors](errors/app.ts)              |
| see what each built-in exception sends                               | [errors](errors/app.ts)              |
| write problem responses in another shape                             | [errors](errors/app.ts)              |
| take a file from a form, and check its size and type                 | [uploads](uploads/app.ts)            |
| stream a large upload to disk without holding it in memory           | [uploads](uploads/app.ts)            |
| send a file back as a download                                       | [uploads](uploads/app.ts)            |
| keep files on disk or in S3, and give them back                      | [storage](storage/app.ts)            |
| keep files in memory in a test                                       | [storage](storage/app.test.ts)       |
| add CORS, security headers or a request id                           | [middleware](middleware/app.ts)      |
| write middleware that uses a service (Nest's interceptor)            | [middleware](middleware/app.ts)      |
| keep secrets out of the log                                          | [middleware](middleware/app.ts)      |
| keep a Hono router I already have, behind the guards                 | [own-server](own-server/app.ts)      |
| start the server myself, with graceful shutdown                      | [own-server](own-server/main.ts)     |
| stream a response (server-sent events)                               | [streaming](streaming/app.ts)        |
| let a client that reconnects get what it missed                      | [streaming](streaming/app.ts)        |
| keep a feed of events for each user or tenant                        | [streaming](streaming/app.ts)        |
| keep a connection open that both sides send on (WebSocket)           | [websockets](websockets/app.ts)      |
| send to everyone in a room, from a route or a service                | [websockets](websockets/app.ts)      |
| test a WebSocket without a server                                    | [websockets](websockets/app.test.ts) |
| offer GraphQL, behind the guards and with my services                | [graphql](graphql/app.ts)            |
| keep the errors of GraphQL resolvers from the client, and log them   | [graphql](graphql/app.ts)            |
| refuse a GraphQL query that is too deep                              | [graphql](graphql/app.ts)            |
| refuse a GraphQL query that costs too much                           | [graphql](graphql/app.ts)            |
| try GraphQL queries on a page while I develop (GraphiQL)             | [graphql](graphql/app.ts)            |
| tell GraphQL clients what happens (subscriptions)                    | [graphql](graphql/app.ts)            |
| ask GraphQL from a front end, with typed answers                     | [graphql](graphql/web/books.ts)      |

### Who may call what, and how often

| I want to                                                          | Example                                |
| ------------------------------------------------------------------ | -------------------------------------- |
| protect routes, and leave some public                              | [guards](guards/app.ts)                |
| check roles                                                        | [guards](guards/app.ts)                |
| pass the signed-in user from a guard to a handler                  | [guards](guards/app.ts)                |
| write my own decorator and read it in a guard                      | [decorators](decorators/app.ts)        |
| sign in with a JWT                                                 | [auth-jwt](auth-jwt/app.ts)            |
| check roles from a token, with the guards of `hinojs/auth`         | [auth-jwt](auth-jwt/app.ts)            |
| test a guarded route without a token                               | [auth-jwt](auth-jwt/app.test.ts)       |
| accept several kinds of credentials in one app                     | [credentials](credentials/app.ts)      |
| ask who is calling on a public route                               | [credentials](credentials/app.ts)      |
| let a user change only what is theirs (permissions)                | [permissions](permissions/app.ts)      |
| test that no route gives a record to a stranger                    | [permissions](permissions/app.test.ts) |
| have sign-up, sign-in and sessions done by better-auth             | [better-auth](better-auth/app.ts)      |
| check roles that better-auth keeps, and call its admin endpoints   | [better-auth](better-auth/admin.ts)    |
| see a small project in several files, with a database and accounts | [better-auth](better-auth/README.md)   |
| use brace-auth for sign-in, API keys and two-factor login          | [brace-auth](brace-auth/app.ts)        |
| limit how many requests a client may send                          | [rate-limiting](rate-limiting/app.ts)  |
| know the client's address behind a proxy                           | [rate-limiting](rate-limiting/app.ts)  |
| let a client send a payment again without paying twice             | [idempotency](idempotency/app.ts)      |
| take a signed webhook from another service                         | [webhooks](webhooks/app.ts)            |
| keep the raw body beside a validated one                           | [webhooks](webhooks/app.ts)            |

### Services, configuration and tests

| I want to                                                         | Example                                             |
| ----------------------------------------------------------------- | --------------------------------------------------- |
| share a service between controllers                               | [dependency-injection](dependency-injection/app.ts) |
| inject a value, a factory or an interface (a token)               | [dependency-injection](dependency-injection/app.ts) |
| collect a list of providers under one token (`multi`)             | [dependency-injection](dependency-injection/app.ts) |
| let two services use each other without a circular dependency     | [dependency-injection](dependency-injection/app.ts) |
| have one object per request                                       | [dependency-injection](dependency-injection/app.ts) |
| read and check environment variables                              | [config](config/app.ts)                             |
| run code at startup and at shutdown                               | [lifecycle](lifecycle/app.ts)                       |
| add health endpoints: liveness and readiness                      | [lifecycle](lifecycle/app.ts)                       |
| log every request, and find the lines of one request by its id    | [lifecycle](lifecycle/app.ts)                       |
| shut down without dropping requests behind a load balancer        | [lifecycle](lifecycle/main.ts)                      |
| keep what is costly to load, in memory or Redis (cache)           | [cache](cache/app.ts)                               |
| drop cached values when a write makes them old (tags)             | [cache](cache/app.ts)                               |
| read rows of a list at once, not one query for each (DataLoader)  | [batching](batching/app.ts)                         |
| test routes without a server, with fakes for services             | [testing](testing/app.test.ts)                      |
| make Vitest read the decorators                                   | [testing](testing/vitest.config.ts)                 |
| write a plugin: my own decorator, routes, events and a clean stop | [plugin](plugin/app.ts)                             |
| refuse to start when a decorator's plugin is missing              | [plugin](plugin/app.ts)                             |

### Database

| I want to                                                            | Example                              |
| -------------------------------------------------------------------- | ------------------------------------ |
| use a database: tables, queries, a transaction (Drizzle, PostgreSQL) | [drizzle](drizzle/app.ts)            |
| write and apply database migrations                                  | [drizzle](drizzle/README.md)         |
| test code that uses the database, without a database server          | [drizzle](drizzle/app.test.ts)       |
| not write `findById`, `insert` and `update` for every table          | [repository](repository/app.ts)      |
| use one transaction across services, and emit an event after commit  | [repository](repository/app.ts)      |
| return a page with a cursor, as a contract                           | [repository](repository/app.ts)      |
| page through results by page number                                  | [repository](repository/app.ts)      |
| give each user only their own records                                | [repository](repository/app.ts)      |
| make test rows and assert what is in the database                    | [repository](repository/app.test.ts) |
| log the database queries                                             | [repository](repository/database.ts) |
| add a job or emit an event together with the data, and lose neither  | [outbox](outbox/app.ts)              |
| do a job once though it comes twice                                  | [outbox](outbox/app.ts)              |
| list rows with optional filters, newest first, with a cursor         | [orders](orders/app.ts)              |
| read a row with its relations in one query                           | [orders](orders/app.ts)              |
| choose indexes for a filtered list                                   | [orders](orders/schema.ts)           |
| use the database, outbox, cache and rate limit together              | [orders](orders/README.md)           |
| use SQLite, with repositories and the outbox, without a server       | [sqlite](sqlite/app.ts)              |
| give the last seat to one of two who ask at the same time            | [sqlite](sqlite/app.ts)              |
| use Kysely: a provider, a transaction, the outbox, the errors        | [kysely](kysely/app.ts)              |
| use Prisma: a provider, a transaction, the outbox, the errors        | [prisma](prisma/app.ts)              |

### Work outside a request

| I want to                                                           | Example                               |
| ------------------------------------------------------------------- | ------------------------------------- |
| run a method on a schedule (cron, interval)                         | [jobs](jobs/app.ts)                   |
| tell other parts of the app that something happened                 | [events](events/app.ts)               |
| do work after the response, with retries                            | [queues](queues/app.ts)               |
| be told when a job failed for good                                  | [queues](queues/app.ts)               |
| limit who may make the app send mail                                | [queues](queues/app.ts)               |
| send mail through a queue, over SMTP, and read it in a test         | [mail](mail/app.ts)                   |
| send mail at once, and handle a failure                             | [mail](mail/app.ts)                   |
| run a seed, a script or a console with the app's services           | [tasks](tasks/app.ts)                 |
| run work once and end (a one-off script)                            | [tasks](tasks/task.ts)                |
| run a cron job on one instance when the app runs as several         | [instances](instances/app.ts)         |
| keep two instances from running a slow job at the same time         | [instances](instances/app.ts)         |
| tell every instance of the app that something changed               | [instances](instances/app.ts)         |
| let one caller at a time do a piece of work, over all instances     | [locks](locks/app.ts)                 |
| tell a held, lost and unavailable lock apart                        | [locks](locks/app.ts)                 |
| stop waiting for a lock when the client has gone                    | [locks](locks/app.ts)                 |
| call another service that is slow or away: timeout, retry           | [resilience](resilience/app.ts)       |
| call an API that moves money again without paying twice             | [resilience](resilience/app.ts)       |
| stop calling a service that is down (circuit breaker)               | [resilience](resilience/app.ts)       |
| run the jobs in a process of their own (a worker)                   | [deployment](deployment/app.ts)       |
| put the app in a container (Dockerfile)                             | [deployment](deployment/README.md)    |
| run server, workers and migrations on Kubernetes                    | [deployment](deployment/README.md)    |
| run the app on Cloudflare Workers                                   | [cloudflare](cloudflare/app.ts)       |
| trace a request through a queue to its consumer (OpenTelemetry)     | [opentelemetry](opentelemetry/app.ts) |
| answer in the caller's language (translations, validation messages) | [i18n](i18n/app.ts)                   |

### Pages, documents, clients and agents

| I want to                                                    | Example                   |
| ------------------------------------------------------------ | ------------------------- |
| render HTML pages, with a layout, a form and error pages     | [site](site/app.ts)       |
| serve pages and a JSON API from one app                      | [site](site/app.ts)       |
| publish an OpenAPI document and Swagger UI                   | [openapi](openapi/app.ts) |
| leave routes out of the API document, or build it as a value | [openapi](openapi/app.ts) |
| set the security of one route in the API document            | [openapi](openapi/app.ts) |
| call the API from TypeScript with checked types              | [client](client/app.ts)   |
| let an AI agent call routes as tools (MCP)                   | [mcp](mcp/app.ts)         |
| offer MCP resources and prompts                              | [mcp](mcp/app.ts)         |

## By folder

What each one shows, and what it needs to start, is in the guide
[Examples](../docs/examples.md).

`auth-jwt`, `basic-api`, `batching`, `better-auth`, `brace-auth`, `cache`, `client`, `cloudflare`, `config`,
`controllers`, `credentials`, `decorators`, `dependency-injection`, `deployment`, `drizzle`,
`errors`, `events`, `graphql`, `guards`, `helpdesk`, `i18n`, `idempotency`, `inheritance`, `instances`,
`jobs`, `kysely`, `lifecycle`, `locks`, `mail`, `mcp`, `middleware`, `openapi`, `opentelemetry`,
`orders`, `outbox`, `own-server`, `permissions`, `plugin`, `prisma`, `queues`, `rate-limiting`, `repository`,
`resilience`, `shop`, `site`, `sqlite`, `storage`, `streaming`, `tasks`, `testing`, `uploads`,
`validation`, `versioning`, `webhooks`, `websockets`.

`opentelemetry` has a `telemetry.ts` that starts the SDK, and needs two more packages,
`@opentelemetry/api` and `@opentelemetry/sdk-node`. The example `graphql` needs one,
`graphql`.

`site` has a `views` folder with its BraceML files beside its other files, and `websockets` has the page
to try it in, `page.ts`.

`cloudflare` is a Worker: `main.ts` is what `wrangler` runs, with `wrangler.jsonc`, and it needs
`wrangler` and `croner`. [Its README](cloudflare/README.md) says how.

`deployment` is a small project too: its `main.ts` starts the server, `worker.ts` the worker and
`migrate.ts` the migration, and it has a `package.json` of its own for its image. [Its
README](deployment/README.md) lists the files.

`drizzle`, `repository`, `outbox`, `orders` and `sqlite` have more files: their tables, their
Drizzle Kit configuration and their migrations. Their own READMEs list them
([drizzle](drizzle/README.md), [repository](repository/README.md), [outbox](outbox/README.md),
[orders](orders/README.md), [sqlite](sqlite/README.md)).

`kysely` and `prisma` have the files of their database too, which [the Kysely README](kysely/README.md)
and [the Prisma README](prisma/README.md) list. They need packages of their own: `kysely`, or
`@prisma/client`, `@prisma/adapter-pg` and `prisma`.

`better-auth` is a small project and not one file: `app.ts` has the account routes and the
options, and the rest is in files of their own, which [its README](better-auth/README.md)
lists. It needs two more packages, `better-auth` and `@better-auth/drizzle-adapter`.

The guides are in [`docs/`](../docs/README.md). If you know Nest, read
[Hino for agents](../docs/for-agents.md) first.
