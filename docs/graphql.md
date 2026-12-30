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
| `resolvers` | none | the classes that answer the fields |
| `path` | `graphql` | where the endpoint is. An app can have several, each with a path of its own |
| `guards`, `public` | the app's guards | who may use it |
| `fieldGuards` | none | guards for each field of `Query`, `Mutation` and `Subscription`: see [Guards on a field](#guards-on-a-field) |
| `bodyLimit` | 102400 | the largest body in bytes. The app's `bodyLimit` does not cover a mounted router |
| `maxDepth` | 8 | how deep the fields of a query may be nested |
| `maxRootFields` | 10 | how many fields of `Query` or `Mutation` one operation may ask for: see [below](#many-operations-in-one-request) |
| `maxFields` | 2000 | how many fields one operation may ask for on all its levels: see [below](#fragments-that-multiply) |
| `maxTokens` | 2000 | how many tokens the text of a query may have |
| `introspection` | `false` | whether a caller may read the schema |
| `validationRules` | none | rules of your own, which refuse a query before it runs |
| `cost` | none | what an operation may cost: see [below](#what-a-query-costs) |
| `scalars` | none | the functions of scalars of your own: see [below](#a-scalar-of-your-own) |
| `subscriptions` | `false` | whether subscriptions run, and their limits: see [Subscriptions](#subscriptions) |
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
- **Who may do what:** in a class like this one, guards decide for the endpoint as a whole, and a field that
  not everybody may ask for checks in its method, as `removeBook` does. A decorator such as `@Roles()` in it
  stops the boot. For guards on one field, use a [`@Resolver()` class](#resolver-classes).
- **Arguments** are checked by GraphQL against the schema. For more than that, see [Checking an
  argument](#checking-an-argument).
- **Fields of other types**, such as `Book.author`, are read from the object that the resolver returned, unless
  a [`@ResolveField()`](#resolver-classes) method answers them.
  Where one is a function, GraphQL calls it as `(args, c, info)`, and only for a query that asks for it.
  A function that reads one row for each object of a list reads them one by one: a
  [loader](batching.md) makes that one call.
- **The class is a singleton.** It reaches a request-scoped service with `app.resolve(Token, c)`, where
  `app` is `inject(App)`.

What would go wrong in a request stops the boot, with the name of the field: a field of `Query`, `Mutation`
or `Subscription` that nothing answers, a field that two classes answer, a method whose name is a field of
both `Query` and `Mutation`, a method for a field that has a resolver in the schema already, and a schema
that is not valid.

## Resolver classes

A class with `@Resolver()` says with a decorator which method answers which field. It can also answer the
fields of other types, and have guards of its own. The schema stays GraphQL's: the class only answers it.

```ts
import type { Context } from 'hono'
import { Mutation, Query, ResolveField, Resolver } from 'hinojs/graphql'

@Resolver('Book')
class BookResolvers {
  private library = inject(Library)

  @Query()
  books(args: { first: number }) {
    return this.library.page(args.first)
  }

  @Query('me') // the field, where the method has another name
  whoAmI(_args: unknown, c: Context) {
    return CurrentUser.get(c).name
  }

  @Mutation()
  removeBook(args: { id: string }) {
    return this.library.remove(args.id)
  }

  @ResolveField() // Book.author
  author(book: Book, _args: unknown, c: Context) {
    return this.library.authorOf(book, c)
  }
}
```

| | The method answers | It gets |
|---|---|---|
| `@Query()`, `@Mutation()` | a field of that type, in any `@Resolver()` class | `(args, c, info)` |
| `@ResolveField()` | a field of the type in `@Resolver('Book')` | `(parent, args, c, info)` |
| `@Subscription()` | a field of `Subscription`, with an async iterable: see [Subscriptions](#subscriptions) | `(args, c, info)` |

- **Only decorated methods answer.** A helper that happens to have the name of a field does not.
- `@Resolver()` makes the class injectable, and it is a singleton. Both kinds of class may be in `resolvers`.
- **`@ResolveField()` runs for each object** of a list. When it reads a row, let it ask a [loader](batching.md). In a
  mutation, loaders forget their rows before each field of `Mutation`, so that the second reads what the first wrote.
- **The object comes first in `@ResolveField()`**, also when the method does not need it. One written as `(args, c)`
  compiles, and gets the object as `args` and the arguments as `c`.
- **For an interface or a union**, write the method in a base class, and a `@Resolver('Type')` class for each
  type: GraphQL asks the type of the object. The method that returns the value says which type that is, in
  `__typename`: `{ __typename: 'Dog', name: 'Rex' }`, also for each object of a list. Without it, and without `resolveType` or
  `isTypeOf` in the schema, the client gets `Internal error`, and the log has `must resolve to an Object type at runtime`.
- **Not like Nest:** the type is a text and not a function, the classes do not make the schema, and there is no
  `@Args()`, `@Context()` or `@Parent()`, since standard decorators have none for parameters.

A type or a field that the schema does not have stops the boot, and so does `@ResolveField()` in a class
without a type.

## Guards on a field

`@UseGuards()`, `@Roles()`, `@Permission()`, `@Public()` and metadata of your own go on a `@Resolver()` class or
on one of its methods, as on a controller. `fieldGuards` are for every field of `Query` and `Mutation`:

```ts
import { graphql, Mutation, Query, ResolveField, Resolver } from 'hinojs/graphql'

@Resolver('Book')
class BookResolvers {
  private library = inject(Library)

  @Query()
  books(args: { first: number }) {
    return this.library.page(args.first)
  }

  @Mutation()
  @Roles('librarian')
  removeBook(args: { id: string }) {
    return this.library.remove(args.id)
  }

  @ResolveField()
  @UseGuards(RolesGuard) // `fieldGuards` are not for this one
  @Roles('librarian')
  borrower(book: Book) {
    return book.borrower
  }
}

@Resolver()
@Public()
class OpenResolvers {
  private sessions = inject(SessionService)

  @Mutation()
  login(args: { name: string; password: string }) {
    return this.sessions.open(args)
  }
}

const app = await createApp({
  requireGuards: true,
  plugins: [
    graphql({
      schema,
      resolvers: [BookResolvers, OpenResolvers],
      public: true, // no guard in front of the endpoint, since `login` is behind it
      fieldGuards: [SignedIn, RolesGuard],
    }),
  ],
})
```

When every caller has to be signed in, leave `public` and `fieldGuards` out: the guards of the app or of the
option `guards` answer `401` before a query is read, and `@UseGuards(RolesGuard)` with `@Roles()` on a field
comes on top.

| Field | Its guards, in order | `@Public()` on the method takes off |
|---|---|---|
| of `Query`, `Mutation`, `Subscription` | `fieldGuards`, the class's, the method's | `fieldGuards` and the class's |
| of another type | the class's, the method's | the class's |

**A refusal is the error of that field.** The field is `null`, the others are answered, and the status is `200`:

```json
{
  "data": { "version": "1.4.0", "books": null },
  "errors": [
    { "message": "Sign in first", "path": ["books"], "extensions": { "code": "UNAUTHENTICATED", "status": 401 } }
  ]
}
```

- **A field that may be refused is nullable.** With a `!`, its refusal takes the object around it along, up to
  the whole of `data`.
- **A refused field of a mutation does not stop the next one.** GraphQL goes on with it.
- **A guard runs once for a request and a field**, however many rows or aliases ask for it. So it gets neither
  the arguments nor the object. What depends on one record is decided in the method, as in a handler: see
  [Permissions](permissions.md).
- **In a mutation it runs again for each field of `Mutation`**, since the field before may have changed what it reads. In
  `mutation { a: removeBook(id: 1) resign b: removeBook(id: 2) }` the guard of `removeBook` runs twice, and one that reads
  the rights from the database refuses `b`. The rule of [`@Permission()`](permissions.md) is asked again too. Below one field
  of `Mutation` each still runs once.
- **One refusal is an error for each row.** When a guard refuses a field of a list with three rows, the guard runs once,
  and `errors` has three entries that differ in `path`: `["rows", 0, "secret"]` to `["rows", 2, "secret"]`. This is how
  GraphQL reports failed fields. A page that shows errors shows the first one, or one for each `code`. The client of
  Hino throws one `GraphqlError` with the `code` of the first, and with [`partial`](#when-it-fails) it returns the rows
  and all the errors.
- **What a guard sees** is the `ExecutionContext` of a route, so one that reads `context.c` and
  `getMetadata()` works for both. `context.field` is `{ type: 'Mutation', name: 'removeBook' }`, and `undefined`
  on a route.
- **The caller stays the same for the whole operation.** The caller is looked up once for a request, from the cookie or
  token that it came with. In `mutation { signOut checkout }`, where `signOut` has a guard, `checkout` still runs as the user who has
  just signed out. In `mutation { signIn checkout }`, `checkout` is refused: the new cookie is on its way to the client and not
  in this request. So sign-in and sign-out go alone in an operation, and the client sends the next one after the answer.
- **`@Roles()` needs a guard of the field** that reads them. Those of the endpoint do not see the roles of a field.
- **`fieldGuards` do not cover reading the schema.** With `introspection: true` and `public: true` anybody
  reads it.
- **The limits come first.** A query over one is a `422`, and no guard of a field has run.

With `requireGuards` and `public: true`, each field of `Query`, `Mutation` and `Subscription` needs a guard or
`@Public()`, or the app does not start. That holds as soon as one class has `@Resolver()`; without one, nothing
could say `@Public()`, and `public: true` counts for all of them. `graphqlFields(app)` lists the fields with
their guards, for a test:

```ts
import { graphqlFields } from 'hinojs/graphql'

const open = graphqlFields(app).filter((field) => field.public)
expect(open.map(({ type, name }) => `${type}.${name}`)).toEqual(['Mutation.login'])
```

These stop the boot, since they would do nothing or less than they say:

- `@Public()` on a field of an endpoint that is not `public: true`, whose guards have run already;
- `@Use()`, `@RateLimit()`, `@Idempotent()`, `@BodyLimit()` and `webhookSignature()`, which are about a whole
  request. Give the middleware to the app, limit the endpoint, and bound a query with [`cost`](#what-a-query-costs);
- `fieldGuards` with a field of `Query` or `Mutation` that has a resolver in the schema: move it to a class;
- a guard on a method that answers no field.

## Several mutations in one operation

The fields of `Mutation` run one after the other, in one request. Four things follow:

- [Loaders](batching.md#in-graphql) forget their rows before each field, so the second reads what the first wrote.
- The guards of a field are asked again before each: see [Guards on a field](#guards-on-a-field).
- The caller stays the same: see there too.
- A request keeps the cookies that it came with. A cookie that the first field sets with `setCookie()` is not there when
  the second reads it. Keep what has changed in a value of the request, and read that first:

```ts
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'

const NewCart = createContextKey<string>('newCart')

const cartOf = (c: Context) => NewCart.find(c) ?? getCookie(c, 'cart')

function startCart(c: Context, id: string) {
  setCookie(c, 'cart', id, { httpOnly: true, sameSite: 'Lax', path: '/' })
  NewCart.set(c, id)
}
```

## What is answered

| The request | Status | `extensions.code` |
|---|---|---|
| A guard of the endpoint refuses it | `401`, `403`: a problem document, since GraphQL was not reached | |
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
| It is a subscription, and `subscriptions` is off | `400` | `BAD_REQUEST` |
| It is a subscription, and `Accept` does not name `text/event-stream` | `406` | `BAD_REQUEST` |
| The caller has too many open subscriptions | `429` | `TOO_MANY_REQUESTS` |
| The endpoint has too many, or the app closes | `503` | `UNAVAILABLE` |
| **The query ran** | **`200`**, with `errors` beside `data` when fields failed, also when `data` is `null` | see [Errors](#errors) |

Everything but the refusal of the endpoint's guards has the shape that a GraphQL client reads, `{ "errors": [...] }`. The type
of the answer is `application/graphql-response+json` when the request's `Accept` names it, else
`application/json`. The statuses are the same for both. With `subscriptions`, a client that takes only
`text/event-stream` gets [events](#what-the-client-sends-and-gets).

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
| Nothing, but a variable is `null` where the argument needs a value | GraphQL's message, with `BAD_REQUEST` |
| Anything else | `Internal error` with the code `INTERNAL`. The error is in the log |

The codes are `BAD_REQUEST`, `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409),
`UNPROCESSABLE` (422), `TOO_MANY_REQUESTS` (429), `UNAVAILABLE` (503, of a subscription) and `INTERNAL`, and
those of the limits. The type `GraphqlCode` has them. `code` and `status` replace extensions of these names that an exception has.

The line in the log is that of an error in a route, with the request's id, and with `field` (`Query.book`)
and `operation`. When many rows of a list fail, ten lines are written, and one more says how many there were
besides. A query over a limit is a `warn`. One with a mistake in it is not logged.

"Anything else" includes what GraphQL itself says of a value that a resolver returned, such as
`Int cannot represent non-integer value`: the value is in that message. To tell the two kinds of `GraphQLError`
apart, a schema with resolvers of its own runs as a copy, as does one with the option `scalars`. So `info.schema` is not the object that you gave,
and neither are its object, interface and union types: compare them by `name`, not with `===`.

**Make a field that can fail nullable.** When a field marked `!` fails, GraphQL has nothing to put in its
place and gives up its parent, up to `data` itself. The status stays `200`, but the client loses the fields
that did not fail. That is why the schema above has `book(id: ID!): Book` and not `Book!`.

### Checking an argument

GraphQL checks that an argument has the type of the schema, and not that a name has two letters. `checkValue()` checks it
[as a route does](validation.md#checking-a-value-yourself), with a schema of zod or another library:

```ts
import { checkValue } from 'hinojs'
import { Mutation, Resolver } from 'hinojs/graphql'
import { z } from 'zod'

const NewOrder = z.object({ address: z.object({ postcode: z.string().min(4) }) })

@Resolver()
class OrderResolvers {
  private orders = inject(Orders)

  @Mutation()
  order(args: { input: unknown }) {
    return this.orders.create(checkValue(NewOrder, args.input, { status: 422, path: 'input' }))
  }
}
```

The client gets every issue in `extensions.errors`, the name that they have in the answer of a route. `path` starts with the name
of the argument:

```json
{
  "message": "Request validation failed",
  "path": ["order"],
  "extensions": {
    "errors": [
      {
        "in": "body",
        "path": "input.address.postcode",
        "message": "Too small: expected string to have >=4 characters"
      }
    ],
    "code": "UNPROCESSABLE",
    "status": 422
  }
}
```

### A scalar of your own

`buildSchema` knows only the name of a scalar, and takes any value for it. The option `scalars` gives it its functions:

```ts
import { buildSchema, GraphQLError } from 'graphql'
import { graphql } from 'hinojs/graphql'

const schema = buildSchema(`
  scalar DateTime
  type Query { ordersSince(time: DateTime!): [String!]! }
`)

graphql({
  schema,
  resolvers: [Resolvers],
  scalars: {
    DateTime: {
      // What a resolver returned, for the answer.
      serialize: (value) => (value as Date).toISOString(),
      // What the client sent, for the resolver.
      parseValue(value) {
        const time = new Date(typeof value === 'string' ? value : Number.NaN)
        if (Number.isNaN(time.getTime())) throw new GraphQLError('DateTime is a text such as 2026-12-28T09:30:00Z')
        return time
      },
    },
  },
})
```

- **`parseValue` is for every value of the client**: in the variables, in the text of the query, and inside a list or an input
  object. For a value in the text you can give `parseLiteral(node, variables)`, for example to tell `1` from `1.0`.
- **The default values** in the text of the schema go through it too. One that does not fit stops the boot.
- **What is left out** stays as the schema has it. With `serialize` alone, every value of the client is taken.
- **A name that the schema does not have** stops the boot. So does `parseLiteral` without `parseValue`, which would leave the
  variables unchecked.
- **A scalar that nobody gave functions** passes every value on, in both directions, and nothing warns.
- **A `GraphQLScalarType`** of a library fits: `scalars: { DateTime: GraphQLDateTime }`.

A scalar that throws for a value of the client is a `422`. The client is told which value and which type. The message of the
scalar's error is only in the log, as a `warn`, unless it is a `GraphQLError` or one of Hino's exceptions below `500`. What
`serialize` throws is an `Internal error` of that field.

`scalars` of [`createGraphqlTypes()`](#the-file-of-the-schema) has the same names and says something else: the TypeScript type
that the front end sees in JSON. For the scalar above that is `{ DateTime: 'string' }`: `serialize` returns a string and
`parseValue` takes one.

The endpoint works with a copy of the schema, and yours stays as it was. When other code runs the same schema, such as a
test that calls `execute`, set the functions on the schema itself, all three, and leave the option out:

```ts
import { type GraphQLScalarType, type ValueNode, valueFromASTUntyped } from 'graphql'

Object.assign(schema.getType('Cents') as GraphQLScalarType, {
  serialize: cents,
  parseValue: cents,
  // Without it a value in the text of the query is not checked.
  parseLiteral: (node: ValueNode, variables?: Record<string, unknown>) =>
    cents(valueFromASTUntyped(node, variables)),
})
```

A `new GraphQLScalarType({ name, serialize, parseValue })` in a schema made of code has its functions, and needs none of this.

## Limits on a query

One request can ask for books, their authors, the authors' books, and so on, as deep as it likes.
`maxDepth` refuses that before it runs. Fragments are followed, and `__typename` is not counted. Reading the schema has
[a room of its own](#reading-the-schema).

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
`maxRootFields` lower, [count the tries in the resolver](rate-limiting.md#counting-in-a-service), or leave the sign-in in a controller with
`@RateLimit()`.

### Fragments that multiply

A fragment is written once and can be spread many times. When each spreads the next one under ten names, a short
text asks for a very large answer:

```graphql
{ ...a }
fragment a on Query { a0: book { ...b } a1: book { ...b } } # and so on, ten of them
fragment b on Book { b0: author { ...c } b1: author { ...c } }
```

Eight levels of this are about 400 tokens and 100 million fields, and no other limit above refuses them. So one operation may
ask for 2000 fields in all. Each alias counts, `__typename` too, and what is in a fragment counts at each place where
it is spread. What `@skip` leaves out is counted as well. A query over the limit is a `422` with the code `TOO_MANY_FIELDS`, as it
is for `maxRootFields`.

With `maxTokens` as it is, a query without fragments cannot reach 2000 fields. If you raise `maxTokens` for a very long query, raise
`maxFields` too. `false` turns it off. It counts what is written and not the items of a list: for those, set a [cost](#what-a-query-costs).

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
`warn`. [`graphqlCost()`](#checking-your-own-queries) says what the queries of your own front end cost.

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
  `@include` leave out is free, and so is `__typename`. A field that is asked for twice, for
  example by two fragments, counts twice, though GraphQL answers it once, so the cost may be too high. It is
  too low where a list is longer than the size that you gave, or has none.
- **[Reading the schema](#reading-the-schema)** costs nothing. It has a limit of its own, whatever `max` is.

Where the size is in an input object, such as `page: { first: 10 }`, give the largest size as a number. The
[rate limit](rate-limiting.md) counts requests and does not know their cost.

### Checking your own queries

`graphqlCost()` says what a query asks for and which limits would refuse it, without running it. It uses the code of the
endpoint, so the numbers and the messages are the same. Keep the limits in a file of their own, and give the same object to
both:

```ts
// src/limits.ts
import type { GraphqlCostOptions } from 'hinojs/graphql'

export const limits = {
  maxDepth: 6,
  cost: { max: 1000, fields: { 'Query.books': { size: 'first', most: 100 }, 'Author.books': { size: 20 } } },
} satisfies GraphqlCostOptions
```

The app has `graphql({ schema, resolvers, ...limits })`. This script checks every file of the front end in CI:

```ts
// scripts/check-operations.ts
import { readdirSync, readFileSync } from 'node:fs'
import { graphqlCost } from 'hinojs/graphql'
import { limits } from '../src/limits.js'
import { schema } from '../src/schema.js'
import { samples } from './samples.js' // the largest variables that a page sends, by the name of the file

for (const file of readdirSync('operations').filter((name) => name.endsWith('.graphql'))) {
  try {
    const query = readFileSync(`operations/${file}`, 'utf8')
    const { cost, depth, rootFields, refusals } = graphqlCost(schema, query, { ...limits, variables: samples[file] })
    console.log(file, { cost, depth, rootFields })
    for (const { limit, message } of refusals) throw new Error(`${limit}: ${message}`)
  } catch (error) {
    console.error(`${file}: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
```

- **The query** is a text or a parsed document, such as one of gql.tada. `operationName` says which operation to measure when
  there are several.
- **The options** are `maxDepth`, `maxRootFields`, `maxFields`, `maxTokens`, `cost` and `scalars` of `graphql()`, with the same defaults.
  `cost` in the answer is `undefined` without the option `cost`, and when the size of a list is missing or too large.
- **`refusals`** is empty for a query that may run. Else it has `limit`, `code` and `message` of each limit that refuses it. The
  endpoint stops at the first kind: it looks at the cost only when the query passed the other limits.
- **It throws** when the query has a mistake, does not fit the schema, or gets variables of the wrong type.
- `bodyLimit`, `introspection` and `validationRules` are not looked at.
- **A query that reads the schema** is measured as at an endpoint with `introspection: true`, and `limit` is `introspection` when it asks
  for more than [its room](#reading-the-schema). `depth` does not have what is under `__schema` and `__type`, and `rootFields` counts the two.
- The schema has to come from the copy of `graphql` that Hino loads. Else it throws, and says so: see [Testing](#testing).

### Reading the schema

**The schema is closed.** Nobody reads it from the endpoint, and an error does not suggest the name of a field
that was nearly right. Open it where you develop:

```ts
graphql({ schema, resolvers: [Resolvers], introspection: config.env !== 'production' })
```

No environment variable is read for it: a default that opens the schema where a variable is missing would fail
the wrong way. A front end gets its types [from a file](#types-for-the-front-end).

**With `introspection: true` the limits hold for `__schema` and `__type` too**, with room for the query that GraphiQL and
other tools send. That query is 15 fields deep and asks for 230:

- **Depth:** what is under `__schema` and `__type` may be 15 fields deep, or `maxDepth` if that is more.
- **Fields:** 250 in one operation. They do not count for `maxFields` and `cost`.
- **Aliases:** `__schema` and `__type` may have them, and each counts for `maxRootFields`. The fields below may not.
- **Lists:** two in one another, such as `fields` in `types`, and that at one place of an operation. These count: `types`,
  `directives`, `fields`, `interfaces`, `possibleTypes`, `enumValues` and `inputFields`.
- **Place:** the two are asked for at the top of a query, and not below a field that gives `Query` again.

More depth is refused with `TOO_DEEP`, and all else here with `TOO_MANY_FIELDS`. Without these rules a short query makes an answer of
many times the size of the schema. So no option turns them off but `maxDepth: false`, which is for the depth alone, and a smaller limit
does not keep GraphiQL from reading the schema. `__typename` elsewhere counts for `maxFields` only.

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

## Subscriptions

A subscription is a field that answers many times. `subscriptions` turns them on:

```ts
import type { Context } from 'hono'
import { createEvent, EventBus, events, redisTransport } from 'hinojs/events'
import { feed, graphql, Mutation, Resolver, Subscription } from 'hinojs/graphql'

const ReviewAdded = createEvent<Review>('review.added')

@Resolver()
class ReviewResolvers {
  private reviews = inject(Reviews)
  private bus = inject(EventBus)

  @Mutation()
  async addReview(args: { bookId: string; stars: number }) {
    const review = await this.reviews.add(args)
    await this.bus.broadcast(ReviewAdded, review) // every instance hears it
    return review
  }

  @Subscription()
  @Roles('reader')
  async *reviewAdded(args: { bookId: string }, c: Context) {
    for await (const review of feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))) {
      if (review.bookId === args.bookId) yield review
    }
  }
}

const app = await createApp({
  plugins: [
    events({ transport: redisTransport(redis, { channel: 'app:events' }) }),
    graphql({
      schema,
      resolvers: [ReviewResolvers],
      guards: [SignedIn],
      fieldGuards: [RolesGuard],
      subscriptions: {
        caller: (c) => CurrentUser.find(c)?.id,
        transport: redisTransport(redis, { channel: 'app:graphql' }),
      },
    }),
  ],
})
```

- **What the method yields is the value of the field.** Not `{ reviewAdded: review }`, as in Nest and in GraphQL's own
  `subscribe`. The fields under it, `@ResolveField()` ones too, are answered for each event.
- **It returns an async iterable**, as an async generator does. A filter is an `if` in the method.
- **`feed()` turns a listener into one.** It listens from the call on, and stops when the stream ends. 100 events may wait
  for a client that reads slowly. With more the stream is cut, and `{ buffer: 500 }` as the third argument allows more.
- **`signalOf(c)`** is the signal of the stream, for a method that polls or waits for something else.
- **The events of the other instances** come through [`EventBus.broadcast()`](events.md) with a `transport`. The
  payload travels as JSON, so a `Date` arrives as text.
- A field with `subscribe` in the schema works too, in GraphQL's own way: each event is the root value.

### What the client sends and gets

One `POST` is one subscription, and the answer is a stream of server-sent events, in the "distinct connections mode"
of [`graphql-sse`](https://github.com/enisdenjo/graphql-sse). Its client reads it, and so does anything that posts with
`fetch`:

```text
POST /graphql
content-type: application/json
accept: text/event-stream

{"query":"subscription { reviewAdded(bookId: \"7\") { stars } }"}
```

```text
:

event: next
data: {"data":{"reviewAdded":{"stars":5}}}

event: complete
data:
```

A line with only `:` is a comment. One comes at once, and one after every 15 seconds of silence (`heartbeat`), so that no proxy
closes a quiet stream.

| `Accept` | A query or a mutation | A subscription |
|---|---|---|
| `text/event-stream` alone, as the `graphql-sse` client sends it | one `next` and `complete` | a stream |
| `text/event-stream` and JSON | JSON | a stream |
| JSON alone, `*/*`, or no header | JSON | `406` |

**A refusal is no stream.** A client that takes JSON too gets it as JSON, with the status of [the table above](#what-is-answered).
One that takes streams alone gets what would be a `200`, `400` or `422` as one `next` event with status `200`, since it takes any other
status for a fault of the network and tries again.

**An error in one event** is in the `errors` of that event, and the next one comes. When the method itself throws, the
client gets a last `next` with `errors`, then `complete`. The rules for messages and the log are [the same](#errors).

Browsers open six connections to a server over HTTP/1.1, all tabs together, and each subscription holds one. Serve
HTTP/2 where a page has several.

### Who may listen, and for how long

The guards of the endpoint and of the field run once, when the stream is opened. **No guard runs for an event**: it would
read what was found at the start, and answer the same. When a right is taken away, cut what the user has open:

```ts
import { Subscriptions } from 'hinojs/graphql'

@Injectable()
class SignOut {
  private subscriptions = inject(Subscriptions)

  async run(user: { id: string }) {
    await this.subscriptions.disconnect(user.id)
  }
}
```

A stream that was cut ends without `complete`, so the `graphql-sse` client connects again, and the guards answer for the user
as it is now. The same happens after `maxAge` and when the app closes. A stream whose method has ended gets
`complete`, and its client does not come back.

End the session before you call `disconnect()`. A stream whose guards have passed and whose caller is still being looked up
is not seen by it; `maxAge` bounds how long that one stays.

| Option | Default | |
|---|---|---|
| `caller` | none | the id of whoever has the stream. It is asked after the guards of the field, and `disconnect()` needs it. Use `find()` and not `get()`: see [below](#a-subscription-without-a-guard) |
| `maxPerCaller` | 10, or 100 for an address | the most streams of one caller at this endpoint, else `429`. Where `caller` says nothing, the address counts: behind a proxy set [`trustProxy`](rate-limiting.md#the-clients-address), and inside [another framework](web-frameworks.md#the-address-of-the-visitor) pass the address on. Clients without an address share one count, and no warning says so |
| `max` | 1000 | the most streams of the endpoint, else `503` |
| `maxAge` | an hour | how long a stream may live, in milliseconds, a little less for some. `false` for no limit |
| `heartbeat` | 15000 | milliseconds of silence before a comment |
| `transport` | none | carries `disconnect()` to the other instances. Not the events, and not on the channel of `events()` |

The numbers are for one instance. The [limits on a query](#limits-on-a-query) apply before a stream is opened, and
`cost` is that of one event. How often events come is up to the method. A rate limit counts the request that opens
the stream.

A method that does not hear the signal of its stream gives the place back at once, while its request, with what its
request-scoped providers hold, goes on for up to [`streamGrace`](streaming.md#request-scoped-providers) milliseconds.
For that time there may be more of them than `max` and `maxPerCaller` say.

### A subscription without a guard

On a `@Public()` field no guard has run, so nobody has set the caller, also when the user is signed in. `CurrentUser.get(c)`
throws there, and the subscription ends with `Internal error`. With `find()` the stream opens and counts for the address, and
`disconnect(user.id)` does not reach it. With [`hinojs/auth`](auth.md), ask who it is:

```ts
import { Auth, callerKey } from 'hinojs/auth'

const Caller = callerKey<{ id: string }>()

const app: App = await createApp({
  plugins: [
    graphql({
      schema,
      resolvers: [ReviewResolvers],
      public: true,
      fieldGuards: [SignedIn],
      subscriptions: { caller: async (c) => (await app.get(Auth).find(c, Caller))?.id },
    }),
  ],
})
```

### What it holds

A stream is one request until it ends: a request-scoped provider that holds a connection holds it as long, and
`onRequestEnd` runs at the end, after the `finally` of the method. A method that does not hear the signal of the stream is waited for
up to [`streamGrace`](streaming.md#request-scoped-providers) milliseconds, 2000 by default; then the request ends without it. Its
client and its place in `max` and `maxPerCaller` do not wait. A [loader](batching.md) forgets its rows between two events, so each event reads what is
there now.

A client that comes again has missed what happened meanwhile, and nothing is replayed. Where that matters, give the
field an argument that says from where, listen first, and read the store after that:

```ts
@Resolver()
class ReviewResolvers {
  private reviews = inject(Reviews)
  private bus = inject(EventBus)

  @Subscription()
  async *reviewAdded(args: { since: number }, c: Context) {
    const added = feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))
    let last = args.since
    for (const review of await this.reviews.after(last)) {
      yield review
      last = review.id
    }
    for await (const review of added) if (review.id > last) yield review
  }
}
```

Not there: WebSockets (`graphql-ws`), the "single connection mode" of `graphql-sse`, and `GET`, so the browser's `EventSource`
does not work either. A `@skip` or `@include` on the field of a subscription is refused. On Cloudflare Workers
`disconnect()` reaches only the instance that it is called in, and `transport` stops the boot.

## Types for the front end

A front end asks with an object, and TypeScript knows what comes back. There is no plugin, no watcher and nothing to
install besides `hinojs`:

```ts no-check
import { createGraphqlClient } from 'hinojs/client'
import { schema } from './graphql-schema.js'

const gql = createGraphqlClient(schema, { baseUrl: 'https://api.example.com' })

const { book } = await gql.query({
  book: { $: { id: '7' }, title: true, author: { name: true } },
})
// book: { title: string; author: { name: string } } | null
```

A field that the schema does not have, or an argument that is missing or of another type, is a compile error. Every
argument is sent as a variable, so nothing that a user typed is in the text of the query.

What a function that asks returns has the type as well. A `load` of SvelteKit that returns `{ book }` gives it to the
page, with nothing written by hand.

If you would rather write GraphQL's own text, the same client also [sends the documents of gql.tada](#graphql-text-with-gqltada).

### The file of the schema

`createGraphqlTypes()` returns the text of `graphql-schema.ts`, and a script of the server writes it:

```ts
// scripts/write-graphql-types.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { printSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { schema } from '../src/schema.js'

const write = (file: string, text: string) => {
  // Only when it differs: a watcher would start the server again for the same text, without end.
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text)
}
write('web/graphql-schema.ts', createGraphqlTypes(schema, { scalars: { DateTime: 'string' } }))
write('web/schema.graphql', `${printSchema(schema)}\n`) // for other tools, see below
```

- **In one repository** run it when the schema changes, commit the file, and let a test compare the two, as
  the [example](../examples/graphql/app.test.ts) does. The same schema gives the same text. Its lines are long, so name
  the file in what your formatter leaves out.
- **In two repositories** let the CI of the server commit the file to the other one, or publish it as a package. Or fetch
  it with `curl` from a server in development, which has a controller for it:

```ts
@Controller('graphql-schema.ts')
@Public()
class SchemaFileController {
  @Get()
  file(_input: Input, c: Context) {
    return c.text(createGraphqlTypes(schema, { scalars: { DateTime: 'string' } }))
  }
}

const app = await createApp({ controllers: [...controllers, ...(development ? [SchemaFileController] : [])] })
```

**A scalar of your own** is `unknown` until `scalars` says what it is in JSON, as the text of a type. Nobody turns the
value into another: a `DateTime` stays the string that was sent. This is not the option [`scalars` of
`graphql()`](#a-scalar-of-your-own), which has the functions that the server runs.

**The file shows the schema.** The types are gone in the bundle, but the constant `schema` stays: the names of the types, of the
fields that have arguments and of those that lead to an object, for the whole schema. So a [closed
schema](#reading-the-schema) is not a secret from who has the page. No option leaves types out.

A type cannot be named `Schema`, `GraphqlSchema` or like a word of TypeScript, such as `string`: the function stops
and names it.

### What a query looks like

| In GraphQL | In the object |
|---|---|
| a field | `title: true` |
| the fields of an object | `author: { name: true }` |
| arguments | `$` beside the fields: `books: { $: { first: 3 }, title: true }`. For a plain value: `price: { $: { currency: 'EUR' } }` |
| an alias, `latest: books` | `'latest:books': { title: true }` |
| `... on Book` of a union or an interface | `$on: { Book: { title: true }, Author: { name: true } }`. With `__typename: true` a check of it narrows the type |
| a fragment | a constant that is spread, see [fragments](#fragments) |
| `@include`, `@skip` | a value that leaves the field out, see [conditions](#conditions) |

```ts no-check
import type { ResultOf, Selection } from 'hinojs/client'
import type { Book } from './graphql-schema.js'

// `as const` keeps `true`, and `satisfies` checks the names.
const card = { title: true, author: { name: true } } as const satisfies Selection<Book>
type Card = ResultOf<Book, typeof card> // { title: string; author: { name: string } }

const { latest, search } = await gql.query(
  {
    'latest:books': { $: { first: 3 }, ...card },
    search: { $: { text: 'tolkien' }, __typename: true, $on: { Book: card, Author: { name: true } } },
  },
  { name: 'HomePage', signal },
)
```

Two cases may not ask under one name for fields whose types differ, such as `String` and `String!`. GraphQL refuses that, and
so does the compiler. Give one of them an alias: `'about:description': true`. A field with arguments that is asked for
beside `$on` needs another name in a case too.

Two mutations in one object run in the order of its keys. A subscription is one field.

Some mistakes are not seen by the compiler, and the call throws before it sends anything: an alias that is not a name
(`'a b:title'`). A selection of the type
`Selection<Book>` itself, without `as const satisfies`, says nothing of what it asks for: every field of its answer is
optional, and only the server sees a conflict in it.

`name` is the name of the operation, in the log and the traces of the server. A call also takes `headers`, and
`fetch`, such as the one that SvelteKit gives a `load`. `createGraphqlClient` takes the `baseUrl`, `headers` and `fetch` of
[`createClient`](client.md#options), and `path` where the endpoint is not `/graphql`, with the app's prefix in it. The [limits](#limits-on-a-query) of the endpoint hold for these
queries too, each alias counted.

#### Fragments

A constant with `as const satisfies Selection<T>` is the fragment of this form, such as `card` above. Spread it where its
fields are wanted.

A spread does not merge. A key that is written again beside the constant replaces the one in it. Where a field is asked in the
constant and beside it, join the two by hand:

```ts no-check
// `author` of `card` asks for `name`. The second `author` would replace it, so it takes the first one in.
await gql.query({ books: { ...card, author: { ...card.author, books: { title: true } } } })
```

GraphQL's own fragments, `fragment Card on Book { ... }`, need [the text form](#graphql-text-with-gqltada).

#### Conditions

A field whose value is `false`, `null`, `undefined`, `''` or `0` is left out. So `year: wide` asks for `year` when `wide` is
`true`, and `book: slug && { $: { id: slug }, title: true }` asks for the book when `slug` is not empty. Such a field is
optional in the answer.

When conditions leave out every field of an object, the object is still asked for, since it may be `null` or be refused. The
client asks for `__typename` in its place, and the answer has `{}` there. An object with no field written in it, `{}` or one
with `$` alone, is a mistake and throws. So does a subscription whose only field is left out.

#### Arguments that a function passes on

`ArgumentsOf<T, F>` is the type of the arguments of the field `F` of the type `T`:

```ts no-check
import type { ArgumentsOf } from 'hinojs/client'
import type { Mutation } from './graphql-schema.js'

const addBook = (args: ArgumentsOf<Mutation, 'addBook'>) => gql.mutation({ addBook: { $: args, id: true } })
```

#### Reading an error

The compiler puts its error at the key that is wrong. The words that matter are in the type that it names, between the double
quotes:

```text
Type 'true' is not assignable to type '"'prize' is not a field of Book"'.
Type 'true' is not assignable to type '"Query.books is an object: ask for its fields with { ... }"'.
```

Write constants with `satisfies Selection<T>`. A mistake in a constant is then found where the constant is written, at the
word itself: `'titel' does not exist in type 'Selection<Book>'. Did you mean to write 'title'?`

### When it fails

| What happened | What the call does |
|---|---|
| A field failed or was refused | throws a `GraphqlError` with `errors`, the `data` of the others, and the `code` of the first error |
| The same, with `{ partial: true }` | returns `{ data, errors }` |
| The query did not run (`422`, `429`, ...) | throws a `GraphqlError`, with `partial` too |
| A guard of the endpoint refused it (`401`, `403`) | throws a `ClientError` with the `problem`, [as a route does](client.md#errors) |
| Something else answered | throws a `ClientError` |

```ts no-check
import { GraphqlError } from 'hinojs/client'

try {
  await gql.mutation({ addBook: { $: { input: { title: 'Dune' } }, id: true } })
} catch (error) {
  if (error instanceof GraphqlError && error.code === 'FORBIDDEN') showSignIn() // the editor knows the codes
  else throw error
}

const { data, errors } = await gql.query({ me: true, books: { title: true } }, { partial: true })
```

For what a page shows of a refused call, its status, message and issues, there is
[`refusalOf()`](client.md#what-a-page-shows-of-a-refusal), which reads the problem documents of routes too.

The fields of your own in `extensions`, such as those of an exception of the application, get their types from
`GraphqlExtensions`. The application adds to it once, and `errors` has them then, thrown or returned. Write them as
optional, since the errors of Hino itself do not have them.

```ts no-check
declare module 'hinojs/client' {
  interface GraphqlExtensions {
    field?: string
  }
}
```

The type of the answer follows `partial`. It is `{ data, errors }` for `{ partial: true }`, and the plain answer without it or
with `false`. When only the run time knows, as with `{ partial: flag }` or options of the type `GraphqlCallOptions`, it is
either of the two, and the code has to check which it has.

### Subscriptions in the front end

```ts no-check
for await (const { reviewAdded } of gql.subscription({ reviewAdded: { $: { bookId: '7' }, stars: true } }, { signal })) {
  show(reviewAdded.stars)
}
```

Nothing is sent before the loop starts. It ends when the method on the server has ended, and `break` or the signal closes the
stream. An event with an error throws, unless `partial` is set. **The signal also makes the loop throw** its reason, an
`AbortError`, as `fetch` does: code that stops a stream with it, such as a page that is left, catches that.

When the server cuts the stream, the network fails or the endpoint answers `503`, the client asks again after a second, then
two, up to thirty, and asks `headers` for a new token. `retry: false` turns that off. When the very first request gets no
answer at all, that is thrown. **Events in between are
missed**, so where that matters read the state again, or give the field an argument that [says from where](#what-it-holds).

### GraphQL text, with gql.tada

`gql.send(document, variables, options)` sends a query or a mutation that another tool made, and `gql.listen` takes a
subscription in the same way. With [gql.tada](https://gql-tada.0no.co) you write GraphQL's own text, and TypeScript reads the
types of the answer and of the variables from it.

**When to choose it.** The text can be pasted from GraphiQL, and the messages of `gql-tada check` are clear. But `tsc` alone
does not see mistakes in the text, so `gql-tada check` has to run in CI too. The editor's GraphQL help did not run on Windows
with TypeScript 7.1 for queries in `.ts` files, as tried on 2026-12-27 with gql.tada 1.11.7.

#### Set it up

1. Install it:

   ```sh
   pnpm add gql.tada
   pnpm add -D typescript graphql
   ```

2. Let the server write `web/schema.graphql` with `printSchema`, as [the script above](#the-file-of-the-schema) does. Its
   `graphql-schema.ts` is needed only for queries as objects: `createGraphqlClient({ baseUrl })`, without `schema`, gives
   a client that has `send` and `listen` only.

3. Add the plugin to `tsconfig.json`. TypeScript 7 does not load it, but the commands of gql.tada read their settings here:

   ```jsonc
   {
     "compilerOptions": {
       "plugins": [
         {
           "name": "gql.tada/ts-plugin",
           "schema": "./web/schema.graphql",
           "tadaOutputLocation": "./web/graphql-env.d.ts"
         }
       ]
     }
   }
   ```

4. Make the `graphql` function. `scalars` says what each scalar of your own is in JSON:

   ```ts
   // web/graphql.ts
   import { initGraphQLTada } from 'gql.tada'
   import type { introspection } from './graphql-env.d.ts'

   export const graphql = initGraphQLTada<{
     introspection: introspection
     // The fields of a fragment are in the answer itself. Leave the line out for fragment masking.
     disableMasking: true
     scalars: { DateTime: string }
   }>()
   ```

5. Run these in CI. Run the first one also after each change of the schema:

   ```sh
   pnpm exec gql-tada generate-output   # writes graphql-env.d.ts
   pnpm exec tsc --noEmit               # variables, and what the code reads of an answer
   pnpm exec gql-tada check             # the text of the queries
   ```

#### A query, a mutation and a subscription

For the schema of [the example](https://github.com/pavlovt/hino/blob/main/examples/graphql/web/schema.graphql):

```ts no-check
// web/books.ts
import { createGraphqlClient } from 'hinojs/client'
import { graphql } from './graphql.js'

// No file of the schema: this client has `send` and `listen` only.
const gql = createGraphqlClient({ baseUrl: 'https://api.example.com' })

const BookCard = graphql(`
  fragment BookCard on Book {
    title
    author {
      name
    }
  }
`)

// A fragment that the text spreads is also given in the list.
const BookPage = graphql(
  `
    query BookPage($id: ID!, $first: Int) {
      book(id: $id) {
        ...BookCard
        borrower
      }
      others: books(first: $first) {
        ...BookCard
      }
    }
  `,
  [BookCard],
)

const AddBook = graphql(`
  mutation AddBook($title: String!, $author: String!) {
    addBook(title: $title, author: $author) {
      id
    }
  }
`)

const ReviewAdded = graphql(`
  subscription ReviewAdded($bookId: ID!) {
    reviewAdded(bookId: $bookId) {
      stars
    }
  }
`)

export async function bookPage(id: string) {
  return gql.send(BookPage, { id, first: 5 })
}

export async function addBook(title: string, author: string) {
  const { data, errors } = await gql.send(AddBook, { title, author }, { partial: true })
  return { id: data?.addBook?.id, errors }
}

export async function watchReviews(bookId: string, show: (stars: number) => void, signal: AbortSignal) {
  try {
    for await (const { reviewAdded } of gql.listen(ReviewAdded, { bookId }, { signal })) {
      if (reviewAdded) show(reviewAdded.stars)
    }
  } catch (error) {
    if (!signal.aborted) throw error // left on purpose
  }
}
```

`send` and `listen` work as the other calls do. They take the same options, throw the same errors and take `partial`, and
a stream that was cut is opened again. In addition:

- The variables can be left out when the document requires none.
- With several operations in one document, `name` says which one is meant.
- `send` with a subscription, or `listen` with a query or a mutation, throws before anything is sent.
- The options are always the third argument. For a document without variables write `gql.send(SignOut, {}, { fetch })`:
  options in the place of the variables are an error of the compiler, and of the client when it runs. The client goes by the
  names: `headers`, `signal`, `fetch`, `partial` and `retry` are refused among the variables, unless the operation declares a
  variable of that name. `name` is refused only when the document has several operations and the third argument does not say
  which is meant, so a row with a name can be sent whole.

A function that passes variables on takes their type from the document, with `VariablesOf` of gql.tada:

```ts no-check
import type { VariablesOf } from 'gql.tada'

export const bookPage = (variables: VariablesOf<typeof BookPage>) => gql.send(BookPage, variables)
```

Two things that the types of gql.tada 1.11 get wrong, as seen on the store of `integrations/store`:

- A list that the text asks for in two places, such as in a fragment and beside it, has the type `A[] & B[]`, and
  `.map` over it loses fields. Ask for the list once.
- `null` is accepted for a variable with a default, such as `$first: Int! = 20`, and the server refuses it.

In SvelteKit, run `svelte-kit sync` before the commands of gql.tada, because they read `tsconfig.json`. `gql-tada check`
does not read `.svelte` files: keep the queries in `.ts` files.

Hino imports neither `graphql` nor `gql.tada`. It writes the text of a parsed document itself.

#### Other documents

A `TypedDocumentNode`, and the typed string of [GraphQL Code Generator](https://the-guild.dev/graphql/codegen), are sent the
same way. A text alone is sent too, and then the answer is `unknown`. All of these have the type `TypedDocument`.

What was tried: the documents of gql.tada 1.11.7, on Windows with TypeScript 7.1.2. The types for `TypedDocumentNode` and for
the string of Code Generator are only type-checked, against declarations written as those packages declare them. Code
Generator itself was not run.

#### Both forms in one project

One project can use queries as objects and as text, with one client: `gql.query` beside `gql.send`. That client is made
with `schema`: `createGraphqlClient(schema, { baseUrl })`.

### Other clients and tools

`gql.document('query', selection)` gives `{ query, variables }` and sends nothing, for a client with a cache of its own.
TanStack Query needs no more than the call itself as its `queryFn`.

A query written as an object cannot be pasted from GraphiQL. For GraphQL's own text, both of these read `schema.graphql`,
which the script above writes, and [`send` and `listen`](#graphql-text-with-gqltada) take their documents:

- **GraphQL Code Generator** makes types from the text of each query, with a configuration of its own and a run after each
  change.
- **gql.tada** reads the text inside the type checker, with no file to make for each query.

## A page to try queries in

`ui` is the path of a [GraphiQL](https://github.com/graphql/graphiql) page, with the documentation of the schema
and completion. It reads the schema from the endpoint, so it needs `introspection`:

```ts
const development = config.env !== 'production'

graphql({ schema, resolvers: [Resolvers], introspection: development, ui: development && 'graphiql' })
```

With `subscriptions`, the page runs those too, and its stop button ends one. It does not connect again.

The page is `GET /graphiql`, outside the app's `prefix`. It is a plain Hono route: no guard runs for it, since a
browser that opens a page cannot send a token, and `app.plainRoutes()` lists it. It holds no data. What it asks
goes to the endpoint, through its guards.

No other page can show it in a frame, and no cache keeps it: it is answered with `X-Frame-Options: DENY`,
`Content-Security-Policy: frame-ancestors 'none'` and `Cache-Control: no-store`.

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
- **Subscriptions are server-sent events only.** For messages in both directions use [`@Socket()`](websockets.md).
- **No contract in Hino.** The schema is GraphQL's, so the OpenAPI document, the MCP tools and `createClient`
  do not have these operations. A front end has a [client of its own](#types-for-the-front-end) for them.
- **`@Idempotent()`, `@RateLimit()`, `@BodyLimit()` and `@Use()`** are for controller routes. Guards, `@Roles()`
  and `@Public()` work [on a field](#guards-on-a-field) too.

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

The [graphql example](../examples/graphql/app.ts) has `@Resolver()` classes with guards and roles on their fields and
an open `login`, and a subscription that ends when the user signs out, with a test for a refused field, a hidden
error, a refused form and a query that is too deep or
costs too much. Its folder [`web`](https://github.com/pavlovt/hino/blob/main/examples/graphql/web/books.ts) is a front end with typed queries. Started with
`NODE_ENV=development`, it has the GraphiQL page.

### A larger example: the store

The [store](https://github.com/pavlovt/hino/tree/main/integrations/store-api) is a shop on this page's features, with a
[front end](https://github.com/pavlovt/hino/tree/main/integrations/store) in SvelteKit, and [three more](#the-store-in-react-vue-and-angular).
It is not part of the npm package. It shows:

- [resolver classes](https://github.com/pavlovt/hino/tree/main/integrations/store-api/src/resolvers) over services, and
  [loaders](https://github.com/pavlovt/hino/blob/main/integrations/store-api/src/rows.ts), also for a field with arguments;
- guards on the endpoint's fields and on single fields, such as the supplier's price, which only an admin reads;
- the limits and the [cost](https://github.com/pavlovt/hino/blob/main/integrations/store-api/src/list-sizes.ts) of a query, set to what its pages need;
- a subscription for the stock of a product;
- the same operations written twice: as [typed objects](#types-for-the-front-end) and as
  [GraphQL text with gql.tada](#graphql-text-with-gqltada).

It is an example and not a product: its database is PGlite in a folder unless you give `DATABASE_URL`, and its payment
provider is a fake.

### The store in React, Vue and Angular

The same shop has a front end in [React](https://github.com/pavlovt/hino/tree/main/integrations/store-react),
[Vue](https://github.com/pavlovt/hino/tree/main/integrations/store-vue) and
[Angular](https://github.com/pavlovt/hino/tree/main/integrations/store-angular), on the same `store-api`, with
[re-runes](https://pavlovt.github.io/projects/re-runes/) (0.19.0). The documents of the queries are one package,
[`store-documents`](https://github.com/pavlovt/hino/tree/main/integrations/store-documents), with gql.tada. These front
ends fetch in the browser, and one process serves the built app and the API. The SvelteKit one does its calls on the
server, so it also works without JavaScript, which these do not.

There is no cache by object, as urql and Apollo have, and nothing else caches: each resource keeps its own answers, by its
variables. The queries and the mutations are one package too,
[`store-client`](https://github.com/pavlovt/hino/tree/main/integrations/store-client), which the three share: its files
import the runes from `@re-runes/core/runes`, and each app compiles them with the package of its framework.

**A query is a resource.** `gql.send` takes the document, the variables and the signal. A source says when to ask, and with
which variables; `undefined` is "not now":

```ts no-check
details = $state.raw(
  resource(
    () => {
      const slug = this.router.match('/products/')
      return slug === undefined ? undefined : { slug }
    },
    (variables, { signal }) => gql.send(ProductDetails, variables, { signal }),
    { staleTime: 30_000, name: 'product', groups: [products, visitor] },
  ),
)
```

**A mutation is a function that says what it changed.** It writes its answer with `set()` where a query asks for the same
fields, and calls `invalidate()` (ask again) or `clear()` (forget) for the rest. The cart is in three answers: the
cart's page, the header and the checkout, whose fields are others:

```ts no-check
export async function changeCart(changes: Changes) {
  const write = visitor.begin() // before the request
  const { changeCart } = await gql.send(ChangeCart, { changes })
  if (write.set(shop.cart, { cart: changeCart })) session.cartIs(changeCart) // the header's answer
  else void shop.cart.invalidate() // a newer answer is there, or another visitor: ask
  shop.checkout.clear()
}
```

The store's schema helps: its mutations of the cart answer with the whole `Cart`. Nothing checks that every resource was
named, so a forgotten one shows an old answer and no error. Resources that become old together are a group, which each
names where it is made:

```ts no-check
import { resourceGroup } from '@re-runes/core/runes/reactivity'

export const products = resourceGroup('products') // changed by orders, reviews and the admin
export const visitor = resourceGroup('visitor', { tabs: 'hino-store/visitor' }) // belongs to who is signed in
```

[`store-client/README.md`](https://github.com/pavlovt/hino/blob/main/integrations/store-client/README.md) has a table of
what each mutation sets, invalidates and clears.

**A subscription writes into a resource.** `gql.listen` gives the events. The store keeps the newest, and writes it into
the product with `update()`. Stopping it by its signal [throws](#subscriptions-in-the-front-end), so the loop catches.

**Data that belongs to a user needs care**, since no key of a resource has the user in it: the session is a cookie that the
page cannot read.

- At a sign-in and a sign-out, `visitor.clear()` forgets all that belonged to the one who left. A change of role counts as
  another visitor.
- A mutation that was sent before the change may answer after it. `visitor.begin()`, before the request, gives a `set()`
  that writes nothing then, and `cleared` for what is not in a resource, such as a change of page.
- An answer to an older change of the cart can come after a newer one. The same `set()` refuses it, and the store asks
  again.
- With `tabs`, `clear()` reaches the other tabs of the shop, and a page that Back shows as the browser kept it is cleared
  too.
- A session can also end or change where no tab hears of it. A query of a visitor asks who the viewer is as well, and
  clears when it is another one.

**A resource asks only on its page.** One of a module is followed for ever in Vue and Angular once it was read, so a
`clear()` would ask for pages that are not open. A source that is `undefined` elsewhere prevents that, and `when` does it for
a query without variables: `resource(fetcher, { when: () => router.url.pathname === '/cart' })`.

All the examples are described in [Examples](examples.md).
