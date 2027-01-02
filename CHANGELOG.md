# Changelog

On npm from 0.47.0 on. The versions before it mark the state of the repository.

## 0.67.0

2027-01-02

Added:

- `hinojs/auth/jwt`: `jwtAuth({ requireExp: true })` and the same option of `jwtAuthenticator()` refuse a
  token that has no `exp`. Without it such a token is taken for as long as its key is.

Fixed:

- `hinojs/outbox`: `flush()` of a relay that does not look at the table by itself, as on demand and under
  `testOutbox()`, now keeps the claim of a listener that runs longer than 60 seconds, and gives up a queue
  or a transport that has not answered in that time. Before, another `flush()` could run the listener a
  second time beside the first, and a queue that never answered kept `flush()` waiting for ever.

Changed:

- The lowest `ws` for `hinojs/ws` on Node is 8.23.4, up from 8.17.1. The versions below it can be stopped by
  a client: GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525. An
  application with an older `ws` updates it: `pnpm up ws`.

## 0.66.0

2026-12-31

Added:

- The outbox without Drizzle in the application (experimental): `kyselyOutbox()` of `hinojs/outbox/kysely`,
  `prismaOutbox()` of `hinojs/outbox/prisma`, and `sqlOutbox()` of `hinojs/outbox/sql` for any other client of
  PostgreSQL. A message joins the application's own transaction with `outbox.in(tx)`, and `outbox.transaction()`
  is the client's transaction that waits for its messages and sends them at once. None of the three entries imports
  `drizzle-orm`. `kysely` and `@prisma/client` are new optional peers. The table is that of `outboxTable()`, with its
  SQL in [`docs/outbox.md`](docs/outbox.md#without-drizzle). The examples of Kysely and Prisma use it.
- `Outbox` has `in(tx)` and `transaction()`. With `hinojs/drizzle` both reject, for the outbox knows the transaction.
- [`docs/stability.md`](docs/stability.md): which entries are stable and which experimental, how a name is retired,
  and which versions get fixes.

Changed:

- `Outbox` of `hinojs/outbox`, and so the `Mailer` that sends through it, runs its statements as SQL text through Drizzle, the same statements as for every
  client, and no longer with Drizzle's query builder. Claiming, retrying, giving up and sending are as they were, and
  so is the table. A test that counts or fails the queries of an outbox with a spy on `db.delete()`, `db.update()`
  or `db.select()` has to spy on `db.execute()` (PostgreSQL) or `db.all()` (SQLite) instead.
- Every peer range has an upper bound, at the newest major version that the tests install: `@braceml/html`
  `<1.0.0`, `@electric-sql/pglite` `<1.0.0`, `@hono/node-server` `<3.0.0`, `@hono/swagger-ui` `<1.0.0`,
  `@libsql/client` `<1.0.0`, `@modelcontextprotocol/sdk` `<2.0.0`, `bullmq` `<7.0.0`, `croner` `<12.0.0`,
  `drizzle-orm` `<2.0.0`, `esbuild` `<1.0.0`, `kysely` `<1.0.0`, `@prisma/client` `<8.0.0`, `nodemailer` `<12.0.0`, `ws` `<9.0.0` and `zod` `<5.0.0`.
  A new major version of a peer comes with a minor version of Hino, after its tests pass.
- Some lowest versions were too low and are raised. An application below one of them has to update it:
  `@hono/node-server` `>=2.1.12` (`serveApp()` and sockets), `better-auth` `>=1.7.3` (a sign-in after a sign-up),
  `bullmq` `>=5.59.0` (the headers of a job, and the rule of a job id), `croner` `>=10.0.0` (`W` in a cron
  expression), `esbuild` `>=0.21.5` (the metadata of inherited decorators) and `zod` `>=4.2.0` (JSON Schema for
  OpenAPI and MCP).
- `pnpm check:lowest` and a job of CI run the tests with every peer at its lowest version.

## 0.65.0

2026-12-30

Added:

- `hinojs/postgres`: `databaseErrors()` for PostgreSQL without Drizzle. It reads the codes of PostgreSQL along the
  causes of an error, so it works with Kysely and with `pg` alone, and the entry imports no `drizzle-orm`.
  `databaseErrors()` of `hinojs/drizzle` is as before: it wraps this one and adds the two errors of the repository.
- A guide for other ORMs, [`docs/orms.md`](docs/orms.md): the client as a provider, a transaction that services
  share, the errors and the tests, for Kysely and for Prisma 7, with `examples/kysely` and `examples/prisma`. It
  says what is there only with Drizzle: `Repository`, `paginate`, the factory, `memoryDatabase` and the outbox.

## 0.64.0

2026-12-29

Added:

- `hinojs/client`: `refusalOf()`, one reader for what `createClient()` and `createGraphqlClient()` throw and for
  the `errors` of a GraphQL call, and `refusalIn()` for a `Response` with a problem document. They give the status,
  the message when the server said one for a person, the `reason` and the issues of a refusal (400 to 499), and
  `undefined` for everything else, a fault of the server included.
- `hinojs/node`: `serveApp()`, a built single-page app beside the API, at the root of the host: its files with
  their cache headers, `index.html` for every address of a page, and a `404` for the API's paths, a missing file,
  a dotfile and a link that leads out of the folder.

## 0.63.0

2026-12-29

Added:

- `hinojs/client`: `GraphqlExtensions`, an interface that an application adds its own fields of `extensions` to, so
  that the errors of a GraphQL call have them with their types.

Documentation: stopping a subscription with its `signal` makes the loop throw an `AbortError`, which the guide now says
and its example catches.

## 0.62.0

2026-12-28

Added:

- `hinojs/client`: `request()` on every method that is not a socket gives the call as it would be sent,
  without sending it: URL, method, headers and body, with the type of the answer. It is what torioki's
  `query` takes, so that a typed call can be cached.

## 0.61.1

The low findings of the same audit, and what its documentation findings ask for.

Added:

- A new guide, `docs/security.md`: what to switch on before production, and what stays your work.

Changed:

- The peer range of `@hono/node-server` starts at 2.1.4, the first version that accepts Hono 5. It was 1.13.0.
  Sockets on Node still need 2.1.13.

Fixed:

- Two mounted routers at one path, of which the second could never answer, stop the boot.
- A limit by user applies to a guarded controller below the path of a public mounted router.
- Two routes whose paths differ only after a `:` inside a segment are no longer called duplicates.
- Errors of mounted routers are not answered with error pages, the version in `Accept` is read in any case and
  quoted, and GraphiQL may sit beside a guarded path.
- `hinojs/client`: a `:` inside a segment stays text when no value is given for it, so a route such as
  `/items:batchGet` can be called; a forgotten parameter of that kind is now sent as its name. A handler named
  `toString` is in the manifest, and a socket that opens late is closed.
- MCP: `allowedHosts` in any case, `definitions` of a schema are kept in a tool's input, and a value in a
  resource address may hold the delimiter.
- The logger's fallback line redacts and cuts addresses, a getter among the fields no longer throws, and the
  fields of a child logger win over a plugin's.
- `paginate()` accepts its own cursor over an infinite, BC or five-digit date, and `Outbox.flush()` rejects
  after the outbox has stopped.
- Every key of a `kid` in a JWKS is tried, an SMTP server that refuses every recipient without naming one is
  tried again, a webhook's id has to be a field of its own, and the list of signed-out callers is cleaned up.
- An invalid shutdown time is warned about and replaced, leading zeros in a cron field work, and the bearer
  subprotocol of a WebSocket is answered on Cloudflare.
- A plural form that is not a string stops the boot, a closed SQLite database refuses a waiting call, an aborted
  signal ends the pause of a retry, and expired locks in memory are removed.
- `create-hinojs`: a `PORT` that is not a port is refused, `isolatedModules` is set, `pnpm-workspace.yaml` is
  written only for a pnpm project outside a monorepo, and the printed `cd` works for a folder that starts with
  `-`.
- The guides: ArkType keeps fields that a `response` schema does not declare unless its type deletes them, the
  import paths, `mount`, `startOnDemand` and `ConfigError`.

## 0.61.0

The medium findings of the same audit. Some of them refuse what was accepted before: read "Changed" before you
upgrade.

Changed, and may need a change in your application:

- `s3Storage()` refuses a `url` with `http://` on another machine. Use `https://`, or `allowHttp: true` for a
  store in a network of your own. `localhost` and loopback addresses work as before.
- `jwtAuth()`: with an `Authorization: Bearer` header the cookie is not read, also when the header is malformed or
  empty. Such a request is now a `401`.
- `betterAuthPlugin()` refuses a page of `http:` when the app is reached by `https:`. Behind a proxy that ends TLS,
  let it send `X-Forwarded-Proto: https`.
- `betterAuthPlugin()` with `basePath: '/'`: a request from another site to your own routes is a `403`
  `cross_site`, as with any other `basePath`.
- `braceAuthPlugin()` leaves only the `/callback` routes of its own routers to `createOAuth()`. Another route whose
  path ends like that is checked as every other.
- `braceml()` stops the boot for a view outside the views folder, also through a link, and for an empty `views`.
- Mail: `/` and `\` in the filename of an attachment become `_`.
- `paginate({ secret })`: the signature covers `direction`, and nothing may follow it. A signed cursor from before
  the upgrade is a `400` (`InvalidCursorError`), so the client starts at the first page again. During a rolling
  upgrade, old and new instances refuse each other's signed cursors. Unsigned cursors stay valid.
- `paginate()`, `batches()` and `paginateByOffset()` throw when `direction` is anything but `'asc'`, `'desc'` or
  `undefined`. Before, another value could sort the other way, drop the order or fail in the query.
- `Outbox.flush()` rejects when the table cannot be read; it used to resolve.
- A loader refuses a `maxBatch` that is not a whole number.
- `hinojs/client` and MCP tools refuse an optional path parameter when one in front of it is left out: its value
  arrived as the other parameter.
- The OpenAPI document changes where it was wrong: paths that never answered are gone, and some `operationId`s
  may differ.
- A request-scoped provider with `onRequestEnd()` can no longer be created after its request has ended, which
  includes the callback of Hono's `stream()`. It throws; before, its hook was never called.

Fixed:

- better-auth: a `Host` with capitals or with its default port is this host.
- brace-auth: the callback of a plugin at `path: '/'` is let through.
- Mail: attachments are counted while they are read, and the streams of the others are closed when one breaks.
- `s3Storage()` with a `+` in the path of `url` was refused by the store with `SignatureDoesNotMatch`.
- When the answer to the end of a multipart upload is lost, a store that writes ETags in capitals no longer makes
  `put` fail.
- `uploadParts()` no longer parses a piece of the body that arrives after the upload failed or the loop was left.
- Cursor values that PostgreSQL cannot hold, such as some timestamps and numbers, are a `400`, not a `500` or an
  empty page.
- Pages ordered by a JSON column that is `NOT NULL` go on after a row whose JSON is `null`. They ended there.
- `orderBy`, `target` and `version` of a repository take only the table's columns, not names such as `toString`.
- The outbox leaves no timer or running query when it stops without draining.
- `idempotency` in memory lets an owner renew its claim when the store is full. `cache` in memory forgets claims
  after ten minutes, so a longer load may not be stored.
- A loader reads a key again after an `Error` row.
- `onRequestEnd()` is called once for an instance that two providers give, and also for what the answer to an
  unknown path creates, without middleware too. An app that is mounted in another one no longer ends the request
  while the middleware of the outer app still runs.
- Cloudflare: only the route that answers a request, for its API version, sends a handshake to the object of the
  sockets; background work inside that object is given to its `waitUntil`; a socket that a plain Hono handler
  opens there no longer keeps a place of `maxSockets`; and `HinoStore` asks again for an alarm that could not be
  set.
- `app.close()` waits for an `@Sse()` route whose async handler has not returned its stream yet, and an `@Sse()`
  generator is released when a header cannot be set.
- The OpenAPI document has `@ApiSecurity()` of a route without guards, the right paths for several optional
  parameters and for a `:` inside a segment, the route that answers when several share a path and method,
  correct references to a part of a renamed definition, and the files inside an `allOf`.
- A clock that is set back no longer lengthens the rest of a cache or rate limit store, a late error no longer
  reopens a store that hangs, and more than 1024 attempts with `backoff: 0` work.

## 0.60.0

Security fixes from an audit of 0.58.1. Several of them refuse what was accepted before: read "Changed" before you
upgrade.

Changed, and may need a change in your application:

- `openapi()` and `mcp()` are behind the app's `guards`, as `graphql()` is, and `requireGuards` stops the boot when
  one has neither guards nor `public: true`. Both take `guards` and `public`. If a guard reads a token, a browser
  cannot open Swagger UI: give `openapi()` `public: true`, and keep `middleware` such as `basicAuth` if the document
  is not for everybody. For an MCP server that is closed by `middleware` or whose lists are open, say
  `public: true`; if a guard reads a header other than `Authorization`, add it to `forward`.
- `mcp()` is under the app's `prefix`: with `prefix: 'api'` the endpoint moves from `/mcp` to `/api/mcp`, so give
  clients the new address. A `path` that already begins with the prefix stops the boot.
- `mcp()`: its `middleware` runs after the guards, so put `cors()` in the app's `middleware`. The default limit of
  `rateLimit()` counts requests to the endpoint, and over it the client gets a `429`.
- `openapi()`: a controller with a `GET` or `@All` route at the path of the document or of the page stops the boot.
  The two are counted by `rateLimit()`, and are in `app.mounts()` and no longer in `app.plainRoutes()`.
- A request body without a `Content-Type` is a `415`.
- `bodyLimit` also covers `@Options()` and every route with a `body` schema.
- A mounted router whose path has a `*`, ends in an optional parameter, or has a pattern with a `/` stops the boot,
  as its guards did not cover all of it. Write `auth`, not `auth/*`.
- `graphql()`: `maxFields`, 2000 by default, is the most fields of an operation with its fragments expanded;
  `false` turns it off. With `introspection`, reading the schema is limited to 250 fields, 15 deep (or `maxDepth` if
  that is more), without aliases below `__schema` and `__type`, and only at the top of a query. The query of
  GraphiQL passes. `__schema` and `__type` count for `maxDepth` and `maxRootFields`, also in `depthLimit()`.
- `graphql()`: the guards of a field and the `permissions` rule are asked again for each field of `Mutation`.
- `hinojs/client`: `send` and `listen` refuse `headers`, `partial` and `retry` among the variables unless the
  operation declares them, and `name` when the document has several operations and none was chosen.

Added:

- `openapi({ guards, public })` and `mcp({ guards, public })`.
- `graphql()` and `graphqlCost()`: `maxFields`, and `introspection` as a `limit` among the refusals of
  `graphqlCost()`.

Fixed:

- `hinojs/drizzle`: with an expression as `orderBy`, `paginate()` put `direction` into the SQL as it was, so an
  application that passed it on unchecked from a request allowed SQL injection (since 0.59.0).
- A socket whose caller was signed out while it was opening is closed with `4401` and receives nothing that was
  queued for it.
- GraphiQL and Swagger UI cannot be shown in a frame.
- With `path: '/'` and a `prefix`, GraphiQL and field guards of `graphql()` get the real path of the endpoint.
- A body that a plugin's `before` step puts in the place of the request is counted, also in an app without
  middleware.
- An error on an `@Idempotent()` route, or one with `webhookSignature({ once })`, no longer gets the
  `Cache-Control`, `Content-Length` and `Content-Encoding` of the answer that was thrown away.
- `guardUnknownPaths` asks the guards of a controller at `files/*` or `files/:id?` for `/files` too.
- A tool call of MCP is counted for its own client when the request that made it was counted for another.
- A prerelease is published to npm under the tag `next`, and `create-hinojs` only when its `hinojs` is there.

## 0.59.0

Added:

- `hinojs`: `checkValue(schema, value, { status, path, in })` checks a value with a schema outside of a route, and throws
  the `ValidationException` of a route. `checkValueAsync` is for a schema that is asynchronous. `ValidationException` takes
  `{ status }`. See [Checking a value yourself](docs/validation.md#checking-a-value-yourself).
- `hinojs/graphql`: `graphqlCost(schema, query, options)` says the cost, the depth and the root fields of an operation, and
  which limits would refuse it. See [Checking your own queries](docs/graphql.md#checking-your-own-queries).
- `hinojs/graphql`: the option `scalars` of `graphql()` sets the functions of your own scalars.
- `hinojs/loader`: `defineLoader(load, options)` makes a loader from a function, with `key` for keys that are objects.
- `hinojs/drizzle`: `orderBy` of `paginate()` and `batches()` takes an SQL expression with its type. `paginate()` takes
  `limit: 0`, and `total: 'lazy'` counts when the total is asked for.
- `hinojs/drizzle`: the option `logger` of `memoryDatabase()`.

May need a change, when you come from 0.58:

- A repository that has a method of its own with the name `paginate` no longer compiles. Give your method another name.

## 0.58.1

Fixed:

- `hinojs/client`: `gql.send(document, options)` for a document without variables compiled, and the options were sent as
  the variables, so that a `fetch` given there was not used. It is now an error of the compiler, and the client throws
  with what to write: `gql.send(document, {}, options)`. The same for `listen`.

## 0.58.0

Added:

- `hinojs/client`: `createGraphqlClient({ baseUrl })`, without the file of the schema, gives a client with `send` and
  `listen` only, of the new type `GraphqlDocumentClient`. A project whose queries are all documents of gql.tada or another
  tool no longer makes `graphql-schema.ts`. See [GraphQL text](docs/graphql.md#graphql-text-with-gqltada).

## 0.57.0

Added:

- `hinojs/client`: `gql.send(document, variables, options)` sends a query or a mutation that another tool made, and
  `gql.listen` a subscription. They take the documents of gql.tada, a `TypedDocumentNode` and the typed string of GraphQL
  Code Generator, and the answer and the variables have the types of the document. The options, errors, `partial` and the
  reconnecting stream are those of the other calls. See [GraphQL text](docs/graphql.md#graphql-text-with-gqltada).
- `hinojs/client`: the types `TypedDocument`, and `ArgumentsOf<T, F>` for the arguments of a field.

Changed:

- The compiler's messages for a mistake in a query name the field and the type.
- Each method of the GraphQL client has one signature, so `partial` held in a variable gives both forms of the answer.
- `''` and `0` leave a field out, as `false`, `null` and `undefined` do.
- A selection that its conditions left empty no longer throws: the client asks for `__typename` in its place, and the answer
  has `{}` there.
- The types of the GraphQL client are less work for the type checker.

Fixed:

- The error for an unknown argument at run time says which arguments the field has.

May need a change, when you come from 0.56:

- An argument on a field that has none is now refused by the compiler. Such a call always threw at run time.
- Code that writes a whole `GraphqlClient<S>` object of its own, such as a fake in a test, has to add `send` and `listen`.
- Code that relied on the error of a selection that was left empty now gets an answer with `{}` there.

## 0.56.1

Changed:

- A problem document of an error without headers of its own, such as a 404, a 500 or a failed validation,
  is handed to the server with a plain object of headers, which costs `@hono/node-server` less. The same
  headers arrive; on Node `Content-Length` is now the last of them.
- `uploadParts()` reads the body from Node's own request, without the web streams around it, where nothing else has
  touched the body and no limit has to count it. Limits, back pressure and a client that goes away work as before, and
  everywhere else, as on other runtimes and over HTTP/2, the body comes through the web stream as it did.

Fixed:

- `app.close()` waits `streamGrace` once for `@Sse()` and GraphQL streams, and no longer up to twice as long: a `finally` gets
  what is left of the grace period, and nothing once it is over.
- What `return()` of a stream's source throws, for example from a `finally`, is logged with the logger of the request, and
  no longer swallowed.
- `@Sse()`: a stream whose later event the response schema refuses is closed at once, not after the handler's `finally`.
- Injecting `Queues`, `EventBus`, `Cache`, `Locks`, `Scheduler`, `Storage`, `Outbox` or `Sockets` without its plugin names the
  missing plugin, and no longer advises to decorate a class of Hino.
- GraphQL: a [loader](docs/batching.md#in-graphql) kept its rows between two fields of one mutation, so the second got what was there
  before the first wrote. Loaders now forget their rows before each field of `Mutation`. A query is as before.
- `mail()` without `queues()` stops the boot with the name of the missing plugin, and no longer with the advice to decorate a
  class of Hino.
- Guides: who the caller is in [several mutations at once](docs/graphql.md#guards-on-a-field), `subscriptions.caller` on a
  [`@Public()` field](docs/graphql.md#a-subscription-without-a-guard), the functions of a [scalar](docs/graphql.md#errors),
  `__typename` for a union or an interface, the [visitor's address](docs/web-frameworks.md#the-address-of-the-visitor) inside
  SvelteKit, Next.js and Nuxt, and [counting tries](docs/rate-limiting.md#counting-in-a-service), since better-auth does not
  count calls of `auth.api`.

## 0.56.0

Added:

- Types for a front end that asks GraphQL: `createGraphqlTypes()` of `hinojs/graphql` makes one file from the schema, and
  `createGraphqlClient()` of `hinojs/client` takes a query as an object and gives a typed answer, for queries, mutations and
  subscriptions, without a plugin: see [Types for the front end](docs/graphql.md#types-for-the-front-end).

Fixed:

- `onRequestEnd` of a request-scoped provider runs after the `finally` of a GraphQL subscription or an `@Sse()` handler, however the
  stream ended. When a stream was cut, for example because the client left, it could run before, and what the
  `finally` still used was already given back. A handler that does not end is waited for up to `streamGrace` milliseconds; then the
  request ends without it. A listener that `feed()` removes asynchronously is waited for in the same way.
- An application with `declaration: true` builds again when it exports what `defineDatabase()` returns, a repository of it,
  or a `Get()` or `Socket()` decorator: TypeScript refused to write their types (TS2883), for some of the types had no name
  that the package exports. `hinojs/drizzle` and `hinojs/drizzle/sqlite` now export `ColumnOf`, `Key`, `NumberColumnOf`,
  `IdOf`, `Row`, `NewRow` and `TableOf`, and `hinojs` exports `HandlerInput` and `HandlerResult`. The repositories broke in
  0.54.0.

## 0.55.0

Added:

- `@Resolver()`, `@Query()`, `@Mutation()`, `@Subscription()` and `@ResolveField()` of `hinojs/graphql`:
  [resolver classes](docs/graphql.md#resolver-classes), also for the fields of other types. `@UseGuards()`, `@Roles()`,
  `@Permission()` and `@Public()` work on them, and `graphql({ fieldGuards })` guards every field of `Query` and `Mutation`:
  see [Guards on a field](docs/graphql.md#guards-on-a-field). `graphqlFields(app)` lists the fields with their guards, and
  a guard reads the field from `context.field`.
- `graphql({ subscriptions })`: [subscriptions](docs/graphql.md#subscriptions) as server-sent events, in the way of `graphql-sse`,
  off by default. A `@Subscription()` method returns an async iterable, and `feed()` makes one of a listener. The guards run
  once, at the start; `Subscriptions.disconnect(caller)` cuts what a user has open, `maxAge` every stream after an hour. There
  are limits for the endpoint and for a caller. The GraphiQL page runs them too.

Changed:

- A class in `resolvers` that is a `@Controller()`, or that inherits a decorator such as `@UseGuards()` without
  being a `@Resolver()`, stops the boot. The decorator did nothing there.

Fixed:

- GraphQL: `null` in a variable for an argument that cannot be `null` is answered as the client's error
  (`BAD_REQUEST`) and not logged. It was `INTERNAL`, with an error line in the log.

## 0.54.0

Added:

- `hinojs/drizzle/sqlite`: the repository layer of `hinojs/drizzle` on SQLite, with the same `Database`, `Repository` and
  `transaction()`. It takes `nodeSqlite()` of the new `hinojs/drizzle/node-sqlite` (Node 22.16, 24 or Bun), or
  `drizzle-orm/libsql` for a file, in memory and over HTTP, also on Cloudflare Workers. In a file or in memory a transaction has
  the database to itself, and other queries wait for `wait` milliseconds, 10000 by default: then it is a
  `DatabaseBusyError`, a `503`. D1 and Drizzle's synchronous drivers are refused when they connect.
- `databaseErrors()` of `hinojs/drizzle/sqlite` answers SQLite's constraints as that of PostgreSQL does: a unique and a
  foreign-key violation are a `409`, and a check is one when it is named. A constraint gets its own error by Drizzle's
  name, such as `users_email_unique`. A foreign key cannot be named, for SQLite does not say which one failed.
- `hinojs/outbox` works on SQLite, with a database of `hinojs/drizzle/sqlite` and the table of the new
  `sqliteOutboxTable()`: the same guarantees as on PostgreSQL, also with several processes on one file. The app does not start
  when the id of the table in the database is not `autoincrement`, for a message could then be deleted that was never sent.
- `memoryDatabase()` of `hinojs/drizzle/node-sqlite` puts SQLite in memory in the place of the application's database and
  applies the migrations, for tests.
- SQLite in the guides of [repositories](docs/repositories.md#sqlite) and the [outbox](docs/outbox.md#on-sqlite), with
  why D1 is left out, and an example on `node:sqlite` in `examples/sqlite`.

## 0.53.2

Fixed:

- Hino takes a request that only behaves like a `Request`, as Nuxt gives it to a route. Before, a request with a body but
  no `Content-Length`, such as a `DELETE`, answered `500` with `Failed to parse URL from [object Request]`, and so did
  `rawBody()` and `@Idempotent()`. See the guide for [Nuxt](docs/nuxt.md#the-route).

## 0.53.1

The same code as 0.53.0. Of that version only `create-hinojs` reached npm, so a new project could not install `hinojs`.

## 0.53.0

Added:

- `graphql({ ui: 'graphiql' })`: a [GraphiQL page](docs/graphql.md#a-page-to-try-queries-in) to try queries in. It needs
  `introspection: true`, and where `NODE_ENV` is `production` it stops the boot unless `uiInProduction` is set. `uiAssets`
  is for files that the app serves itself.
- `graphql({ cost })`: a [limit on the cost of a query](docs/graphql.md#what-a-query-costs), from a weight for each field
  and the size of each list. An argument such as `first` gets a largest value.

## 0.52.0

Added:

- `hinojs/loader`: a `Loader` collects the rows that one request asks for one by one and reads them with one
  call, as `dataloader` does. It is a request-scoped provider, needs no package and works without GraphQL. The
  [guide](docs/batching.md) shows 51 calls of a database become 2.

Fixed:

- `onRequestEnd` is called for what a router of `mount` resolves in an app without middleware and without guards
  in front of the router, such as one with `public: true`. It never was. A router that answers with
  Hono's `stream()` or `streamSSE()` has it called when the response is returned, while the stream still runs,
  as in an app with middleware. Only an `@Sse()` stream is waited for.

## 0.51.0

Added:

- `hinojs/graphql`: `graphql({ schema, resolvers })` adds a GraphQL endpoint behind the guards of the app, with
  services as resolvers. It takes JSON by `POST` only, limits the size, the tokens, the depth and the fields of a query, keeps
  the schema closed unless `introspection` says otherwise, and sends and logs what a resolver throws as an error of a
  route. It needs `graphql` 16.15 or a later 16. The [guide](docs/graphql.md) has the statuses and the codes.
- `otel()` puts the type and the name of a GraphQL operation on the span of its request.

## 0.50.0

Added:

- `hinojs/resilience`: `timeout`, `retry` and `circuitBreaker`, functions around one call to another service, with a
  [guide](docs/resilience.md) and an example. `timeout` aborts a signal and rejects at its time. `retry` wants to know that
  a second attempt does no harm: `safe: true` or an `idempotencyKey`. `circuitBreaker` counts for one process.
- `resilienceErrors()` for `mapError`: a timeout is a `504`, and an open circuit a `503` with `Retry-After`.
- With `otel()`, each attempt of a `retry` is a span, and a circuit that changes its state an event of the active span.

## 0.49.0

The small items that finished milestones had left open.

Added:

- `paginate({ secret })` of `hinojs/drizzle` signs the cursors (HMAC-SHA256), so that a client cannot
  make or change one.
- `databaseErrors()` turns an exclusion violation (`23P01`) into a `409`. It was a `500`.
- `schedule({ lockTtl, lockWait })`.
- A logger may say `isLevelEnabled(level)`. With `false`, and with `logger: false`, the error of a
  request is no longer cleaned for a log that nothing writes.

Fixed:

- A stream that waits for its first event when the app closes is waited for up to `streamGrace`, and
  is ended if the event comes later. It could go on for as long as the handler did. The first event
  of a stream is bounded on closing as the others are, and the stream of an `async` handler that returns
  after the close is ended as it begins.
- A cursor with a number out of the range of `smallint` or `bigint`, or with a day or time that there
  is not, is an `InvalidCursorError` and not an error of the database.
- `upsert()` with a column that the table does not have says so.
- `databaseErrors()` took a constraint named like a property of every object, such as `constructor`,
  for one that you named.
- A cron expression that croner cannot read stops the boot before the bootstrap hooks.
- `attempts`, `backoff` and `delay` that are not such a number throw in `createQueue()` and `add()`.
- `hinojs/client`: a JSON content type is read in any case; an empty answer without a content type is
  `undefined` and not `''`; a cookie name with `;`, `=` or a space is refused.
- `hinojs/vite` leaves out `node_modules` in a path with backslashes too.

## 0.48.0

Hino on Cloudflare Workers: the [guide](docs/cloudflare.md) has a table of every module. It was tried on
`workerd`, Cloudflare's runtime, on a developer's machine, and not on a real account. Nothing has to be
changed in an application on Node.

Added:

- `hinojs/cloudflare`: `createWorker()` makes a Worker from what `createApp()` takes, and `inject(Bindings)` gives
  a service its `env`. What Cloudflare would silently never run stops the boot, with a message that says what
  to use.
- `durableStores()` keeps locks, rate limits, idempotency keys, webhook deliveries and the cache in Durable
  Objects. `HinoStore` in `hinojs/cloudflare/objects` is their class.
- `@Cron()` through Cron Triggers, and `cronTriggers(app)` to compare them with the configuration in a test.
- `cloudflareQueues()`, a queue adapter for Cloudflare Queues, for mail too.
- `@Socket()` in one Durable Object: `socketObjects` of `createWorker()` and `socketObject()` of
  `hinojs/cloudflare/objects`. `Sockets` reaches them from requests, cron jobs and queue consumers.
- `defineDatabase()` works through Hyperdrive, with one connection for each request.
- `r2Storage()` keeps files in R2 through its binding, without keys.
- For plugins: `Plugin.startOnDemand`, `app.onDemand` and `QueueAdapter.receive`.

Changed:

- `s3Storage` takes a buffer of 64 KiB for an upload and lets it grow to 8 MiB. It took 8 MiB for each.
- Whoever bundles an app that calls `memoryDatabase()` needs PGlite installed where it runs: bundlers do not
  follow that import any more.
- Without `croner`, `@Cron()` stops the boot with a message that says what to install.

Fixed:

- `rateLimit()` with a `key` and guards: with several requests waiting, one could end another's wait for a turn.
- A cache or rate-limit store that was away stayed away for this instance when the call that tried it again
  never ended. After a second the next call tries.
- A cache value that a slow load brings after its tag was dropped no longer removes the newer one.

## 0.47.0

What the load tests found. Nothing has to be changed in an application.

Changed:

- On Node, a request body without `Content-Length` (chunked, or HTTP/2) is counted where the server receives
  it, and costs about as much as one with a length. It used to cost about twice the CPU time. A handler that
  reads `c.env.incoming` itself is behind the body limit too, for a body without a length or with a
  `Content-Encoding`.
- `@Header('content-type', ...)` replaces the type that Hino gives a text or an object. It had no effect there.

Fixed:

- `paginate()` and `batches()` with an `orderBy` other than the key no longer get slower with depth: an index on
  the filter, the `orderBy` column and the key now serves the cursor too. Cursors that a client has stay valid.
- `@Header('content-type', ...)` on a handler that returns a `Response` without a type, such as `stream()`,
  was lost over HTTP, though not in `app.request()`.
- When a middleware has read a part of `c.req.raw.body` before the body limit, the rest is counted too. It
  passed without a limit.
- A connection stays open after a chunked body over the limit that the handler did not read.

## 0.46.0

Hino behind a load balancer, on Kubernetes and on a Redis Cluster. Nothing has to be changed in an application.

Added:

- `listen()` takes `keepAliveTimeout`: how long an idle connection stays open. Behind a load balancer set it
  longer than the balancer's idle time (an AWS ALB: `65_000`), so that it does not get a `502` on a
  connection that the server is closing. The default stays Node's.
- `otel()` reports how many jobs wait, are delayed, run and have failed in each queue the app consumes
  (`hino.queue.job.count`), and how many messages wait in the outbox and how old the oldest is
  (`hino.outbox.message.count`, `hino.outbox.message.oldest_age`).
- `QueueAdapter` has an optional `counts(queue)`. `bullmq()` and `memoryQueue()` have it; an adapter
  without it works as before.
- Redis Cluster. The stores for locks and the cache, and `bullmq()`, work with the `Cluster` of ioredis
  without a hash tag in the prefix. `redisStore(redis, { cluster: true })` in `hinojs/lock` and
  `hinojs/cache` is for a cluster behind one address. Keys on a single Redis are the same as before; on a
  cluster those of locks, the cache and queues are others.
- A guide, [Deployment](docs/deployment.md), and the example `deployment`: a Dockerfile, Kubernetes
  manifests, a worker and a migration job. `pnpm check:image` builds that image in CI and checks its probes
  and its shutdown.
- The example `orders`: a database, an outbox, a queue, a cache and a rate limit in one API.
  `pnpm bench:orders` puts it under load, next to the same application on plain Hono.
- A guide, [GraphQL](docs/graphql.md), and an example, with `@hono/graphql-server`.

Changed:

- `Queues.add()` with `bullmq()` rejects when Redis does not take the job in `readyTimeout`, 10 seconds by
  default. It waited for ever, and the request with it. The job may still be added when Redis is back.

Fixed:

- A database that restarts, or cuts an idle connection, no longer ends the process: the class of
  `defineDatabase()` listens to the pool of `pg` and logs a warning. With a `drizzle()` of your own, add the
  listener as in [the guide](docs/database.md).

## 0.45.0

The last part of the audit: the features that it missed. Nothing has to be changed in an application.

Added:

- `webhookSignature({ once: redisStore(redis) })` runs the handler once for each delivery, whatever
  path or version of the handler it comes to. A repeat gets a 2xx, a failed delivery runs again, two at
  once are a `409`, and a store that is down is a `503`. `keep` says for how long, and `scheme.id` names
  the id in the body for a sender of your own. `app.close()` waits for deliveries that are being handled.
- `lock: 'exclusive'` for `@Cron()` and `@Interval()`: no two instances run the job at the same time,
  and a tick that comes meanwhile is skipped. It needs the `locks()` plugin.
- `signal` in `Locks.run()`: a request whose client has gone stops waiting, and `run` rejects with a
  `LockAbortedError`.
- `EventLogs`, an `EventLog` for each tenant or user, with a limit on logs without a stream and on events.
- `startService()` of `hinojs/testing` makes one service without an app, awaits async factories, calls
  the lifecycle hooks and closes.
- `afterValidation` in a plugin's route steps gets the validated input of a request.
- `memoryDatabase()` in `hinojs/drizzle`. `testDatabase()` is its old name, and deprecated.

Changed:

- `/health` calls the database in memory `MemoryDatabase`, no longer `TestDatabase`.
- The contract of `IdempotencyStore.claim` says that a repeated claim by the same owner starts its
  lifetime anew. `memoryStore()` and `redisStore()` already did.

Fixed:

- A lock whose `acquire` was given up on after a second is given back also when the store answers later.

## 0.44.0

The third part of the audit: tokens, the guards of unknown paths, error answers, the logger and the
small findings. More mistakes stop the boot, each with a message that says what to write.

Changed, and may need a change in an application:

- `jwtAuth()` and `jwtAuthenticator()` stop the boot for an empty `secret`, an `alg` that does not
  exist, a time that is none, an `aud` list without a name, and an `iss` that is neither a text nor a
  regular expression: a list was not checked at all. For several issuers write a regular expression.
- `createApp()` stops the boot for a `health.timeout` or a `streamGrace` that is no time, `Infinity`
  included, and for an `@All()` in front of another route of the same path: it answered for that one,
  with its own guards. Declare it after the other.
- `Repository('…', { version })` refuses a `real` or `doublePrecision` column. Use `integer()`.
- `guardUnknownPaths` asks the controller with the most segments, and then the one with fixed text
  before a parameter: `users/admin` before `users/:id`. It was the longest text. Check controllers whose
  prefixes overlap.
- `@Header()` also applies to a `Response` that the handler returns, redirects included. A header that
  the `Response` has itself wins.
- An error drops the headers that were about the lost answer (its length, `etag`,
  `content-disposition`), and keeps of its `cache-control` only what forbids.
- In an app whose view renderer has an `errorView`, an error without a view goes through `renderProblem`.
- A content type that only begins like JSON or a form, such as `application/json-evil`, is a `415`.
- `app.close()` does not reject when a stream or socket fails to end: it logs that and goes on.
- The logger also redacts `smtpPass`, `bearer`, `csrf`, `sshKey`, `rawHeaders` and the password of a URL
  in any text. `redact: false` still redacts nothing.
- `decorators()` of `hinojs/vite` leaves JSX to Vite, with the runtime of the project. It was always
  `React.createElement`: a project that needs that sets `"jsx": "react"` in its `tsconfig.json`.
- `betterAuthPlugin()` also passes `PUT`, `PATCH` and `DELETE`, which some plugins of better-auth need.
- `lazy()` of an alias to a request-scoped provider, in a singleton, throws at once and not at first use.

Fixed:

- JWKS: a failed refresh is tried again after `cooldown`, not after `cacheFor`. A token with an empty
  `kid` causes no fetch, and a key of another kind under the same `kid` does not hide the new one.
- A tab after `Bearer` no longer makes the cookie win over the header.
- An error thrown after an answer was made is no longer cut to the length of that answer.
- A route without a version no longer hides a versioned one whose parameter has another name, and an
  `@All()` without a version none of the same path.
- Health requests that come together share one run of the checks.
- Errors for the log: PostgreSQL's messages no longer quote the value, a long text cannot stall the
  process, and errors that name each other are copied once.
- The container: circles of `useExisting` are named, an alias has the scope of what it stands for, and a
  provider that was refused leaves nothing behind.
- OpenAPI: a form with a list of itself, and two definitions with the same text that point at others.
- A webhook whose signature headers a proxy joined with a comma. A mail job that is no object is not
  tried again. An `include` with the flag `g` in `decorators()`. `PORT=""` in the starter.

## 0.43.0

The second part of the audit: streams, sockets, databases, queues, caches, locks and uploads. And
what a first evaluation with AI models found in the guides.

Added:

- `yield ssePing` opens a quiet `@Sse()` stream: the status and the headers go out before the first
  event. It is no event for a client, and keeps a proxy from closing the stream.
- `outbox({ maxAttempts })` sets a message that keeps failing aside. `messages({ failed: true })`
  lists those, and `retry()` sends them again. No migration is needed.
- `timeout` of `s3Storage()`, 30 seconds by default, and `readyTimeout` of `redisTransport()`, 10
  seconds.
- `context.getMetadata(Plan.KEY)` has the type of the decorator that `createDecorator()` made.
- A lock store may give its fencing token as a `bigint` or as digits in a string.
- An empty `NODE_REPL_HISTORY` turns the history of the console off.
- Guides: a recipe against webhooks that come twice, what a job knows about its tries, and how to read
  a number and a boolean from a query. The example there took `?notify=false` for `true`.

Changed, breaking:

- Work that goes on after its `transaction()` has ended throws, where it ran on a connection that may
  belong to another request. Await it, or start it in `afterCommit()`. So does work that an inner
  transaction left behind and that was rolled back. A listener of `void bus.emit()` that reads the
  database after the commit fails with a line in the log: emit in `afterCommit()`.
- Inner transactions that run at the same time, one of them rolled back, or one that still runs at the
  end, make the outer one fail, also with `Promise.allSettled()`. The same goes for a query of the outer
  one beside an inner one that is rolled back, which took it along without a word. Run them in turn.
- Queues refuse the job ids that are keys of BullMQ, such as `active`, which broke the whole queue.
  The queue in memory refuses what BullMQ refuses: ids such as `'42'` and `'a:b'`, and a colon in the
  name of a queue. Write `'order-42'`. No queue takes an empty id. `concurrency` has to be a whole
  number from 1.
- At most ten broadcasts can lead to one another. The next is not sent, with an error in the log: it was
  a loop without end. `events({ maxHops })` allows a longer chain.
- `redisTransport()` fails the boot after 10 seconds without Redis (`readyTimeout`).
- A job of the queue in memory does not see the `AsyncLocalStorage` of the code that added it.
- The lock of a tick of a schedule lives for 7 days, or one day for a job that runs more than once a
  minute, so that a late tick runs and never twice. A lock adapter of your own gets that `ttl`, and has
  to delete old locks if its store does not. A tick that comes later than that is skipped and logged.
- `command()` throws for a `short` that is not one character or is used twice.
- `sockets()` allows only origins of `http:` and `https:` by default, and behind a trusted proxy that
  ends TLS (`X-Forwarded-Proto` or `Forwarded`) no page of `http:`. List others, such as
  `capacitor://localhost`, in `origins`.
- A `@Tool()`, `@Resource()` or `@Prompt()` on a GET with a `body` schema stops the boot: its calls
  failed. Use `query`, or `@Post()`.
- When more requests of one address than the `limit` of the refusals are at the guards, the others
  wait, up to 10 seconds, and may get a `429`. Raise the limit where many users share an address.
- `defineMessages()` throws for a language that is given twice, such as `de` and `DE`.
- A lock store that answers with anything but a fence or `undefined` gives a `503`. Before, `null`
  counted as the lock.
- Locks and idempotency refuse at once for a second after their store did not answer three times.
- `s3Storage()` and `diskStorage()` check keys and content types also when they are called directly,
  and limits of an upload that are negative or no whole number are refused.
- The typed client sends the `cookie` header that you set along with `cookies`.
- For a server that you make yourself with sockets: `shouldUpgradeCallback` should take only a GET.

Fixed:

- Rate limits: guesses that are sent at the same moment no longer all reach the guards.
- Streams: a HEAD left the stream of an `@Sse()` route open; a schema that did not answer blocked the
  shutdown; a line break in the id of an event is refused.
- Sockets: a method no longer runs for a caller who was signed out meanwhile; `maxBuffered` counts
  bytes; a POST with an `Upgrade` header no longer runs the `@Get()` of the path.
- The typed client goes on after a broken message or an error in a listener, reads large events in
  linear time, and handles a root path and an error that is no object.
- `hinojs/mcp`: arguments with half a surrogate pair, or named like a property of every object.
- Cursors at the ends of a number's range and for `interval` and `time`; `flush()` of the outbox that
  never ended; queries of the outbox after the shutdown.
- Events: boot and shutdown with a Redis that does not answer. `app.close()` waits for what listeners
  emit during the shutdown, 5 seconds at most.
- Schedules: a tick that came more than a minute late could run on two instances.
- The queue in memory ran a job with a `delay` of more than 24 days at once.
- The idempotency store in memory stays within `maxSize`. An answer that does not fit is sent and not
  kept, and its repeat is a `409`.
- Cache: a load that failed no longer keeps out what another instance loaded; `deleteTags()` takes any
  number of tags; one request at a time tries a store that hung.
- Locks: extending is tried again soon after a failure, so a short pause of Redis loses no lock.
- `s3Storage()`: `get()` could go on without end when a HEAD is refused; an error inside a `200` at the
  end of an upload is tried again.
- Characters that turn the direction of a text, which can make `.exe` look like `.pdf`, are taken out
  of the names of downloads and attachments.
- Mail: nobody gets a second copy when the queue refuses the job for the remaining recipients, and a
  wrong key of an attachment fails at `send()`.
- i18n: `de_AT` is read as `de-AT`, and a message without a translation claims no language.

## 0.42.0

The serious findings of an audit, and examples for the whole framework.

This version closes two holes of earlier versions. `deleteMany()` and `updateMany()` could
change every row of a table when Drizzle dropped a condition, as it does for `{ isNull: false }`. And
the arguments of a tool could lead a call of `hinojs/mcp` to a route that is no tool.

Added:

- `examples/`: 46 programs with tests, listed by task in `examples/README.md` and for AI agents in
  `docs/llms.txt`. `shop` and `helpdesk` are whole applications. A test keeps every export of the
  package in an example, or in a list with the reason why not.
- `once(c)` of an authenticator: for a credential that counts once or is exchanged when it is read.
- `crossSite` of `betterAuthPlugin()`, `trustCaller` of `otel()`, `uiAssets` of `openapi()` to serve
  Swagger UI from the app, and a function for `allowedOrigins` of `mcp()`.
- `databaseErrors()` answers `400`, with a warning in the log, for a parameter that PostgreSQL cannot
  read as its type, such as a number that is too large, and takes check constraints by name.
- `runCommand()` has the type of what the command returns.
- `eval/`, in the repository only: 30 tasks that measure whether a model can write an app from the
  documentation alone.

Changed, breaking:

- `updateMany()` and `deleteMany()` throw for a condition that Drizzle would drop, also inside `AND`,
  `OR`, `NOT` and relations. Write `{ isNotNull: true }` for `{ isNull: false }` and `{ eq: value }`
  for a bare date or list, and leave out empty objects. Reads still drop them, as the guide says.
- A call of a tool, a resource or a prompt reaches its own route in its own version, or is a `404`.
  So is an answer below 400 from anything in front of the route, such as a cache or a redirect of the
  app's middleware: put it on the route with `@Use()`. App middleware that asks the app for
  something else before `next()` gets a `404` during such a call: call the service directly, or do it
  in a guard. When a timeout in front has answered the call, its route does not start any more.
- `mcp()` answers `403` to a request with an `Origin` that `allowedOrigins` does not have. An empty
  list for `allowedOrigins` or `allowedHosts` refuses all. `cors()` goes into the app's middleware.
- `betterAuthPlugin()` answers `403 cross_site` to a `POST`, `PUT`, `PATCH` or `DELETE` from another
  origin that carries a cookie, or an `Authorization` that is no bearer token. Add the origin to
  better-auth's `trustedOrigins`, or set `crossSite: false` and check it yourself.
- `@Public()` and `@Roles()` in the same place stop the boot, and so does `@Public()` on a class whose
  base class or methods have `@Roles()`. A method that replaces a `@Public()` one of its base with a
  route decorator of its own is no longer open: write `@Public()` on it again.
- `Access.of(c)` on an open WebSocket or stream asks the authenticator again, so an ended session, an
  expired token or a role that was taken away counts there. Ask once for many messages.
- `Auth.find()` gives `undefined` when nobody is signed in, whatever middleware has set. The caller is
  no longer in the variable `caller`: read it with `callerKey()`.
- A body that middleware unpacks, or reads first without a length, is held to the limit, also with
  middleware of `mcp()` and of an instance given as `createApp({ hono })`. A `bodyLimit`
  that is no number stops the boot in `mcp()` and both auth plugins too, and so does an invalid
  `apiKeys.header`.
- `otel()` drops `baggage` from outside: set `trustCaller: true` if only your own services call the app.
- `openapi({ apiVersion })` ignores `?version=`. Swagger UI is loaded in one version, with integrity.
- An attachment given as `multipart/*` is refused. A stored file of a type `multipart/*` or `message/*`
  is sent as `application/octet-stream`.
- `forLog()` finds a driver's error at any depth, also in lists, plain objects, instances, `Map` and
  `Set`. A logger then gets a plain copy: ask for `error.name`, not `instanceof`.

Fixed:

- API keys of `braceAuthPlugin()` and Apple's callback work from another site.
- A session that better-auth renews no longer undoes a sign-out in the same answer.
- `i18n()` keeps the `Vary` of the handler, and marks the answer before middleware sees it.
- `paginate()` over `date` columns repeated rows, and `findById()` with an object found any row.
- A tool with a slash in the pattern of a parameter, and a tool without a body behind `csrf()`.
- Middleware of `mcp()` may read the body.

## 0.41.0

Permissions, several kinds of credentials, and logs without secrets.

This version closes a hole: a subclass of a controller with guards of its own dropped the guards of
its base class, in every version before. Most changes below stop the boot where an app was open, or
where a decorator did nothing, without a word.

Added:

- `definePermissions()` in `hinojs/auth`: `@Permission('order', 'update')` with typed names, which
  brings its guard; `Access` for one record in a handler, `may.require('order', 'update', order)`;
  and `decide()` for the rule that answers both, the `permissions` option of `auth()`, `jwtAuth()`,
  `betterAuthPlugin()` and `braceAuthPlugin()`. CASL, accesscontrol and better-auth's roles go
  behind it: see the new guide `docs/permissions.md`.
- `firstOf()` and `jwtAuthenticator()` sign in callers with different credentials in one app, also
  with the new `authenticator` option of `betterAuthPlugin()` and `braceAuthPlugin()`.
- `crossSiteSafe(c)` of an authenticator says that its credentials are in a header that no browser
  adds by itself. Without it, brace-auth's cross-site check refuses the request.
- `jwks.allowHttp`, and `redact` of `ConsoleLogger`.

Changed, breaking:

- A subclass keeps the guards, `@Use()` middleware, `@Header()` and metadata of its base class and
  of the base methods that it replaces. An application's own metadata key on a base class now
  reaches a subclass that has metadata of its own.
- `@UseGuards()`, `@Roles()`, `@Public()`, `@Use()`, `@BodyLimit()`, `@RateLimit()` and
  `@Idempotent()` stop the boot on a method that is no route and in a class that is no controller.
- These stop the boot too: a repeated guard or middleware that would now run after another one of
  the base's; a `@Public()` subclass of a guarded base; a subclass with guards or `@Roles()` of its
  own over a method that the base made `@Public()`. Write `@Public()` again on such a method.
  `@Public()` on a base class does not open a subclass.
- `@Roles()` without a guard that could read it stops the boot, also when middleware or a handler
  reads the roles: use a decorator made with `createDecorator()` there. A test needs the app's
  `guards`.
- `jwtAuth({ jwks })`: http needs `allowHttp`, except on localhost. Redirects, encryption keys and
  keys of the wrong kind are refused. `algorithms` that are empty or not for public keys stop the
  boot, and so does `verify.iss` or `verify.aud` without a value; checking neither is a warning. A
  provider that never answered is a `503`, and no longer a `500`.
- `ConsoleLogger` writes `[redacted]` for fields with a secret's name, numbers and header pairs
  included, cuts long texts and deep or large fields, and writes bytes as their number.
- Errors that Hino logs, with any logger, lose a statement's parameters, PostgreSQL's `detail` and
  `where`, mysql2's `sql`, and what MySQL quotes in a message, except names in known forms. A logger
  may get a copy: a plain `Error` without its class.

Fixed:

- `iat` and `nbf` of a token may be 30 seconds ahead.
- A token with a `null` header, or one that names an encryption key, is a `401` and not a `500`.
- A key given in `jwks.keys` works while the provider is away.
- A failed job's log lines have no data of the driver.

## 0.40.0

Streams that resume, MCP resources and prompts, and rows for tests.

Added:

- `EventLog` keeps the last events of a feed in memory. An `@Sse()` route yields
  `log.read(lastEventId, signal, { filter })`: a client that comes back gets what it missed, then
  goes on live, and a `410` when that is no longer there. Ids without data, one on connecting and
  one every 15 seconds, keep the connection open and move the client past what `filter` left out.
  The typed client reports ids with `onEventId`. For one process; the guide `docs/streaming.md`
  has the way with a database for several.
- `hinojs/mcp`: `@Resource()` serves a GET route as a resource, also with a template such as
  `shop://orders/{id}`, and `@Prompt()` serves a route as a prompt, behind the same guards and
  validation as tools.
- `hinojs/drizzle/factory`: `factory()` makes rows with defaults, `assertRow()` and
  `assertNoRow()` look for them.
- The repository has Dependabot and an audit of the dependencies in CI.

Changed: the guide on repositories warns against ordering a page by a column that the caller may
not see, because the cursor holds its value.

## 0.39.0

Mail and translations.

Added:

- `hinojs/mail`: `inject(Mailer).send()` stores a job, and the queue sends the mail with retries
  for about an hour. A recipient refused for now is tried again alone, without a second copy for
  the others. With `{ outbox }` nothing leaves for a transaction that is rolled back.
  Attachments go by storage key, 25 MB together; `sendNow()` waits for the mail server. Errors and
  logs name no address. `smtp()` of `hinojs/mail/smtp` needs `nodemailer` 11.1 or later, always
  checks certificates and sends no password without TLS; `memoryMail()` keeps the mails for a
  test. Guide: `docs/mail.md`.
- `hinojs/i18n`: `defineMessages()` has typed keys, parameters and plural forms, and a key that a
  language lacks does not compile. `i18n()` takes the language from `Accept-Language`, translates
  validation messages with zod's locales or with keys of your own, and says `Vary` and
  `Content-Language` on answers that depend on it. Guide: `docs/i18n.md`.

## 0.38.0

Tasks from the command line.

Added:

- `hinojs/tasks`: `runTask()` runs one function with the app's services and without the server,
  and `runCommands()` runs named commands with options, positionals and `--help`. A command's
  schema takes exactly the names that the command declares, which the compiler and the command line
  both check. A failed task or a failed close ends with an exit code that is not 0. SIGINT and
  SIGTERM abort the task's `signal`, and a second one ends the process at once. `consoleCommand` is
  a console with the app's services, and `runCommand()` runs a command in a test. Guide:
  `docs/tasks.md`.
- `createApp({ serve: false })` and `app.serving`, for a process beside the one that serves: no job
  is consumed, no schedule runs, the outbox writes and does not send, and `listen()` refuses the
  app. A plugin's `start` is not called.
- The starter has `src/task.ts` and a `task` script.

## 0.37.1

Fixed, a security fix for applications whose `roles` option returns a claim of a token as it is:

- `RolesGuard` compared `@Roles('admin')` with a text by looking for it anywhere in the text. A
  token with the claim `"roles": "not-admin-at-all"` passed, where the application expected a list
  and wrote `roles: (claims) => claims.roles`. What is not an array is now a `500` with a log line
  that says what to write. An application whose claim is one text writes
  `roles: (claims) => [claims.role]`.

## 0.37.0

WebSockets.

Added:

- `hinojs/ws`: `@Socket(path, schemas)` makes a controller's method a WebSocket route, behind the
  same guards and validation as any route, with a schema for each event of each direction
  (`receive`, `send`). `sockets()` checks the origin and limits message size, rate, sockets per
  caller, unread bytes and age. Rooms, `inject(Sockets)` for sending from a service, and
  `disconnect(caller)` reach every instance with `redisTransport()`, on a channel of the
  application's own. Needs the `ws` package; Node 22.21, 24.9 or later is best. Guide:
  `docs/websockets.md`.
- `hinojs/client`: a socket route returns a typed socket that connects again by itself.
- `hinojs/testing`: `connect()` opens a socket without a server.
- `hinojs/node`: `websocket(app)` for a server of your own.
- `otel()` and `aroundWork` see each message as `socket.message`.

Changed:

- `RouteInfo.kind` can be `'socket'`, and `work.kind` can be `'socket.message'`: a `switch` that
  names every kind needs one more case.
- In an app with sockets, `listen()` and `gracefulShutdown()` close them with 1001, wait for their
  running handlers, and cut every connection that is left at `shutdownTimeout`.

Fixed:

- `diskStorage()` on Windows no longer gives up on a busy file after one try when the system has
  held that try up.

## 0.36.0

The transactional outbox, and webhooks received.

Breaking:

- The app does not start when `@Public()`, or `public: true` of a mount, takes off a guard that
  was declared in the same place or below it. Before, that guard never ran, and nothing said so.
  Remove the guard or the `@Public()`. Guards of the app or the controller that a method's
  `@Public()` takes off are as before.

Added:

- `hinojs/outbox`: `outbox()` and `inject(Outbox)` with `add`, `emit` and `broadcast` store a job
  or an event in the transaction of the data and send it after the commit. A rollback sends
  nothing, and a crash or a queue that is down loses nothing. A message is sent at least once,
  each time with the same id. `outboxTable()` is the table for the schema, `testOutbox()` keeps
  the messages in a test. For PostgreSQL, with `hinojs/drizzle`. Guide: `docs/outbox.md`.
- `hinojs/webhooks`: `webhookSignature()`, a guard for the HMAC signature and the time of a
  received webhook. The schemes `standard` (Standard Webhooks, the default), `svix`, `stripe`,
  `github` and `slack`, or a description of another. `secret` may be a function that injects. It
  runs on a `@Public()` route too. Guide: `docs/webhooks.md`.
- `rawBody(c)` and `@Use(keepRawBody)`: the bytes of a request body, next to its validated
  `body`. Where no body limit has run, they take 1 MiB at most.
- A listener gets `{ id }` as its second argument for an event that came through the outbox.
- `Work.kind` may be `event.emit`, and a queue adapter may have a `check` for job ids.

Fixed:

- The console logger no longer writes the arguments of a Redis command that failed: they hold
  the data, such as the payload of a job.
- With `guardUnknownPaths`, a guard that reads the body no longer makes the app's guards run twice.
- The types of `hinojs/storage` work with TypeScript before 5.7.

## 0.35.0

File storage.

Added:

- `hinojs/storage`: `storage()` and `inject(Storage)` with `put`, `get`, `delete`,
  `signDownload` and `signUpload`. Files are on the local disk (`diskStorage()`), in memory for
  tests (`memoryStorage()`) or in an S3-compatible store (`s3Storage()` of `hinojs/storage/s3`,
  which needs `aws4fetch`). A stream is stored without being held in memory, and a failed upload
  stores nothing. Signed URLs are for S3 only. They expire after `expiresIn` milliseconds, take
  one size and one content type for an upload, and can name a download. Guide:
  `docs/storage.md`.

Changed:

- `uploadParts()` gives a file the type `application/octet-stream` when what the client said is
  no content type.

## 0.34.0

Locks for any service, and idempotency keys.

Added:

- `hinojs/lock`: `inject(Locks).run(name, work)` lets one caller at a time do a piece of work,
  over all instances. The lock is extended while the work runs and ends by itself when the
  process dies. `signal` says when it was lost, and `fence` is a fencing token. In memory or in
  Redis. Guide: `docs/locks.md`.
- `hinojs/idempotency`: `@Idempotent()` runs a request with an `Idempotency-Key` once and gives a
  repeat the first answer, errors included, also when the client had left or had the `504` of a
  timeout. A repeat while the first runs is a `409`, the same key for another request a `422`. A
  key belongs to its caller. One whose process died is not freed for a day; the `409` and a
  warning in the log say since when. `releaseIdempotencyKey(c)` frees a key when nothing was
  done. In memory or in Redis. Guide: `docs/idempotency.md`.
- When the app closes, it waits up to five seconds for requests with a key, and keeps their
  answers before any plugin stops. New ones get a `503`.
- On a request with a key, `input.signal` does not abort when the client goes away.

## 0.33.0

A cache for services.

Added:

- `hinojs/cache`: `cache()` and `inject(Cache)` with `get`, `set`, `delete`, `deleteTags` and
  `getOrSet`, each entry with a lifetime. Callers of one key share one load, and a value that is
  deleted while it loads is not stored. Entries are in memory, where the least recently used go
  first, or in Redis (`redisStore()`). With `events({ transport })` a change drops the entry in
  the other instances. Responses of routes are not cached. Guide: `docs/cache.md`.

Fixed:

- The typed client gave a branded string or number, such as one of zod's `.brand()`, the type of
  an object of its methods, and a tuple that of an array. Both keep their type now. Code that
  relied on the array type of a tuple may need a change.

## 0.32.0

Traces and metrics through OpenTelemetry.

Added:

- `hinojs/otel`: `otel()` makes a span for each request (named by its route), job, scheduled run
  and event listener, and histograms of how long requests, jobs and scheduled runs take. One
  trace goes from a request through a queue to the consumer, and each log line has `trace_id`
  and `span_id`. It needs `@opentelemetry/api` and an OpenTelemetry SDK that the application
  starts. No path, query, header, body, client address or error message is recorded by default,
  and the baggage of a client does not go into jobs. Guide: `docs/opentelemetry.md`.
- Plugins can have `aroundRequest`, `aroundWork` and `logFields`. One that fails never fails,
  repeats or loses a request or a job. The failure is logged, but for that of `logFields`.
- `app.routePattern(c)` names the route of a request anywhere, and `app.whenRequestEnds(c, done)`
  calls back when a request, or its `@Sse()` stream, is over.
- A queue adapter may carry `headers` beside a job. The two that Hino has do.

Fixed:

- `app.close()` waited for ever after a request to an `@Sse()` route whose headers could not be
  set.

## 0.31.1

- A request that was answered before its body had arrived, by a handler that left the loop over
  `uploadParts()` or by a `413`, no longer breaks the next request on the same connection. The
  server closed the connection half a second after the answer. What is left of the body is now
  read and dropped, up to 64 MiB.

## 0.31.0

Safe uploads. **Breaking:** a body has a limit now.

Breaking:

- A request body may be 1 MiB at most on every controller route that takes one (`POST`, `PUT`,
  `PATCH`, `DELETE`, `@All`). `createApp({ bodyLimit })` and `@BodyLimit()` change it, and
  `false` turns it off. App middleware, mounted routers and plain Hono routes are not covered.
- The limit stands in front of a route's `@Use()` middleware, no longer after it.
- A body without `Content-Length` is counted while it is read and never collected, so its `413`
  comes when something reads it, and a guard may refuse the request first.
- In a form, a file input that was left empty is no file, and one file for a list of files is a
  list. Text fields are as they were.
- The OpenAPI document lists `413` for every route with a limit.

Added:

- `hinojs/upload`: `uploadParts()` streams the parts of a form, with limits, and never holds a
  file in memory. It needs `@fastify/busboy`. See the new guide, Uploads.
- `@ApiBody()`, and the accepted types of each file in the OpenAPI document.
- `listen({ requestTimeout })`, for uploads that take longer than Node's five minutes.

Fixed:

- The typed client sends a date in a form as ISO text, without quotes.
- A body of `z.file().or(z.array(z.file()))` is documented as a form.

## 0.30.0

Rate limiting, the client's address, and API keys with brace-auth. Nothing that worked changes.

- `hinojs/rate-limit`: the plugin `rateLimit({ limit, window })` limits every route, mounted
  routers and better-auth's routes included, and `@RateLimit()` gives a controller or a route
  a limit of its own, or none. Counts are in memory, or shared through `redisStore(redis)`. One
  request too many is a `429` problem document with `Retry-After` and the `RateLimit` headers,
  and the OpenAPI document lists it. See the new guide, Rate limiting.
- With a `key` function, the `401`s of guards are counted by address, and an address that has
  used them up gets `429` in front of the guards. `refusals` sets that limit and the statuses
  that count, or turns it off.
- `createApp({ trustProxy })` and `clientAddress(c)`: the address of the client, also behind
  proxies. Without `trustProxy` no forwarding header is believed.
- `@RateLimit()` in an app without the plugin stops the boot.
- `braceAuthPlugin({ apiKeys: true })` takes brace-auth's API keys beside its sessions, and
  `apiKeyOf(c)` gives the key's record. The integration is tried with brace-auth 0.6.0, and
  `problems: true` has words for `last_sign_in`, `no_account`, `oauth_failed` and
  `oauth_unavailable`.
- For plugins: `route()` runs steps for single routes, `readsAddress` keeps the address of a
  client that has gone, and `needsPlugin()` stops the boot when a decorator's plugin is
  missing. `execute` of an MCP tool takes `from`, the request it is called for.

## 0.29.0

`hinojs/brace-auth` takes brace-auth 0.5, which runs on Postgres and MySQL beside SQLite and so
answers with promises. Nothing that worked changes: 0.3 and 0.4 fit as before.

- The instance's `userOf(c)` and `mustSetUpTwoFactor(id)` may return a promise. `userKey()` and
  `UserOf` still give the user's own type.
- The plugin waits for the instance's `ready` at boot, when it has one, so an application whose
  database lacks a table or a column of brace-auth's does not start.
- `problems: true` has words for the refusals `banned`, `impersonating` and `setup_required`.

## 0.28.0

Sign-in with brace-auth, and what it needed from the core. Nothing that worked changes.

- `hinojs/brace-auth` puts [brace-auth](https://github.com/pavlovt/brace-auth) (0.3.0 or
  later) in an application. `braceAuthPlugin({ auth })` makes the instance at boot from the
  app's providers, mounts its routes under the app's prefix, and is the authenticator of
  `hinojs/auth`, so `SignedIn`, `@Roles()` and `signedInAs()` work with its sessions. With
  cookie sessions it refuses a request that another site started, for every route.
  `TwoFactorReady` is a guard for required two-factor login, `problems: true` answers
  brace-auth's refusals as problem documents, and `userKey()` and `braceAuthToken()` carry the
  types. Hino does not import brace-auth. See the new guide, Sign-in with brace-auth.
- A router in `mount` may be a function that returns it. It runs once at boot, when the
  singletons exist, and can `inject()`: a router made from a provider, such as the database,
  no longer has to be built before the app.
- A plugin can bring mounted routers: `mount` on `Plugin`, mounted after the app's own, under
  the same rules.

## 0.27.0

What moving brace-cms onto Hino still found missing. Nothing that worked changes.

- `routeOf(c)` gives middleware the route it runs for: the row of the route table, with what
  `@SetMetadata()` put on it. Middleware given to `@Use()` on a controller runs in front of
  every route of it and had no way to tell them apart.
- `createApp({ guardUnknownPaths: true })` asks the guards before a path that has no route
  is answered with `404`: the controller's and the app's under a controller's prefix, the
  app's elsewhere under the app's prefix. A caller who may not use a part of the API no
  longer learns from `401` and `404` which routes exist.
- `createApp({ mount })` mounts plain Hono routers behind guards. `requireGuards` covers
  them: a router needs `guards`, the app's `guards`, or `public: true`. `app.mounts()` lists
  them with their routes.
- `app.plainRoutes()` lists what is on the Hono instance and is not Hino's, for a test that
  says which plain routes may exist.
- `gracefulShutdown(app, server)` in `hinojs/node` is the shutdown of `listen()` for a server
  you made yourself, one that also serves what is not the app. `listen()` uses it.
- The controllers guide has a section on routes that come from data: a controller made in a
  function, one for each entry of a list.

## 0.26.0

The package is `hinojs` on npm, and the starter is `create-hinojs`: npm refuses the name
`hino` as too close to existing packages.

- Imports are `from 'hinojs'` and `from 'hinojs/<part>'`; a project starts with
  `pnpm create hinojs my-app`. Entries below this one name the package as it was called then.
- The framework is still Hino, and the texts of its errors still begin with `hino:`.

## 0.25.0

Found while moving a large application (brace-cms) onto Hino.

- `createApp({ renderProblem })` gives the errors Hino answers the application's own shape,
  for an API whose clients expect another body than `application/problem+json`. It is called
  for a thrown exception, a request that fails its schemas (the `ValidationException` has
  the issues), a guard that refuses, a body over the limit and a path with no route. The
  exception's headers are added to the response it returns; returning nothing leaves the
  problem document.
- A test for controllers made in a function, one class per entry of a list: this is how
  routes that come from data are written.

## 0.24.0

What the review and the second audit of the project named as missing (`REVIEW.md`,
`AUDIT.md`).

- `hino/testing`: `createService(UserService, { overrides })` makes one service for a unit
  test, with fakes for what it injects. It is the constructor call that a class with
  `inject()` fields cannot have: no app, no routes, no hooks.
- `hino/auth/jwt`: `jwtAuth({ jwks: { url, algorithms } })` verifies tokens with the keys
  that an identity provider publishes, by the token's `kid`. The keys are fetched with the
  first token, kept for ten minutes, and fetched again for a `kid` they lack, so a rotated
  key is found at once. `secret` and `alg` are as before.
- `hino/client`: a body with a `File` or `Blob` in it is sent as `multipart/form-data`, and
  `body` may be a `FormData` or a `URLSearchParams`. It was always sent as JSON.
- `hino/openapi`: a body schema with a file in it is documented as `multipart/form-data`,
  and a body that may be left out is not `required`.
- `createClientManifest(app, controllers, { apiVersion })`, `tools(app, { apiVersion })` and
  `mcp({ apiVersion })` choose the version of a handler that has several, as
  `createOpenApiDocument()` does. Without it they take the first, as before.
- `SECURITY.md`: how to report a vulnerability.
- `pnpm check:pack`, also in CI: the package holds every file that `exports` names, and
  nothing of the repository that is not for a user. `docs/banner.png`, which the README
  shows, is in the package now.
- `pnpm test:coverage`, also in CI, with thresholds a little under what is measured:
  98% of lines and 91% of branches of `src`.

## 0.23.1

Fixes for what a second audit of the whole project found (`AUDIT.md`). Each has a test in
`test/audit-0.23.1.test.ts`.

- `hino/mcp`: a tool call without a required path argument, or with an empty one, is
  answered with a `400`. It was sent to the path without that segment, which can be another
  route, and one that is not a tool.
- `hino/mcp`: the endpoint reads a body of 1 MB at most. New option `bodyLimit`, in bytes or
  `false`. `createApp({ bodyLimit })` never covered it.
- `hino/client`: a path parameter that is empty, or a wildcard that starts or ends with `/`
  or has `//` in it, is refused. With no `baseUrl`, `//host/path` was a request to another
  host, with the client's headers.
- `hino/drizzle`: `updateMany()` and `deleteMany()` refuse a filter with an empty object in
  it, such as `{ status: {} }`. Drizzle leaves such a condition out, so every row matched.
- `hino/drizzle`: `paginate({ limit })` and `batches({ size })` take a whole number from 1.
  Zero and negative numbers returned nothing, without an error.
- A field named `status`, `type` or `title` in an exception's object no longer replaces the
  problem's own, so `new BadRequestException({ status: 200 })` is a `400` again. A
  `Content-Type` among an exception's headers no longer makes two content types.
- `hino/better-auth`: an `APIError` with a `5xx` status is left to the application, which
  logs it and answers a `500` without the message. The cookie of a renewed session is sent
  also with a `Response` that the handler made itself, and with the answer to an error.
- `hino/node`: the timer that ends the process after a signal is cleared when the shutdown
  ends, and it leaves the app `closeTimeout` milliseconds to close (new option, default
  10000) where it left two seconds.
- `ConsoleLogger` does not throw for a field with a getter or a `toJSON` that throws, and
  writes only an object's own fields.
- The single `/health` endpoint answers `503` with `closing` once the shutdown began, as
  `/health/ready` does.
- `hino/queue`: in the memory adapter a job's id belongs to its queue, a job without an id
  never gets one that is taken, and `close()` frees the ids of delayed jobs. Jobs were
  dropped without a word.
- `hino/schedule`: `@Interval()` and `@Timeout()` refuse a time that a timer cannot keep:
  under 1 ms, not a number, or over 2147483647 ms, which Node runs after 1 ms.
- `hino/openapi`: a `400`, `401`, `403`, `413` or `415` that the route declares in
  `responses` keeps its schema.

## 0.23.0

Database additions in `hino/drizzle`, after a comparison with Prisma, Active Record and
others. New guide: [Concurrency](docs/concurrency.md). Still experimental, for PostgreSQL.

- `transaction(fn, { retry: 3 })` runs the transaction again when PostgreSQL refuses it for
  a concurrent one: a serialization failure (`40001`) or a deadlock (`40P01`). The
  `afterCommit` callbacks of a failed attempt are dropped. Only the outermost transaction
  is run again.
- Row locks: `getById(id, { lock: 'update' })` and `findById(id, { lock })`. Outside a
  transaction it is an error.
- A version column: `Repository('accounts', { version: 'version' })`. Every write through
  the repository adds one, and `update(id, patch, { version })` throws a `StaleRowError`
  when someone else changed the row first.
- `updateMany(where, patch)` and `deleteMany(where)`, with the filter of `findMany`. They
  return how many rows they wrote. An empty filter, and one with `undefined` in it, is
  refused.
- A patch of `update()` and `updateMany()` may hold SQL for a column.
- `batches({ where, orderBy, size })`: an async iterator over a table, by key.
- `paginateByOffset({ page, limit })` with `pageNumberQuery()` and `pagesOf()` in
  `hino/drizzle/zod`, for a screen with page numbers.
- `queryLogger()`: a value for Drizzle's `logger` option that writes queries to Hino's
  logger at debug level, without their parameters unless `{ params: true }`.
- `databaseErrors()`: a `StaleRowError` and a refused transaction are a `409`; a statement
  that a timeout stopped (`57014`) and a lock that was not given (`55P03`) are a `503`.
  They were a `500`.
- `inject(Database).inTransaction`.
- [Repositories](docs/repositories.md) has new parts on seeds, test data, tenants by
  row-level security, soft delete and query logging.
- `examples/repository`: a note has a version, and `PATCH /notes/:id` uses it.
- Tests that need two connections run against a PostgreSQL server when `POSTGRES_URL` is
  set; CI has a job for them.

## 0.22.0

Fixes from an audit of the whole project. Each has a test.

Stricter, so an app that booted may now be told of a mistake:

- Two routes that differ only in the name of a parameter, `/users/:id` and `/users/:userId`,
  stop the boot: the second could never answer.
- `@Cron`, `@Interval`, `@Timeout`, `@OnEvent` and `@Consume` on a request-scoped or transient
  provider stop the boot. They were ignored without a word. A singleton that is first created
  after the boot, because only a request-scoped provider injects it, logs a warning that its
  jobs, listeners, consumers and `onApplicationBootstrap()` will not run.
- An async `useFactory` with `scope: Scope.REQUEST` or `Scope.TRANSIENT` is an error: it
  injected a promise.
- A health check that takes longer than five seconds is down. `health: { timeout }` sets the limit.

Fixed:

- `@HttpCode(204)` on a handler that returns a value sends no body. It was a `500`.
- A form that cannot be read (multipart without a boundary) is a `400`, not a `500`.
- `jwtAuth()`: a token whose payload is not an object means no caller. It was a `500` that
  anyone could cause, with an error in the log each time.
- One plugin object of `events()`, `schedule()` or `queues()` can be given to more than one
  app, as a shared `plugins` array of tests does. Listeners were called twice, and the other
  two refused to boot.
- `hino/queue/bullmq`: when a consumer cannot reach Redis, the boot fails after `readyTimeout`
  (default 10 seconds) with the reason. It waited for ever, and logged nothing. Errors of the
  worker's and the queue's connections are logged.
- Queues: the adapter is closed also when a consumer fails to stop, and a payload schema
  that throws for another reason than the payload is an attempt that failed, not the end of
  the job.
- `redisTransport()`: an error of the subscriber's connection is logged, and the connection
  is closed when it cannot subscribe.
- The console logger no longer throws for a `BigInt` or for an object that contains itself,
  writes an error's own fields (`code`, `constraint`) and the errors of an `AggregateError`,
  and writes a field named `level`, `time` or `message` as `_level`, `_time`, `_message`.
- The client: a header of a call replaces a default one whose name is written in another case.
  Both were sent.
- An `HTTPException` of Hono with a 5xx status is logged, as Hino's own exceptions are.
- Health: two indicators with one class name are both in the report, the second as `Name#2`.
- `paginate()`: a cursor whose values are not of the columns' types is an
  `InvalidCursorError`. It reached the database and came back as a `500`.
- `?__proto__=a&__proto__=b` no longer makes a validated query fail.
- OpenAPI: a route with an optional parameter is two paths; a validation problem can be
  `in: cookies`; the warning for a schema without JSON Schema gives the library's reason.
  `@Tool()` gives it too.
- `create-hino` says in one line that the folder is a file or cannot be written.

New:

- `health: { timeout }`, `bullmq({ readyTimeout })`, `QueueAdapter.bind()` for the app's
  logger, a second argument `onError` of `EventTransport.subscribe()`, and `app.collects()`
  for a plugin that collects decorated methods.

Project:

- The tests have 20 seconds each: the first one of a file that starts the in-process
  database took more than five on CI. A failed CI job no longer cancels the others.
- `package.json` has `repository`, `homepage` and `bugs`, and the source maps carry their sources.
- Guides: the numbers in Performance are measured again; corrections in Repositories,
  Dependency injection, Client, Plugins, Controllers, Streaming, Lifecycle, OpenAPI and MCP.

## 0.21.2

Fixes from a security review of the whole project. Each has a test.

- `hino/mcp`: a tool call with `.` or `..` as a path argument is answered as a `400`. In a
  URL it named another route, so a caller that has the tools could send a request to a route
  that is not a tool: `/orgs/:org/members` with `..` reached `/members`.
- The client throws for `.` and `..` as a path parameter, and as a segment of a `*`
  parameter, for the same reason.
- The health endpoint no longer sends the message of a check that threw: a driver's message
  names hosts, ports and users, and the endpoint is open. The check is `down` in the answer
  and the error is logged as `Health check failed`. An object that a check returns is sent
  as `detail`, as before.
- CI: the workflow's token can only read the repository, and the actions are pinned to a
  commit.
- Guides: `jwtAuth({ cookie })` needs `csrf()`.

## 0.21.1

Fixes from a review of the whole project. Each has a test.

- Error pages: an error on a JSON route is a problem document again when a `@Render()` route
  matches the same path (`/posts/:slug` beside `/posts/feed`), or shares a middleware
  function with it. The page is for the route that would have answered the request.
- `paginate()` ordered by a timestamp no longer repeats the last row of a page on the next
  one: the cursor holds the database's own text for the value, with its microseconds. A
  cursor made before this version still works.
- `paginate()` throws for an `orderBy` column that can be `NULL`, where it left the rows
  without a value out.
- `onRequestEnd` is called also when the result does not match the response schema, or a
  view fails to render, on a route with no middleware in front of it.
- A handler that a decorator wrapped gets its input and the context on a route without
  guards and schemas too. Hino no longer reads the number of parameters a handler declares.
- A `useValue` provider that another provider replaces takes no part in the lifecycle: no
  hooks, health checks, jobs, listeners or consumers of the replaced object run.
- `close()` and `endStreams()` abort `input.signal` of an `@Sse()` handler that has not sent
  its first event yet. It waited for the server's shutdown timeout before.
- The client: a group, `client.users`, can be awaited and returned from an async function.
- `tools()` and `mcp()` list the tools of two controllers that have the same class name.

## 0.21.0

Sign-in with better-auth. New guide: [Sign-in with better-auth](docs/better-auth.md).
Example: `examples/better-auth`, now on the plugin.

- `hino/better-auth`: `betterAuthPlugin({ auth, roles, bodyLimit })` puts
  [better-auth](https://www.better-auth.com) in an application. `auth` is a function that
  returns the result of `betterAuth()`; it runs at boot and can `inject()` the database.
  `better-auth` is an optional peer dependency, `>=1.7.0 <2.0.0`.
- The plugin serves better-auth's own routes under the instance's base path, outside the
  application's prefix, guards and route table, with a body limit of 1 MB in front.
- It is the authenticator of `hino/auth`: `SignedIn`, `RolesGuard`, `@Public()` and
  `@Roles()` work with better-auth's session, which is read when a guard asks and once for
  a request. Cookies that better-auth renews are added to the response.
- `@Roles()` reads `user.role` of better-auth's `admin()` plugin by default.
- `sessionKey<AuthInstance>()`: the typed key for `{ user, session }`, with the fields of
  the instance's plugins. `betterAuthToken<AuthInstance>()`: the token of the instance, for
  a service that calls `auth.api.*`.
- An `APIError` of an `auth.api.*` call is answered as a problem with its status, message
  and `code`.

## 0.20.0

Who the caller is. New guide: [Authentication](docs/auth.md). Example: `examples/auth-jwt`,
rewritten on it.

- `hino/auth`: an authenticator says who sent a request, and two guards use the answer.
  `auth({ authenticator, roles })` registers it; the function that returns the
  authenticator runs at boot and can `inject()`. Hino still stores no users and issues no
  tokens.
- `SignedIn`: a guard that answers `401` without a caller, with the authenticator's
  `WWW-Authenticate` challenge.
- `RolesGuard`: the guard that reads `@Roles()`. A caller without the role is a `403`.
  `RolesGuard` without the `roles` option stops the boot, and so does `@Roles()` on a
  route that `RolesGuard` does not guard.
- `callerKey<T>()`: the typed key a handler reads the caller with. On a `@Public()` route,
  `inject(Auth).find(c, Caller)`.
- The authenticator is asked when a guard asks and once for a request. There is no
  middleware, so a public route, the health endpoint and a `404` read no credentials.
- `hino/auth/jwt`: `jwtAuth({ secret, alg, cookie, verify, roles })`, an authenticator over
  `verify()` of `hono/jwt`. It reads tokens from the `Authorization` header or a cookie.
- `signedInAs(caller)`: an override for `createTestApp` that puts a caller in the
  authenticator's place.

Also since 0.19.0, with no version of its own: `examples/better-auth`, sign-in with
[better-auth](https://www.better-auth.com) as a small project.

## 0.19.0

Tools for AI agents. New guide: [MCP](docs/mcp.md). Example: `examples/mcp`.

- `hino/mcp`: `@Tool({ description })` makes a route a tool, and
  `mcp({ name, version })` serves the tools over the Model Context Protocol (Streamable
  HTTP) at `/mcp`. `@modelcontextprotocol/sdk` is an optional peer dependency.
- A tool call is a request to the route with the caller's `Authorization` header, so
  middleware, guards, validation and the response schema run as over HTTP. An error comes
  back as a tool error with the problem document.
- The arguments are the route's `params`, `query` and `body` as one object; the
  `response` schema is the result schema; the hints come from the HTTP method.
- `tools(app)` returns the same list with an `execute`, for code that calls a model
  itself.
- Options: `path`, `instructions`, `forward`, `middleware`, `allowedOrigins`,
  `allowedHosts`, `toJsonSchema`.

## 0.18.0

Pages. New guide: [Views](docs/views.md). Example: `examples/site`.

- `@Render('home')`: the handler's result is the data of a view, and the response is the
  view's HTML. A page is a `200` unless `@HttpCode()` says otherwise, and a handler can
  still return a `Response`, such as a redirect.
- `hino/braceml`: `braceml({ views, components, globals, errorViews })` renders the views
  with [BraceML](https://github.com/pavlovt/braceml). `globals` may be a function of the
  request. `@braceml/html` is an optional peer dependency.
- Every view that a `@Render()` or `errorViews` names is compiled at boot: a missing view
  or a syntax error stops the boot.
- Error pages: an error on the way to a `@Render()` route, and a request that matches no
  route and accepts `text/html`, are shown with the view for the status. API routes keep
  the problem document.
- `ViewRenderer` and `VIEW_RENDERER`, for another template engine.
- `RouteInfo.kind` can be `'view'`, with `RouteInfo.view`. Pages are left out of the
  OpenAPI document and the typed client.
- `resolveError()`: what `renderError()` decides, before it is made a response.

## 0.17.0

`hino/drizzle`, a repository layer over Drizzle for PostgreSQL. New guide:
[Repositories](docs/repositories.md). Example: `examples/repository`. Experimental while
Drizzle 1.0 is a release candidate. `drizzle-orm`, `zod` and `@electric-sql/pglite` are
optional peer dependencies, needed only by an app that imports it.

- `defineDatabase(relations, connect)` returns the `Database` provider (connection, health
  check, shutdown, `transaction()`) and the `Repository` base class, with the types of the
  schema bound once.
- `class UserService extends Repository('users')` has `findMany`, `findFirst`,
  `findOrThrow`, `findById`, `getById`, `count`, `exists`, `insert`, `insertMany`,
  `update`, `upsert`, `delete` and `paginate` for its table. Reads keep Drizzle's
  inference. `{ key }` names a primary key that is not `id`, or one of several columns.
- `transaction(fn)`: while `fn` runs, `this.db` is the transaction in every repository, so
  no `tx` argument is passed on. One inside another is a savepoint. `afterCommit(fn)` runs
  after the outermost commit, never after a rollback: the place to emit an event.
- `paginate()` pages by key with an opaque cursor. `pageQuery()` and `pageOf()` from
  `hino/drizzle/zod` make the page a route contract.
- `databaseErrors()`, an error mapper: a unique or foreign-key violation is a `409`, a
  constraint can have its own error by name, a cursor that is not one is a `400`.
- `testDatabase(Database, { migrations })`: an override that puts PGlite in memory in the
  place of the connection, with the committed migrations applied.
- Fixed: a handler that returns a thenable that is not a promise, such as a Drizzle query
  that was not awaited, is now waited for. Before, its response was the JSON of the query
  builder with a `200`.

## 0.16.0

- `create-hino`, a second package in the repository: `pnpm create hino my-app` copies a
  small project with a controller, a service and a test, TypeScript and Vitest set up for
  standard decorators, and a note for coding agents. A template only: it asks nothing and
  has no generators. Its version is that of `hino`, and the project it makes asks for
  that version.
- `pnpm check:starter` makes a project from it, installs it with the packed `hino`, and
  runs its type check, tests, build and the built app.

## 0.15.0

For an app that runs as more than one instance. New guide:
[More than one instance](docs/instances.md).

- `@Cron(expression, { lock: true })`: each tick of the schedule is run by one instance,
  the one that takes the tick's lock. `schedule({ lock })` takes the lock the instances
  share: `redisLock(redis)` for an ioredis instance, `memoryLock()` for one process and
  for tests, or a `LockAdapter` of your own, which is one function. `Scheduler.jobs()`
  counts the ticks left to another instance in `elsewhere`.
- `EventBus.broadcast(event, payload)`: `emit`, and the same event in every other
  instance. `events({ transport })` takes what carries it: `redisTransport(redis)`,
  `memoryTransport()` for tests, or an `EventTransport` of your own. Without a transport
  `broadcast` is `emit`.
- A `ScheduleAdapter`'s `cron` may pass its `tick` the moment the schedule named.
- New example: `examples/instances`.

## 0.14.0

- A plugin can bring middleware (`Plugin.middleware`): Hono middleware or classes with
  `use(c, next)`. It runs after the application's own middleware, in the order of
  `plugins`, and before a route's `@Use()` middleware and its guards. A middleware that
  the application also lists runs where the application put it, and only once.

## 0.13.0

- A plugin can bring controllers (`Plugin.controllers`), which are part of the app's route
  table, and an error mapper (`Plugin.mapError`).
- `createApp({ mapError })` takes an array: each mapper is asked in turn, the plugins' after
  the application's, and the first that returns something wins.
- **Changed:** two plugins that provide the same token stop the boot, with an error that
  names both. Before, the second replaced the first without a word, so a plugin listed
  twice ran twice with one of the two unused. Providers with `multi: true` are exempt, and
  the application's own `providers` still replace a plugin's.
- `app.versioning` is public: the app's `versioning` option, for a plugin that reads the
  route table.
- `hino/queue` exports the event `JobFailed` and emits it when a job has failed for the
  last time, in an app that has `events()`.
- New guide "Writing a plugin" and the example `examples/plugin`.

## 0.12.0

- Lists of providers: `{ provide, useValue | useClass | useFactory | useExisting, multi: true }`
  adds to a token's list, and `injectAll(Token)` and `app.getAll(Token)` return it.
- `inject.lazy(Token)` returns a getter that looks the provider up when it is first
  called, for two services that need each other. A missing provider is still a boot error.

## 0.11.0

- `health: { live, ready }`: a liveness endpoint that runs no check, and a readiness
  endpoint that runs every `checkHealth()` and answers `503` from the moment the app
  starts to close. `app.closing` and `app.beginShutdown()` are new.
- `listen(app, { shutdownDelay })`: a wait between "not ready" and the moment the server
  stops taking connections, so a load balancer stops sending requests first.
- `logger.child(fields)`, and `logger.forRequest(c)`, whose lines carry the request id of
  `hono/request-id`. The lines Hino writes for a failed request carry it too.
- `createApp({ accessLog: true })`: one line per request with method, path, status and
  duration. `{ skip }` leaves requests out.
- **Changed:** the `logger` option takes any object with `debug`, `info`, `warn` and
  `error` (`LoggerLike`), and `inject(Logger)` returns a `Logger` around it. A plain object
  typed as `Logger` no longer compiles, because `Logger` has `child` and `forRequest`:
  type it as `LoggerLike`, or extend `Logger`.

## 0.10.0

- **Changed:** a route with a `body` schema answers `415 Unsupported Media Type` to a
  request whose `Content-Type` is neither JSON nor a form. Before, any body was parsed as
  JSON, so `text/plain` with JSON in it was accepted. A body without a `Content-Type` is
  still read as JSON.
- A `cookies` schema next to `params`, `query`, `headers` and `body`, and `input.cookies`
  on every route. A validation issue can have `in: 'cookies'`.
- `responses: { 201: A, 202: B, 204: null }` for a route with more than one answer, and
  `reply(status, value)`. The compiler checks each reply against the schema of its status.
  `reply()` also sets the status on any other route.
- `createApp({ bodyLimit })` and `@BodyLimit(bytes)`: a larger request body is a `413`
  problem document.
- API versions: `@Controller({ path, version })`, `@Version()` and
  `createApp({ versioning })` with the version in the path, in a header or in the `Accept`
  header. `RouteInfo.version` and `RouteInfo.bodyLimit` are new.
- OpenAPI: cookie parameters, one response for each status of `responses`, `413` and `415`
  responses, `x-api-version`, and `apiVersion` (or `/openapi.json?version=2`) for the
  document of one version.
- Typed client: a `cookies` part, `{ status, data }` for a route with `responses`, and the
  version header of each route in the manifest.

## 0.9.0

- The npm package now holds the guides (`docs/`) and one small tested app per feature
  (`examples/`), with `docs/llms.txt` and `docs/llms-full.txt` for coding agents.
- New guides: "Hino for agents" (each Nest habit, the error it gets, the code to write)
  and "Middleware" (which Hono middleware covers which need, and why `cors()` goes on the
  app). The getting-started guide has a block for a project's `AGENTS.md` or `CLAUDE.md`.
- Mistakes that a Nest habit causes are reported with what to write in their place:
  - A class whose constructor takes parameters now stops the boot. Before, it was created
    with `undefined` for each of them.
  - A class with `@Controller()` that is listed in `providers` and not in `controllers` now
    stops the boot. Before, its routes were silently missing.
  - A missing provider, `inject()` outside construction and legacy decorators
    (`experimentalDecorators`) have longer messages.
- The TypeScript blocks of the guides are compiled by `pnpm check:guides`, which `pnpm test`
  runs.

## 0.8.0

- `@Sse()`: a route whose handler returns an async iterable answers with server-sent
  events, one JSON event for each value, and `sse()` for a named event. The `response`
  schema is applied to each event.
- `input.signal`: aborts when the client goes away or the app starts to close.
- `createApp({ streamGrace })` and `app.endStreams()`: open streams are told to finish when
  the app closes, and ended after the grace period. `listen()` no longer waits the whole
  `shutdownTimeout` for an open stream or for a connection that went idle during shutdown.
- The typed client returns an async iterable for a stream, and the OpenAPI document
  describes one as `text/event-stream`.
- `RouteInfo.kind` says whether a route sends JSON or a stream.

## 0.7.0

- `createApp({ mapError })`: one function that turns an application's own errors into HTTP
  errors.
- Middleware classes: `@Use()` and `createApp({ middleware })` take a class with
  `use(c, next)`, which can `inject()` services. `RouteInfo.middleware` lists them as given.
- `createContextKey<T>(name)`: a typed request value with `set`, `get` and `find`.
- `onRequestEnd(error?)` on request-scoped providers, called last created first when the
  request is over.

## 0.6.0

- Hino now needs Hono 5 (`hono ^5.0.0`) and Node 22.12 or later, which is Hono 5's own minimum.
  An application on Hono 4 stays on Hino 0.5. Nothing in Hino's API changed.

## 0.5.0

- `hino/client`: `createClient` calls routes through the controllers' methods, with input and
  result types taken from the controller classes, and `ClientError` with the problem document.
- `hino/client/manifest`: `createClientManifest` writes the paths and methods the client needs.
- `Input<S>` carries its schemas as a type, which the client reads.

## 0.4.0

- `hino/queue`: typed queues with `createQueue`, `Queues.add` and `@Consume`, payload
  validation on both sides, retries with backoff, and an in-memory adapter.
- `hino/queue/bullmq`: adapter that stores jobs in Redis with BullMQ.

## 0.3.0

- `hino/openapi`: an OpenAPI 3.1 document generated from the route table, the `@ApiTags`,
  `@ApiOperation`, `@ApiResponse`, `@ApiSecurity` and `@ApiExclude...` decorators, and a plugin
  that serves the document and a Swagger UI page.

## 0.2.0

- `hino/schedule`: `@Cron`, `@Interval`, `@Timeout`, overlap protection, and a `Scheduler` to
  list and run jobs. Running jobs are awaited on shutdown.
- `hino/events`: `EventBus`, `@OnEvent` and typed events with `createEvent`.

## 0.1.0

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
- `hino/node`: `listen()` with graceful shutdown.
- `hino/testing`: `createTestApp` with provider overrides.
- `hino/vite`: plugin that compiles standard decorators under Vite 8 and Vitest 5.
