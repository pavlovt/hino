# GraphQL

`graphql()` of `hinojs/graphql` adds a GraphQL endpoint behind the app's guards. Its resolvers are
services, its errors go the way of a route's errors, and a query has limits.

It calls the package `graphql` itself, version 16.15 or a later 16, which you install beside Hino:

```sh
pnpm add graphql@16
```

Another version stops the boot, 17 too. Without the package, Node says
`Cannot find package 'graphql'` when `hinojs/graphql` is imported.

The [graphql example](../examples/graphql/app.ts) is most of this page as one app with a test. For
[`@hono/graphql-server`](#the-other-way-honographql-server) in its place, see the end.

## The endpoint

The schema is GraphQL's own: from `buildSchema`, as here, or a `GraphQLSchema` that any library made.
Hino does not change it.

```ts
import { buildSchema } from 'graphql'
import { graphql } from 'hinojs/graphql'

const typeDefs = `
  type Book {
    id: ID!
    title: String!
  }

  type Query {
    me: String!
    books: [Book!]!
    book(id: ID!): Book
  }

  type Mutation {
    removeBook(id: ID!): Boolean
  }
`

const app = await createApp({
  controllers,
  guards: [AuthGuard],
  plugins: [graphql({ schema: buildSchema(typeDefs), resolvers: [Resolvers] })],
  requireGuards: true,
})
```

The endpoint is `POST /graphql`, under the app's `prefix`. It is a router in
[`mount`](controllers.md#a-router-behind-guards): the app's guards run first, then those of the option
`guards`, and `public: true` runs none. `app.mounts()` lists it with its guards; `app.routes()` does not,
since it is no controller route.

| Option | Default | |
|---|---|---|
| `schema` | | a `GraphQLSchema` |
| `resolvers` | none | the classes that answer the fields of `Query` and `Mutation` |
| `path` | `graphql` | where the endpoint is. An app can have several, each with a path of its own |
| `guards`, `public` | the app's guards | who may use it |
| `bodyLimit` | 102400 | the largest body in bytes. The app's `bodyLimit` does not cover a mounted router |
| `maxDepth` | 8 | how deep the fields of a query may be nested |
| `maxRootFields` | 10 | how many fields of `Query` or `Mutation` one operation may ask for: see [below](#many-operations-in-one-request) |
| `maxTokens` | 2000 | how many tokens the text of a query may have |
| `introspection` | `false` | whether a caller may read the schema |
| `validationRules` | none | rules of your own, which refuse a query before it runs |
| `cost` | none | what an operation may cost: see [below](#what-a-query-costs) |
| `ui`, `uiAssets`, `uiInProduction` | no page | a [page to try queries in](#a-page-to-try-queries-in) |
| `cache` | 200 | how many parsed and validated queries are kept by their text. One longer than 8 KiB is not kept |

`false` turns a limit or the cache off.

## Resolvers are a service

A class in `resolvers` answers the fields of `Query` and `Mutation` that have the name of one of its
methods. A method gets the arguments of the field, the Hono context, and GraphQL's `info`:

```ts
import type { Context } from 'hono'

@Injectable()
class Resolvers {
  private library = inject(Library)

  me = (_: unknown, c: Context) => CurrentUser.get(c).name
  books = () => this.library.all()
  book = ({ id }: { id: string }) => this.library.find(id)

  removeBook = ({ id }: { id: string }, c: Context) => {
    if (!CurrentUser.get(c).roles.includes('admin')) {
      throw new ForbiddenException('Only an admin removes books')
    }
    this.library.remove(id)
    return true
  }
}
```

- **Who the caller is:** a guard sets it with a key from `createContextKey`, as for a controller, and the
  resolver reads it from the context. See [Guards](guards.md).
- **Who may do what:** guards decide for the endpoint as a whole. `@Roles()` and `@Public()` belong to
  controller routes and do not reach a field, so a field that not everybody may ask for checks in its
  resolver, as `removeBook` does.
- **Arguments** are checked by GraphQL against the schema. Hino's schemas are not involved.
- **Fields of other types**, such as `Book.author`, are read from the object that the resolver returned.
  Where one is a function, GraphQL calls it as `(args, c, info)`, and only for a query that asks for it.
  A function that reads one row for each object of a list reads them one by one: a
  [loader](batching.md) makes that one call.
- **The class is a singleton.** It reaches a request-scoped service with `app.resolve(Token, c)`, where
  `app` is `inject(App)`.

What would go wrong in a request stops the boot, with the name of the field: a field of `Query`, `Mutation`
or `Subscription` that nothing answers, a field that two classes answer, a method whose name is a field of
both `Query` and `Mutation`, a method for a field that has a resolver in the schema already, and a schema
that is not valid.

## What is answered

| The request | Status | `extensions.code` |
|---|---|---|
| A guard refuses it | `401`, `403`: a problem document, since GraphQL was not reached | |
| It is not a `POST` | `405` | `BAD_REQUEST` |
| The body is over `bodyLimit` | `413` | `TOO_LARGE` |
| It is not `application/json` in UTF-8 | `415` | `BAD_REQUEST` |
| `Accept` takes no type that the endpoint has | `406` | `BAD_REQUEST` |
| The body is not a JSON object | `400` | `BAD_REQUEST` |
| The query has a syntax error | `400` | `BAD_REQUEST` |
| The query has more than `maxTokens` tokens | `400` | `TOO_LARGE` |
| There is no `query`, or a part of the request has the wrong type | `422` | `BAD_REQUEST` |
| The query does not fit the schema | `422` | `BAD_REQUEST` |
| The query is over another limit | `422` | `TOO_DEEP`, `TOO_MANY_FIELDS`, `INTROSPECTION`, `COST`, `ARGUMENT_TOO_LARGE` |
| The operation is not in the query, or a variable has the wrong type | `422` | `BAD_REQUEST` |
| It is a subscription | `400` | `BAD_REQUEST` |
| **The query ran** | **`200`**, with `errors` beside `data` when fields failed, also when `data` is `null` | see [Errors](#errors) |

Everything but a guard's refusal has the shape that a GraphQL client reads, `{ "errors": [...] }`. The type
of the answer is `application/graphql-response+json` when the request's `Accept` names it, else
`application/json`. The statuses are the same for both.

These are the rules of the draft of [GraphQL over HTTP](https://http-spec.graphql.org/draft/), as it was on
2026-12-27, but for one: when some fields failed, the draft recommends the status `294`. That number is not
registered, and a proxy, a monitor or a client need not know it, so the endpoint answers `200`. The errors are
in the body.

Not taken, and why:

- **A query in the URL.** Every log and proxy keeps the URL, and a link on another site could ask for it.
- **A form.** A page of another site can post one with the user's cookies, and a mutation would run. It cannot
  send `application/json` without asking first.
- **A list of operations.** One request could carry a thousand queries past every limit.

## Errors

A resolver throws what a handler throws. GraphQL puts an error in the place of the field, and answers the
other fields:

```json
{
  "data": { "book": null },
  "errors": [
    { "message": "No book 9", "path": ["book"], "extensions": { "code": "NOT_FOUND", "status": 404 } }
  ]
}
```

| Thrown | What the client gets |
|---|---|
| One of Hino's exceptions below `500` | its message and its own extensions, with `code` and `status` |
| An error that [`mapError`](errors.md) of the app or a plugin turns into one | the same |
| A `GraphQLError` that a resolver throws | the error as it is: it is a message for the client |
| Anything else | `Internal error` with the code `INTERNAL`. The error is in the log |

The codes are `BAD_REQUEST`, `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409),
`UNPROCESSABLE` (422), `TOO_MANY_REQUESTS` (429) and `INTERNAL`, and those of the limits. The type
`GraphqlCode` has them. `code` and `status` replace extensions of these names that an exception has.

The line in the log is that of an error in a route, with the request's id, and with `field` (`Query.book`)
and `operation`. When many rows of a list fail, ten lines are written, and one more says how many there were
besides. A query over a limit is a `warn`. One with a mistake in it is not logged.

"Anything else" includes what GraphQL itself says of a value that a resolver returned, such as
`Int cannot represent non-integer value`: the value is in that message. To tell the two kinds of `GraphQLError`
apart, a schema with resolvers of its own runs as a copy, so `info.schema` is not the object that you gave,
and neither are its object, interface and union types: compare them by `name`, not with `===`.

**A scalar of your own** that throws for a value of the client is a `422`. The client is told which value and
which type; the message of the scalar's error is only in the log, as a `warn`, unless it is a `GraphQLError` or
one of Hino's exceptions below `500`.

**Make a field that can fail nullable.** When a field marked `!` fails, GraphQL has nothing to put in its
place and gives up its parent, up to `data` itself. The status stays `200`, but the client loses the fields
that did not fail. That is why the schema above has `book(id: ID!): Book` and not `Book!`.

## Limits on a query

One request can ask for books, their authors, the authors' books, and so on, as deep as it likes.
`maxDepth` refuses that before it runs. Fragments are followed, and fields that start with `__` are not
counted.

### Many operations in one request

A field can be asked for many times under different names, and each runs:

```graphql
mutation {
  a: login(email: "ada@example.com", password: "one") { token }
  b: login(email: "ada@example.com", password: "two") { token }
}
```

For a [rate limit](rate-limiting.md) this is one request with two tries. So one operation may ask for 10 fields
of `Query` or `Mutation`, counted with their aliases and through fragments. `maxRootFields` changes that, and
`false` turns it off. A limit of 5 requests a minute is then 50 tries, not 5: for a sign-in, set
`maxRootFields` lower, count the tries in the resolver, or leave the sign-in in a controller with
`@RateLimit()`.

### What the limits do not cover

**Depth is not cost.** A flat query for a list of a million rows passes, unless you set a limit on the
[cost](#what-a-query-costs), which is off by default. A [rate limit](rate-limiting.md) covers the endpoint as it covers a
route, but it counts requests, and each may hold many operations' worth of work.

### What a query costs

`cost` adds up a query before it runs, and refuses one that is too expensive:

```ts
graphql({
  schema,
  resolvers: [Resolvers],
  cost: {
    max: 1000,
    fields: {
      'Query.books': { size: 'first', most: 100 }, // the argument `first` says how many, 100 at most
      'Author.books': { size: 20 }, // about 20 for each author
      'Query.report': { weight: 50 }, // expensive by itself
    },
  },
})
```

A field costs its `weight`, 1 unless you say otherwise, and what is asked under it. For a list, what is asked
under it counts as often as the list has items:

```graphql
{
  books(first: 50) {     # 1 + 50 × 22 = 1101
    author {             # 1 + 21 = 22
      books { title }    # 1 + 20 × 1 = 21
    }
  }
}
```

The answer is a `422` with `{ "code": "COST", "cost": 1101, "max": 1000 }` in `extensions`, and the log has a
`warn`. A test with a low `max` shows what the queries of your own front end cost.

- **`size`** is a number, or the name of an `Int` argument. The value comes from the query, its variables, or the
  default in the schema. When there is none, or it is negative, the query is refused, since nothing says how
  long the list is. Of several, as in `size: ['first', 'last']`, the largest counts.
- **`most`** is the largest value of that argument. More is refused with `ARGUMENT_TOO_LARGE`. The resolver need
  not check it again, but it must use the argument: Hino does not count what a resolver returns.
- **`list`** is for a field that returns a page and not the list itself. With
  `type BookPage { items: [Book!]!, next: String }`, write `{ size: 'first', most: 100, list: 'items' }`; for the
  connections of Relay, `list: ['edges', 'nodes']`.
- **Every list of objects needs a size**, and so does a list of strings, numbers or enums whose field has an `Int`
  argument, or the boot stops and names those without one. `listSize: 10` beside `max` gives the rest of them a
  size. Any other list of plain values costs its weight, however long it is: give it a `size` if it can be long.
- **What counts how:** an alias is a field of its own. An item of a list costs 1 at least. Of an interface or a
  union the most expensive type counts, so `fields` names the fields of object types only. What `@skip` and
  `@include` leave out is free, and so are fields that start with `__`. A field that is asked for twice, for
  example by two fragments, counts twice, though GraphQL answers it once, so the cost may be too high. It is
  too low where a list is longer than the size that you gave, or has none.

Where the size is in an input object, such as `page: { first: 10 }`, give the largest size as a number. The
[rate limit](rate-limiting.md) counts requests and does not know their cost.

### Reading the schema

**The schema is closed.** Nobody reads it from the endpoint, and an error does not suggest the name of a field
that was nearly right. Open it where you develop:

```ts
graphql({ schema, resolvers: [Resolvers], introspection: config.env !== 'production' })
```

No environment variable is read for it: a default that opens the schema where a variable is missing would fail
the wrong way. A tool that makes types from the schema, such as GraphQL Code Generator or `gql.tada`, reads it
from a file or from a server in development.

### Rules of your own

They go in `validationRules`, as GraphQL's `validate` takes them. `extensions.code` of the
error is sent:

```ts
import { GraphQLError, type ValidationRule } from 'graphql'

const noAliases: ValidationRule = (context) => ({
  Field(node) {
    if (!node.alias) return
    context.reportError(new GraphQLError('No aliases', { nodes: node, extensions: { code: 'NO_ALIASES' } }))
  },
})

graphql({ schema, resolvers: [Resolvers], validationRules: [noAliases] })
```

A rule sees the query and not the variables, and it is not asked again for a text that passed and is in the
`cache`. So it must not depend on the request.

## A page to try queries in

`ui` is the path of a [GraphiQL](https://github.com/graphql/graphiql) page, with the documentation of the schema
and completion. It reads the schema from the endpoint, so it needs `introspection`:

```ts
const development = config.env !== 'production'

graphql({ schema, resolvers: [Resolvers], introspection: development, ui: development && 'graphiql' })
```

The page is `GET /graphiql`, outside the app's `prefix`. It is a plain Hono route: no guard runs for it, since a
browser that opens a page cannot send a token, and `app.plainRoutes()` lists it. It holds no data. What it asks
goes to the endpoint, through its guards.

The page must be outside of what guards cover, or the boot stops: a path under a mounted router with guards, and with
[`guardUnknownPaths`](guards.md) every path under the app's `prefix` or a guarded controller. An app with
`guards`, `guardUnknownPaths` and no `prefix` has no place for the page.

How the caller is known at the endpoint:

- **With a cookie** nothing is to do, when the page and the endpoint have the same origin. Sign in, then open
  the page.
- **With a token**, type it as JSON under "Headers", below the query: `{ "authorization": "Bearer ..." }`. The
  schema is read again with it by the button "Re-fetch GraphQL schema". The token is not kept when the page is closed,
  unless you turn that on in the settings of GraphiQL.

**Setting `ui` in development only, as above, is what keeps the page and the schema out of production.** There is a
second check, which is no guarantee: where `NODE_ENV` is exactly `production`, the boot stops when `ui` is set.
Workers, Deno, Bun or a container need not have that variable, and then nothing stops. `uiInProduction: true` turns the
check off, for an API whose schema is public.

The page loads GraphiQL and React from jsDelivr: fixed versions, with an `integrity` that lets the browser
run them only unchanged. To serve them yourself, for a network without internet or a strict
`Content-Security-Policy`, put these four files into one folder and say where it is:

```text
https://cdn.jsdelivr.net/npm/graphiql@4.1.2/graphiql.min.js
https://cdn.jsdelivr.net/npm/graphiql@4.1.2/graphiql.min.css
https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.production.min.js
https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.production.min.js
```

```ts
import { serveStatic } from '@hono/node-server/serve-static'

graphql({ schema, resolvers: [Resolvers], introspection: true, ui: 'graphiql', uiAssets: '/graphiql-files' })

// After createApp, with the files in public/graphiql-files:
app.hono.use('/graphiql-files/*', serveStatic({ root: './public' }))
```

The page has an inline script and inline styles, which such a policy has to allow, and the fonts and images of
GraphiQL are `data:` URLs in its style sheet: `font-src data:` and `img-src data:`.

## Testing

Through `createTestApp`, like any route:

```ts
const app = await createTestApp(options)
const response = await app.request('/graphql', {
  method: 'POST',
  headers: { authorization: 'Bearer token-of-ada', 'content-type': 'application/json' },
  body: JSON.stringify({ query: '{ books { title } }' }),
})
expect(await response.json()).toEqual({ data: { books: [{ title: 'Emma' }] } })
```

**Vitest needs one line.** `graphql` 16 has a CommonJS build and an ES build. Vite gives your files the ES one
and Node gives `hinojs` the other, and the boot stops because the schema was made by another copy of `graphql`.
Let Vite load Hino as well:

```ts no-check
// vitest.config.ts
export default defineConfig({
  test: { server: { deps: { inline: ['hinojs'] } } },
})
```

Started with `node` or `tsx`, both get the same build and nothing is needed. If the boot stops there with the
same message, two versions are installed, and `pnpm why graphql` shows them.

## What stays different from a controller

- **One route for everything.** The access log and a rate limit see `POST /graphql`, whatever the operation
  was. With [`hinojs/otel`](opentelemetry.md) the span of the request has `graphql.operation.type` and
  `graphql.operation.name`.
- **No subscriptions.** Use [`@Sse()`](streaming.md) or [`@Socket()`](websockets.md).
- **No contract in Hino.** The schema is GraphQL's, so the OpenAPI document, the MCP tools and the typed client
  do not have these operations. A client uses the schema itself.
- **`@Idempotent()`, `@RateLimit()`, `@Use()` and `@Roles()`** are for controller routes.

When an application has a handful of operations for its own front end, controllers with the
[typed client](client.md) give the same types with all of Hino around them. GraphQL earns its place where
clients you do not write choose their own fields.

## The other way: @hono/graphql-server

Hono has a middleware for GraphQL,
[`@hono/graphql-server`](https://github.com/honojs/middleware/tree/main/packages/graphql-server). A router with
it goes in `mount`, and gets the same guards and services:

```ts
import { graphqlServer } from '@hono/graphql-server'
import { buildSchema } from 'graphql'
import { bodyLimit } from 'hono/body-limit'

function graphqlRouter() {
  const resolvers = inject(Resolvers)
  const server = graphqlServer({ schema: buildSchema(typeDefs), rootResolver: () => resolvers })
  return new Hono().post('/', bodyLimit({ maxSize: 100 * 1024 }), server)
}

const app = await createApp({
  guards: [AuthGuard],
  mount: [{ path: 'graphql', router: graphqlRouter }],
})
```

It was tried with 0.7.4 and `graphql` 16.15 on 2026-12-26. What it leaves to the application:

| | `@hono/graphql-server` | `hinojs/graphql` |
|---|---|---|
| An error thrown in a resolver | its message goes to the client, and nothing is logged | hidden and logged |
| A field that is not nullable and fails | the whole answer is a `500` | `200` with `errors` |
| A query that is refused | also written to `console.error`, which cannot be switched off | in the access log |
| A query sent as an HTML form | accepted, so another site can post one with the user's cookies | refused |
| Depth of a query | no limit; `depthLimit()` of `hinojs/graphql` fits its `validationRules` | `maxDepth` |
| Reading the schema | open; `NoSchemaIntrospectionCustomRule` of `graphql` closes it | closed |

## Example

The [graphql example](../examples/graphql/app.ts) has the endpoint behind a guard and the resolvers as a
service, with a test for a hidden error, a refused form and a query that is too deep or costs too much. Started with
`NODE_ENV=development`, it has the GraphiQL page.

All the examples are described in [Examples](examples.md).
