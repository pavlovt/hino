# Security

This page is a list of what to switch on before an application on Hino goes to production, and
of what stays your work.

Each line says in short what happens without it. The guide that it links to says the rest.

## What Hino protects against

Anyone who can reach the application can send it any request. That includes a page of another
site, in the browser of a signed-in user. Hino trusts your code and its packages, your
configuration, your database and Redis, and the proxies that you name in `trustProxy`.

These are on without a setting:

- A route with a schema gets only what the schema accepts, and what it returns is passed through the
  `response` schema. Whether fields that a schema does not declare are dropped is the schema
  library's choice: zod's `z.object` and valibot's `v.object` drop them, ArkType keeps them unless
  the type says `'+': 'delete'` ([validation](validation.md#the-response-schema)).
- A request body of a controller's route is at most 1 MiB ([body size](validation.md#body-size)).
- An error that Hino does not know is a `500` without its message
  ([errors](errors.md#everything-else)).
- The console logger writes `[redacted]` for fields such as `password` and `token`
  ([logging](lifecycle.md#logging)).

Hino has no CORS, no CSRF tokens, no security headers and no time limit for a request. Hono
has middleware for [all of them](middleware.md#which-middleware-for-which-need).

## Who gets in

| Switch on | Without it | Guide |
| --- | --- | --- |
| `createApp({ guards })`, or `@UseGuards()` | a route is open to everybody | [Where guards apply](guards.md#where-guards-apply) |
| `createApp({ requireGuards: true })` | a route that you forgot to guard is open, and nothing says so. It does not see plain routes on `app.hono`: list them with `app.plainRoutes()` | [Undeclared routes](guards.md#refuse-to-boot-with-an-undeclared-route) |
| `createApp({ guardUnknownPaths: true })` | a `404` and a `401` tell a caller who is not signed in which routes exist | [Paths that have no route](guards.md#paths-that-have-no-route) |
| `verify.iss` and `verify.aud` for tokens of an identity provider | a token that the provider signed for another application signs its holder in | [Identity providers](auth.md#tokens-of-an-identity-provider) |
| `Sockets.disconnect()` and `Subscriptions.disconnect()` where a user is signed out or loses a right. Both need the option `caller`, and `transport` with more than one instance | what is open stays open, for up to an hour (`maxAge`): the guards run once, when it is opened | [WebSockets](websockets.md#signing-out), [subscriptions](graphql.md#who-may-listen-and-for-how-long) |
| `caller` of `idempotency()` that names one client only | clients with the same id can get each other's answers | [Whose key it is](idempotency.md#whose-key-it-is) |

The health endpoint is open. Put into what `checkHealth()` returns only what anyone may read
([health](lifecycle.md#health)).

## Cookies and other sites

A browser sends a cookie by itself, also with a request that another site started.

| Switch on | Without it | Guide |
| --- | --- | --- |
| `betterAuthPlugin()` or `braceAuthPlugin()`, with `crossSite` left on | your own cookie sign-in has no such check | [better-auth](better-auth.md#requests-from-other-sites), [brace-auth](brace-auth.md#requests-from-other-sites) |
| no change of data in a `GET` route | the check above never refuses a `GET` | [better-auth](better-auth.md#requests-from-other-sites) |
| `csrf()` of `hono/csrf`, with `jwtAuth({ cookie })` or a cookie of your own | another site can act as the user | [JSON Web Tokens](auth.md#json-web-tokens) |
| `crossSiteSafe(c)` only for a header that no browser adds by itself | saying it for a cookie or for Basic takes the check away | [Several kinds of credentials](auth.md#several-kinds-of-credentials) |
| `sockets({ origins })`, when a page on another host connects, or nothing but the network keeps people out | by default only a page of the same host may connect, and that comparison does not stop DNS rebinding | [Origins](websockets.md#who-may-connect-origins) |

## Behind a proxy

| Switch on | Without it | Guide |
| --- | --- | --- |
| `createApp({ trustProxy })`, with the right number of proxies or their addresses | every client has the address of the proxy, and all share one limit. A number that is too high believes what the client wrote | [The client's address](rate-limiting.md#the-clients-address) |
| `X-Forwarded-Proto` sent by a proxy that ends TLS, and for sockets a `trustProxy` that names it | an `http:` page of your host can pass as one of `https:`, with the user's cookies | [Origins](websockets.md#who-may-connect-origins), [better-auth](better-auth.md#requests-from-other-sites) |

## How much a client can send

| Switch on | Without it | Guide |
| --- | --- | --- |
| `rateLimit()` of `hinojs/rate-limit`, and a low `@RateLimit()` on sign-in | no request to your routes is limited, so passwords and tokens can be guessed | [Rate limiting](rate-limiting.md#whom-to-count) |
| `@RateLimit()` on your own route that calls `auth.api` of better-auth | better-auth's limit counts only its own routes | [better-auth](better-auth.md#the-rate-limit) |
| `addressOf` of brace-auth's `createAuth()` | most of its limits per address are skipped | [brace-auth](brace-auth.md#limits-per-address) |
| `@BodyLimit()` on a route with `uploadParts()` | nothing else limits the text around the parts, and the parts that are skipped | [Uploads](uploads.md#limits) |

`bodyLimit` is on by default. It does not cover all that reads a body:

- the app's `middleware`, a router in `mount` and a plain route on `app.hono` have no limit,
- the endpoints of better-auth, brace-auth, MCP and GraphQL have a `bodyLimit` of their own,
- a body that a guard or the `afterGuards` step of a plugin puts in place of the request's is
  not counted.

See [body size](validation.md#body-size). A rate limit does not stop a flood from many
addresses. That is the work of the proxy or the network in front.

## Redis and other shared state

| Switch on | Without it | Guide |
| --- | --- | --- |
| Redis stores and transports, with more than one instance | each instance counts, locks and remembers for itself: a repeated payment may run twice | [More than one instance](instances.md) |
| `durableStores()` on Cloudflare Workers | isolates share no memory, so a store in memory does not hold | [Shared state](cloudflare.md#shared-state) |
| `maxmemory-policy noeviction` | a full Redis drops locks, jobs and idempotency keys | [What the pods share](deployment.md#what-the-pods-share) |
| Redis closed to others, with an ACL user for each application that shares it | whoever can publish there can emit events in every instance and add jobs. Neither is signed | [An event for every instance](instances.md#an-event-for-every-instance) |
| `rateLimit({ onStoreError: 'refuse' })`, where an uncounted request is worse than a refused one | requests pass uncounted while the store is down | [More than one instance](rate-limiting.md#more-than-one-instance) |
| Hyperdrive's query cache turned off | a revoked session or a removed role stays valid for more than a minute | [Database](cloudflare.md#database) |

## Files and S3

| Switch on | Without it | Guide |
| --- | --- | --- |
| a key that the application makes, not the name that the client sent | the client chooses what it reads or replaces | [Keys](storage.md#keys) |
| `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` on files that users stored, or another origin for them | an uploaded page runs as a page of your site | [Sending files](storage.md#sending-files-to-people) |
| `https:` for the bucket. `allowHttp` only inside your own network | the app does not start with `http:` to another host unless you allow it | [S3](storage.md#s3-and-what-speaks-like-it) |
| a short `expiresIn` and a new key for each signed upload | the URL can be used again until it ends, and it replaces the file | [Signed URLs](storage.md#signed-urls) |

A signed upload fixes the size and the content type, not what the bytes are.

A webhook's signature covers the body, and not the query, nor any header but the id and the time
that the scheme signs. A signed request can
be sent again, so give `webhookSignature()` the option `once` ([webhooks](webhooks.md#repeats)).

## GraphQL, OpenAPI and MCP

`graphql()`, `openapi()` and `mcp()` are behind the app's `guards`. With `public: true` no guard
runs in front of the endpoint; the guards of a resolver's field and of an MCP tool's route still
run. An app without `guards`, where the plugin has none of its own, serves them to everybody. No
guard covers the GraphiQL page.

| Switch on | Without it | Guide |
| --- | --- | --- |
| `introspection` and `ui` of `graphql()` in development only | they are off by default. The check of `NODE_ENV` that refuses `ui` in production is no guarantee | [A page to try queries in](graphql.md#a-page-to-try-queries-in) |
| `cost` of `graphql()` | depth and field limits are on, and a flat query for a million rows still passes | [What a query costs](graphql.md#what-a-query-costs) |
| a lower `maxRootFields`, or a count in the resolver, for a sign-in mutation | one request holds ten tries | [Many operations in one request](graphql.md#many-operations-in-one-request) |
| `public: true` on `openapi()` only when anyone may read the document | Swagger UI is not refused in production, and shows the document to whoever gets in | [Protecting the document](openapi.md#protecting-the-document) |
| `guards` of `mcp()` | whoever passes the app's guards reads the names and schemas of all tools | [Who may use the endpoint](mcp.md#who-may-use-the-endpoint) |
| `allowedHosts` of `mcp()` | the endpoint answers to any `Host` | [Options](mcp.md#options) |

## What the logs leave out

- The console logger goes by the names of fields. A secret in a message, in the query of a URL
  or in a field called `data` is written. Another logger redacts by itself.
- Where Hino logs an error of a database or of Redis, it leaves out the values of the
  statement. A database may still put a value into its message.
- The access log has no query string. `@opentelemetry/instrumentation-http` records it
  ([OpenTelemetry](opentelemetry.md)).

See [logging](lifecycle.md#logging).

## What is yours

- **Users, passwords and sessions.** Hino stores none. [better-auth](better-auth.md) and
  [brace-auth](brace-auth.md) do.
- **Whether this caller may have this record.** A guard on a route does not know which record
  is meant. Ask in the handler, after loading it ([permissions](permissions.md)).
- **What an exception says.** The message of an exception that you throw goes to the client,
  also with a `500`. Give an internal error as `cause` ([errors](errors.md#everything-else)).
- **What a file holds.** Its name and type are what the client says
  ([uploads](uploads.md#what-the-client-says-is-a-claim)).
- **Secrets.** They come from the environment ([deployment](deployment.md#secrets)).

## Known limits

- With several instances, each learns that an address has used up its refused requests only at
  its own next one. It lets one more guess through, or more when they come at once
  ([guessing tokens](rate-limiting.md#guessing-tokens-and-api-keys)).
- A route with a `body` schema also takes a form, which a page of another site can post. The
  route does not refuse it: the checks of [cookies and other sites](#cookies-and-other-sites)
  do ([content type](validation.md#the-bodys-content-type)).
- A body with a `Content-Length` is checked by that number. A server reads no more than it says.
  A request that your own code makes, with `app.fetch()` or over a service binding, can say a
  wrong one.
- With a number in `trustProxy`, `X-Forwarded-For` is read also where nothing names the other
  end of the connection, as on [AWS Lambda](runtimes.md#aws-lambda). There the proxies have to be the only
  way to the app.
- The guards of a GraphQL subscription do not run again for each event.

A security problem in Hino itself is reported in private: see
[SECURITY.md](https://github.com/pavlovt/hino/blob/main/SECURITY.md).
