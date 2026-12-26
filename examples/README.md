# Hino examples

One small app per feature. Every folder has the same three files, and no folder needs
another, so one can be copied alone:

- `app.ts`: the code, with a comment at the top that says what it shows, which guide
  explains it, and what Nest would have had in its place. It exports the app's `options`
  and `buildApp()`.
- `main.ts`: starts it with `listen()`.
- `app.test.ts`: calls its routes through `createTestApp`, so it also shows how to test
  the feature.

All of them are type-checked and tested with the package, so they match the version they
come with.

```powershell
npx tsx examples/controllers/main.ts
```

## By task

| I want to                                                            | Example                                             |
| -------------------------------------------------------------------- | --------------------------------------------------- |
| see the features together in one small API                           | [basic-api](basic-api/app.ts)                       |
| write a controller: paths, status codes, headers, redirects          | [controllers](controllers/app.ts)                   |
| return `201`, `204` or a redirect                                    | [controllers](controllers/app.ts)                   |
| validate a request body, path parameters or a query string           | [validation](validation/app.ts)                     |
| remove fields from a response, such as a password hash               | [validation](validation/app.ts)                     |
| read and check cookies                                               | [validation](validation/app.ts)                     |
| answer with one of several statuses, such as `200` or `202`          | [validation](validation/app.ts)                     |
| limit the size of a request body                                     | [validation](validation/app.ts)                     |
| take a file from a form, and check its size and type                 | [uploads](uploads/app.ts)                           |
| stream a large upload to disk without holding it in memory           | [uploads](uploads/app.ts)                           |
| send a file back as a download                                       | [uploads](uploads/app.ts)                           |
| keep files on disk or in S3, and give them back                      | [storage](storage/app.ts)                           |
| keep two versions of an API side by side                             | [versioning](versioning/app.ts)                     |
| share a service between controllers                                  | [dependency-injection](dependency-injection/app.ts) |
| inject a value, a factory or an interface (a token)                  | [dependency-injection](dependency-injection/app.ts) |
| collect a list of providers under one token (`multi`)                | [dependency-injection](dependency-injection/app.ts) |
| let two services use each other without a circular dependency        | [dependency-injection](dependency-injection/app.ts) |
| have one object per request                                          | [dependency-injection](dependency-injection/app.ts) |
| protect routes, and leave some public                                | [guards](guards/app.ts)                             |
| check roles                                                          | [guards](guards/app.ts)                             |
| pass the signed-in user from a guard to a handler                    | [guards](guards/app.ts)                             |
| sign in with a JWT                                                   | [auth-jwt](auth-jwt/app.ts)                         |
| check roles from a token, with the guards of `hinojs/auth`           | [auth-jwt](auth-jwt/app.ts)                         |
| test a guarded route without a token                                 | [auth-jwt](auth-jwt/app.test.ts)                    |
| let a user change only what is theirs (permissions)                  | [permissions](permissions/app.ts)                   |
| test that no route gives a record to a stranger                      | [permissions](permissions/app.test.ts)              |
| have sign-up, sign-in and sessions done by better-auth               | [better-auth](better-auth/app.ts)                   |
| check roles that better-auth keeps, and call its admin endpoints     | [better-auth](better-auth/admin.ts)                 |
| see a small project in several files, with a database and accounts   | [better-auth](better-auth/README.md)                |
| add CORS, security headers or a request id                           | [middleware](middleware/app.ts)                     |
| write middleware that uses a service (Nest's interceptor)            | [middleware](middleware/app.ts)                     |
| limit how many requests a client may send                            | [rate-limiting](rate-limiting/app.ts)               |
| know the client's address behind a proxy                             | [rate-limiting](rate-limiting/app.ts)               |
| let a client send a payment again without paying twice               | [idempotency](idempotency/app.ts)                   |
| take a signed webhook from another service                           | [webhooks](webhooks/app.ts)                         |
| run a seed, a script or a console with the app's services            | [tasks](tasks/app.ts)                               |
| answer with an error                                                 | [errors](errors/app.ts)                             |
| turn my own error classes into HTTP errors (Nest's exception filter) | [errors](errors/app.ts)                             |
| read and check environment variables                                 | [config](config/app.ts)                             |
| run code at startup and at shutdown                                  | [lifecycle](lifecycle/app.ts)                       |
| add health endpoints: liveness and readiness                         | [lifecycle](lifecycle/app.ts)                       |
| log every request, and find the lines of one request by its id       | [lifecycle](lifecycle/app.ts)                       |
| shut down without dropping requests behind a load balancer           | [lifecycle](lifecycle/main.ts)                      |
| trace a request through a queue to its consumer (OpenTelemetry)      | [opentelemetry](opentelemetry/app.ts)               |
| test routes without a server, with fakes for services                | [testing](testing/app.test.ts)                      |
| run a method on a schedule (cron, interval)                          | [jobs](jobs/app.ts)                                 |
| tell other parts of the app that something happened                  | [events](events/app.ts)                             |
| keep what is costly to load, in memory or Redis (cache)              | [cache](cache/app.ts)                               |
| drop cached values when a write makes them old (tags)                | [cache](cache/app.ts)                               |
| do work after the response, with retries                             | [queues](queues/app.ts)                             |
| send mail through a queue, over SMTP, and read it in a test          | [mail](mail/app.ts)                                 |
| answer in the caller's language (translations, validation messages)  | [i18n](i18n/app.ts)                                 |
| add a job or emit an event together with the data, and lose neither  | [outbox](outbox/app.ts)                             |
| do a job once though it comes twice                                  | [outbox](outbox/app.ts)                             |
| run a cron job on one instance when the app runs as several          | [instances](instances/app.ts)                       |
| let one caller at a time do a piece of work, over all instances      | [locks](locks/app.ts)                               |
| tell every instance of the app that something changed                | [instances](instances/app.ts)                       |
| write a plugin: my own decorator, routes, events and a clean stop    | [plugin](plugin/app.ts)                             |
| publish an OpenAPI document and Swagger UI                           | [openapi](openapi/app.ts)                           |
| call the API from TypeScript with checked types                      | [client](client/app.ts)                             |
| use a database: tables, queries, a transaction (Drizzle, PostgreSQL) | [drizzle](drizzle/app.ts)                           |
| write and apply database migrations                                  | [drizzle](drizzle/README.md)                        |
| test code that uses the database, without a database server          | [drizzle](drizzle/app.test.ts)                      |
| not write `findById`, `insert` and `update` for every table          | [repository](repository/app.ts)                     |
| use one transaction across services, and emit an event after commit  | [repository](repository/app.ts)                     |
| return a page with a cursor, as a contract                           | [repository](repository/app.ts)                     |
| render HTML pages, with a layout, a form and error pages             | [site](site/app.ts)                                 |
| serve pages and a JSON API from one app                              | [site](site/app.ts)                                 |
| let an AI agent call routes as tools (MCP)                           | [mcp](mcp/app.ts)                                   |
| stream a response (server-sent events)                               | [streaming](streaming/app.ts)                       |
| keep a connection open that both sides send on (WebSocket)           | [websockets](websockets/app.ts)                     |
| send to everyone in a room, from a route or a service                | [websockets](websockets/app.ts)                     |
| test a WebSocket without a server                                    | [websockets](websockets/app.test.ts)                |

## By folder

What each one shows, and what it needs to start, is in the guide
[Examples](../docs/examples.md).

`auth-jwt`, `basic-api`, `better-auth`, `cache`, `client`, `config`, `controllers`, `dependency-injection`,
`drizzle`, `errors`, `events`, `guards`, `i18n`, `idempotency`, `instances`, `jobs`, `lifecycle`, `locks`, `mail`, `mcp`, `middleware`, `openapi`, `opentelemetry`, `outbox`, `permissions`, `plugin`,
`queues`, `rate-limiting`, `repository`, `site`, `storage`, `streaming`, `tasks`, `testing`, `uploads`, `validation`, `versioning`, `webhooks`, `websockets`.

`opentelemetry` has a `telemetry.ts` that starts the SDK, and needs two more packages,
`@opentelemetry/api` and `@opentelemetry/sdk-node`.

`site` has a `views` folder with its BraceML files beside the three, and `websockets` has the page
to try it in, `page.ts`.

`drizzle`, `repository` and `outbox` have more files than the three: their tables, their Drizzle
Kit configuration and their migrations. Their own READMEs list them
([drizzle](drizzle/README.md), [repository](repository/README.md), [outbox](outbox/README.md)).

`better-auth` is a small project and not one file: `app.ts` has the account routes and the
options, and the rest is in files of their own, which [its README](better-auth/README.md)
lists. It needs two more packages, `better-auth` and `@better-auth/drizzle-adapter`.

The guides are in [`docs/`](../docs/README.md). If you know Nest, read
[Hino for agents](../docs/for-agents.md) first.
