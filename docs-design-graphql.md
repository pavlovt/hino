# Design: `hinojs/graphql` (M44 and M45)

Written on 2026-12-27 for the builders of M44 and M45. It settles what PLAN.md leaves "to settle".
Where it says **Decision**, build that and do not ask again. Where a decision rests on a
specification that could not be read here, it is listed at the end under "To check against the
documentation": read that first, and where the specification says otherwise, the specification wins
and this file is corrected in the same commit.

## 0. What was checked, and where

Checked in `D:\work\hino\node_modules\graphql` (16.15.0, the version the repository has):

- `execute(args)` takes `schema, document, rootValue, contextValue, variableValues, operationName,
  fieldResolver, typeResolver, subscribeFieldResolver, hideSuggestions, options.maxCoercionErrors`
  (`execution/execute.d.ts:104`). There is no `abortSignal` in 16 (17 has one).
- When no execution context can be made (unknown operation name, no operation, a variable of the
  wrong type), `execute` returns `{ errors }` **without a `data` key** (`execution/execute.mjs:278`).
  Once the query ran, the result has `data`, also when it is `null`. So `'data' in result` tells
  "refused before it ran" from "ran". This is the whole rule for the status.
- `validate(schema, document, rules, { maxErrors, hideSuggestions })` exists
  (`validation/validate.d.ts:12`), and `parse(text, { maxTokens })` exists
  (`language/parser.d.ts:86`).
- `subscribe(args)` returns a promise of an `AsyncGenerator<ExecutionResult>` or of one
  `ExecutionResult` for an error (`execution/subscribe.d.ts:146`).
- What a resolver throws reaches the result as a `GraphQLError` whose `originalError` is the thrown
  value; a thrown `GraphQLError` without a `path` is wrapped the same way, and its `extensions` are
  kept (`error/locatedError.mjs:34`).
- `graphql` reads `process.env.NODE_ENV` only behind `globalThis.process &&`
  (`jsutils/instanceOf.mjs:5`), so it loads where there is no `process`.
- `graphql` 16 has `main` and `module` and no `exports` map; 17.1.0 (a stale copy is in
  `node_modules/.pnpm`, the lock file does not have it) has an `exports` map with a `development`
  condition and `execute`/`subscribe` in one file. 17 was not tried.

Checked in Hino's sources (the worktree):

- A plugin can bring routers: `Plugin.mount` (`src/app.ts:107`), merged with the app's own
  (`src/app.ts:900`), made at boot inside `container.run` so the function can `inject()`
  (`src/app.ts:1138`). `hinojs/brace-auth` does it. `App` itself is in the container
  (`src/app.ts:813`), so the function can `inject(App)`.
- A mounted router is not covered by the app's `bodyLimit` (`src/app.ts:231`), and the guards in
  front of it are Hono middleware on `path/*` for every method (`src/app.ts:1151`).
- `app._resolveError(error, c, logger)` is what `mapError` of the app and of the plugins comes to
  (`src/app.ts:935`); `hinojs/ws` uses it for the same purpose (`src/ws/connection.ts:351`).
- **The boot stops when a class that is no controller has `@UseGuards()`, `@Roles()`, `@Public()`,
  `@Use()`, `@BodyLimit()`, `@RateLimit()` or `@Idempotent()`** (`offRoute`,
  `src/http/router.ts:835`, called at `src/app.ts:1235`). Part 4 cannot work without a change
  there. This is the only place where the core must change for guards on a field.
- The open `@Sse()` streams of an app are in a private field (`#streams`, `src/app.ts`), and the
  loop that writes a stream is inside `compileSse` (`src/http/sse.ts:163`). Part 5 needs both.
- The core has no notion of "production". Only `hinojs/braceml` reads `NODE_ENV`, for a default of
  its cache.
- `createClient()` of `hinojs/client` is a proxy whose first level is the names of the controllers
  (`src/client/index.ts:456`), so `client.graphql` would be a controller group named `graphql`.

## 1. M44: the core

### 1.1 The interface

**Decision: `graphql(options)` returns a `Plugin` whose only content in M44 is one entry in
`mount`.** It is the router for `mount` that the plan wants tried first, and it needs nothing new
in the core. It is wrapped in a plugin for three reasons that come with M45: part 4 needs a place
for boot checks and a table of fields, part 2 and part 5 need `setup` and `stop`, and the page of
part 1 is added in `setup` like the page of `hinojs/openapi`. With a bare function for `mount` every
one of these would change how an application writes the endpoint. With the plugin none does.

```ts
import { graphql } from 'hinojs/graphql'
import { buildSchema } from 'graphql'

const app = await createApp({
  guards: [AuthGuard],
  plugins: [graphql({ schema: buildSchema(typeDefs), resolvers: [Resolvers] })],
  requireGuards: true,
})
```

```ts
export interface GraphqlOptions {
  /** Where the endpoint is, under the app's prefix. Default `graphql`. */
  path?: string
  /** GraphQL's own: from `buildSchema` or from any library. It is not changed. */
  schema: GraphQLSchema
  /**
   * Injectable classes. A method or a property that is a function, and whose name is a field of
   * `Query`, `Mutation` or `Subscription`, answers that field: `(args, c, info)`.
   */
  resolvers?: Class[]
  /** Guards in front of the endpoint, after the app's `guards`. As `guards` of a mounted router. */
  guards?: GuardLike[]
  /** No guard runs, the app's included. As `public` of a mounted router. */
  public?: boolean
  /** Largest body in bytes. Default 102400 (100 KiB). `false` for none. */
  bodyLimit?: number | false
  /** Deepest nesting of fields. Default 8. `false` for none. */
  maxDepth?: number | false
  /** Most tokens in the text of a query. Default 2000. `false` for none. */
  maxTokens?: number | false
  /** Lets a caller read the schema. Default `false`. */
  introspection?: boolean
  /** More rules of GraphQL's `validate`, after the specified ones and Hino's. */
  validationRules?: ValidationRule[]
  /** How many validated queries are kept by their text. Default 200. `false` for none. */
  cache?: number | false
}
export function graphql(options: GraphqlOptions): Plugin
export function depthLimit(most: number): ValidationRule   // the rule alone, for other servers
export type GraphqlCode = 'BAD_REQUEST' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT'
  | 'UNPROCESSABLE' | 'TOO_MANY_REQUESTS' | 'INTERNAL' | 'TOO_DEEP' | 'TOO_LARGE' | 'INTROSPECTION'
```

The plugin's `name` is `graphql:` followed by the path, so two endpoints in one app are two
plugins with two names. The plugin has **no providers**, so listing it twice never collides
(`src/app.ts:826`). What it knows about an app is kept in a `WeakMap<App, ...>` inside the entry.

Files: `src/graphql/index.ts` (options, plugin), `request.ts` (reading and refusing a request),
`run.ts` (parse, validate, execute, the cache), `errors.ts`, `limits.ts`. `package.json` gets the
export `./graphql`, and `graphql` under `peerDependencies` with `optional: true`.

### 1.2 What a resolver gets

**Decision: the context value of GraphQL is the Hono context `c`, and nothing else, for good.**
A root resolver is called as `(args, c, info)` with `this` its instance. A field of another type
that is a function on the object a resolver returned is called by GraphQL's default resolver the
same way, as today. Everything of M45 is reached from `c`: the caller through a context key, a
loader through `app.resolve(Loader, c)`. So the signature never changes.

How the classes are attached **without changing the schema**: not through `rootValue` and not by
wrapping `field.resolve` (the example's `hideErrors` does that, changes the schema, and makes every
field of every row an `async` call). At boot the entry builds a table
`Map<typeName, Map<fieldName, GraphQLFieldResolver>>` and gives `execute` a `fieldResolver`:

```ts
const fieldResolver = (source, args, c, info) => {
  const own = table.get(info.parentType.name)?.get(info.fieldName)
  return own ? own(source, args, c, info) : defaultFieldResolver(source, args, c, info)
}
```

`fieldResolver` is asked only for fields that have no `resolve` of their own, which is every field
of a `buildSchema` schema. With an empty table `execute` gets no `fieldResolver` at all. In M44 the
table has entries for the root types only: `(source, args, c, info) => instance[name](args, c, info)`.
Part 4 adds the other types to the same table, so M44's mechanism is the final one.

Boot checks, each stops the boot with a sentence that names the field:

- `schema` is not a `GraphQLSchema` of the copy of `graphql` that Hino loaded: say that two copies
  are installed and how to see them (`pnpm why graphql`).
- `validateSchema(schema)` has errors: print them. (This also fills the cache that `execute` reads,
  so no request pays for it.)
- two classes answer the same root field; a name that is a field of both `Query` and `Mutation`
  (an undecorated class cannot say which; part 4's decorators can);
- a field of `Query`, `Mutation` or `Subscription` that has no `resolve` and no method in any class.
  GraphQL would answer `null` for it without a word;
- a root field in the table whose schema field has its own `resolve`: the method would never run.

A class in `resolvers` is created through the container (`inject(Class)` in the router function),
so it must be a singleton `@Injectable()`. Another scope stops the boot with the reason: resolvers
are collected once, and a request-scoped service is reached with `app.resolve(Token, c)`.

### 1.3 The request

The router has `POST /` and, for everything else on `/`, a `405` with `Allow: POST`. The steps of
`POST`, in this order, each answering at once when it refuses:

| Step | Refusal | Status | `extensions.code` |
| --- | --- | --- | --- |
| 1 | the body is over `bodyLimit` (Hono's `bodyLimit` with `onError`, as the example) | 413 | `TOO_LARGE` |
| 2 | `Content-Type` is not `application/json` (compare the media type without its parameters, without case; a `charset` other than `utf-8` is refused) | 415 | `BAD_REQUEST` |
| 3 | `Accept` names neither `application/graphql-response+json`, `application/json`, `application/*` nor `*/*` (a missing `Accept` is `*/*`) | 406 | `BAD_REQUEST` |
| 4 | the body is not JSON, or not an object (an array, which is a batch of operations, is refused: one request could carry a thousand queries past every limit) | 400 | `BAD_REQUEST` |
| 5 | `query` is not a string, or `operationName` is not a string or null, or `variables` or `extensions` is not an object or null | 400 | `BAD_REQUEST` |
| 6 | `parse` fails, or the text has more than `maxTokens` tokens | 400 | `BAD_REQUEST`, `TOO_LARGE` |
| 7 | `validate` reports errors (GraphQL's rules, the depth, introspection, the application's rules) | 400 | `BAD_REQUEST`, or the code of the rule |
| 8 | the operation is a subscription (until part 5; then: and the request does not ask for a stream) | 400 | `BAD_REQUEST` |
| 9 | `execute` answers without `data` (unknown operation, wrong variables) | 400 | `BAD_REQUEST` |
| 10 | it ran | **200**, with `errors` beside `data` when fields failed, also when `data` is `null` | |

Every answer of the router, refusals too, is `{ "errors": [{ "message", "extensions": { "code" } }] }`
or GraphQL's result, never a problem document, since a GraphQL client reads `errors`. The media
type of the answer is `application/graphql-response+json` when `Accept` names it, else
`application/json; charset=utf-8`. **The statuses are the same for both.** The plan asks for `400`
before a query runs; my memory of the specification is that for `application/json` it only *should*
be `200` there, for old clients (see the list at the end). `400` is kept because a monitor then sees
refused queries as what they are.

A refusal of a guard happens before the router and stays a problem document with `401` or `403`,
as for any mounted router. The guide says so.

**Corrected on 2026-12-27**, after a summary of the draft (https://http-spec.graphql.org/draft/): the steps 5, 7
and 9 are `422` and not `400`, for both media types, and step 7 has the limit `maxRootFields`
(`TOO_MANY_FIELDS`). 1.4, rule 1, holds only for a `GraphQLError` that the application threw. PLAN.md has the
reasons under M44.

Not taken, with the reason in the guide: a query in the URL (`GET`), a form, `multipart`, a batch.

The steps 6 and 7 are skipped for a text that is in the cache: a `Map` from the text to the
validated `DocumentNode`, bounded by `cache` entries, the oldest dropped first (delete and set again
on a hit). Only a document that passed validation is kept. Rules that need the variables (the cost
of part 3) are not validation rules for that reason: they run after the cache, for every request.

`execute` is called with `schema, document, contextValue: c, variableValues, operationName,
fieldResolver` and, when `introspection` is off, `hideSuggestions: true`, so that "Did you mean
`secretField`?" does not give the schema away. The same flag goes to `validate`. Its result is
awaited only when it is a promise.

Performance rules that this keeps: everything above that can be done at boot is done at boot (the
table, the list of rules, the schema's validation); a request without a failed field allocates no
wrapper for a field; an option that is off adds no step.

### 1.4 Errors and logging

After `execute`, each entry of `result.errors` is turned into what the client gets, by its
`originalError`:

1. a `GraphQLError` (the resolver threw one itself, or a scalar could not write a value), or no
   `originalError`: sent as it is. This is the rule of GraphQL Yoga, and the guide says that a
   `GraphQLError` is a message for the client.
2. anything else is given to `app._resolveError(original, c, app.logger.child({ field, operation }))`,
   which asks `mapError` of the app and of the plugins and logs what is a `500` as it does for a
   route (`field` is `Type.field`, `operation` the operation's name or `null`):
   - a problem below `500`: `message` is the problem's `detail`, or its `title`; `extensions` are the
     problem's own extensions (what `HttpException` was given besides the message, such as `errors`
     of a `ValidationException`), then `code` and `status`. The codes: 400 `BAD_REQUEST`, 401
     `UNAUTHENTICATED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 422 `UNPROCESSABLE`, 429
     `TOO_MANY_REQUESTS`, any other below 500 `BAD_REQUEST`;
   - a `Response` from `mapError`: its status, as above, with the status's title as the message;
   - `500` and above: `{ message: 'Internal error', extensions: { code: 'INTERNAL' } }`. It was
     logged by `_resolveError` with the request's logger.

`locations` and `path` of the original entry are kept in every case. The answer is built from plain
objects; the schema and the errors of GraphQL are not changed.

A list of 1,000 rows whose field fails would write 1,000 lines: after the tenth logged error of one
request the rest are counted, and one line says how many more there were. To do that the entry calls
`_resolveError` with a silent logger from the eleventh on.

A refusal by a limit (`TOO_DEEP`, `TOO_LARGE`, `INTROSPECTION`, later `COST`) is logged as `warn`
with the request's logger, one line, with the code and the operation's name: somebody is probing. A
query with a syntax error or an unknown field is not logged: it is in the access log as a `400`.
Nothing goes to `console`.

Whatever the router itself throws (a bug of the entry) is caught at the top of the handler, logged
as an error, and answered `500` with `INTERNAL`.

**OpenTelemetry.** The entry must not import `@opentelemetry/api`. A new internal file
`src/operation.ts` exports `OPERATION = createContextKey<{ type: string; name: string | undefined }>`.
The router sets it once the operation is known; `hinojs/otel` reads it when the request ends and
sets `graphql.operation.type` and `graphql.operation.name` on the span of the request. The span's
name stays `POST /graphql`.

### 1.5 Limits and their defaults

| Limit | Default | Why this number |
| --- | --- | --- |
| `bodyLimit` | 100 KiB | the example's; a query is text |
| `maxTokens` | 2,000 | the standard introspection query is some hundreds; given to `parse` |
| `maxDepth` | 8 | the example tested with 6; lists of lists of lists are what it stops |
| `introspection` | off | see below |
| `cache` | 200 documents | at most 200 times the body limit of memory |
| errors of `validate` | 100 | GraphQL's own `maxErrors` |

`depthLimit` is the example's rule with two changes: the message has `extensions.code: 'TOO_DEEP'`,
and **a field whose name starts with `__` is not counted with what is under it**. The introspection
query of GraphiQL is about 13 deep; with introspection on it must pass, and with introspection off
`NoSchemaIntrospectionCustomRule` refuses it anyway (the entry rewrites that rule's errors to carry
`INTROSPECTION`).

**Decision: `introspection` is off unless the option says `true`, and no environment variable is
read for it.** The plan says "off in production". Hino's core does not know what production is, a
Worker has no `NODE_ENV`, and a default that opens the schema where a variable is missing fails the
wrong way. An application writes `introspection: config.env !== 'production'`, and the guide shows
that line. The sentence of the plan about tools that read the schema from a file goes in the guide.

Depth is not cost; the guide keeps saying so and points to part 3. The rate limit of M27 covers the
endpoint because `rateLimit()` is asked for mounted routers (`Plugin.route`, `src/app.ts:116`); one
test proves it.

### 1.6 The peer dependency

`"graphql": "^16.9.0"` in `peerDependencies`, optional, and it stays in `devDependencies`. The
builder checks the lowest 16 that has `maxTokens` and `hideSuggestions` and writes that as the lower
bound. The entry imports `graphql` statically: types and values must be the application's copy, and
a missing package is then Node's own clear error, which the guide names. At boot the entry reads
`versionInfo.major`; with anything but 16 it stops and names the supported range. **17 is not in
the range** until CI runs the entry's tests against it; that is a line under M45's "after" list, not
a part.

### 1.7 Step 5, and done

The guide `docs/graphql.md` is rewritten with `hinojs/graphql` first: install, the endpoint, the
resolver, the table of statuses, the errors with the codes, the limits, and "The other way:
`@hono/graphql-server`" with the old table of what it leaves open. It names the version of the
GraphQL over HTTP specification that was read. `examples/graphql/app.ts` loses `hideErrors`,
`depthLimit`, `jsonOnly` and `graphqlRouter`. Tests to add beyond the seven of the example: a
non-nullable field that fails is `200` with `data: null`; a refused query writes nothing to
`console.error` and nothing as `error` to the logger; each row of the table in 1.3; the schema is
the same object, with the same `resolve` values, after the boot. Version: 0.49.0 (a new entry).

## 2. M45

### Part 1: GraphiQL

```ts
graphql({ schema, resolvers, introspection: true, ui: 'graphiql' })
```

- `ui?: string | false`: the path of the page, as `ui` of `hinojs/openapi`. Default: no page.
- `uiAssets?: string`: where the page gets its files from, for a strict
  `Content-Security-Policy`. Default: one fixed version from jsDelivr, each file with `integrity`
  and `crossorigin="anonymous"`.
- `uiInProduction?: boolean`.

**Decisions.** The page is a `GET` of its own path, added in `setup` with `app.hono.get`, outside
the prefix and the guards, as `docs/plugins.md` says for a documentation page. It is not `GET
/graphql`: the guards of the endpoint are in front of every method there, and a browser that opens
a page cannot send a token. The page holds no data; it calls the endpoint with `fetch` and
`credentials: 'same-origin'`, so a cookie works by itself, and a token is typed into GraphiQL's
"Headers" tab. The guide shows both.

`ui` without `introspection: true` stops the boot (the page is empty without the schema). When
`globalThis.process?.env?.NODE_ENV === 'production'` and `ui` is set, the boot stops unless
`uiInProduction: true`. Here the variable is read, because it can only refuse more. The page's HTML
is a string made at boot. `app.plainRoutes()` lists it, and the guide says so for the applications
that test that list.

**Corrected on 2026-12-27**, while it was built: the page is GraphiQL 4.1.2 with React 18, the last versions that
are single files. The current GraphiQL is modules of a CDN whose real code no `integrity` covers. A `ui` on the
path of the endpoint, or under it, stops the boot. PLAN.md has the versions and the sources.

### Part 2: batching

**Decision: Hino's own `Loader`, in `hinojs/graphql`, no dependency.** It is about 80 lines, the
`dataloader` package would be a second optional peer for them, and Hino's has to end with the
request anyway.

```ts
export abstract class Loader<K, V> {
  /** Called once for all keys of one tick. A key that is missing from the map has no row. */
  protected abstract load(keys: readonly K[]): Promise<ReadonlyMap<K, V | Error>> | ReadonlyMap<K, V | Error>
  /** Largest number of keys in one call of `load`. Default 1000; more are split. */
  protected maxBatch = 1000
  get(key: K): Promise<V | undefined>
  getMany(keys: readonly K[]): Promise<Array<V | undefined>>
  /** Forgets a key, after a mutation changed its row. */
  clear(key?: K): void
}
```

```ts
@Injectable({ scope: Scope.REQUEST })
class AuthorLoader extends Loader<string, Author> {
  private db = inject(Database)
  protected load(ids: readonly string[]) { return this.db.authorsById(ids) }
}
// in a resolver:  author = (book: Book, _: unknown, c: Context) => this.app.resolve(AuthorLoader, c).get(book.authorId)
```

- It lives in a provider with `Scope.REQUEST`, as the plan guesses. The constructor of `Loader`
  throws when the class is created as a singleton (it asks the container for its scope; if that
  cannot be asked there, the plugin checks every provider that `instanceof Loader` in `setup`), so
  that no row of one user is kept for the next.
- A map and not an array in the order of the keys: the commonest mistake with DataLoader is an
  array that is shorter or in another order.
- `get` of the same key twice in one request is one promise. A value that is an `Error` rejects for
  that key alone. When `load` throws, every caller of that batch gets the error.
- The tick: `Promise.resolve().then(() => process.nextTick(run))` where `process.nextTick` exists,
  else `setTimeout(run, 0)`. A plain microtask runs too early, before the resolvers of the same
  level have all asked.
- To verify first: that a request-scoped provider is created and ended for a request to a mounted
  router that is `public` (no guard middleware in front, see `guarding` in `src/app.ts:1125`). If it
  is not ended there, the router of the entry ends the scope itself with what
  `src/http/request-scope.ts` exports.

The guide gets "The 51 queries": the problem, the loader, and the number of calls of the database
before and after, taken from a test of the example that counts them.

### Part 3: cost

**Decisions.** The weights are in a table beside the schema, in the options, and not in a directive:
the schema stays GraphQL's own, a schema of a library has no text to write a directive in, and
`buildSchema` knows no directive that is not declared. The cost of an answered query is **not**
given to the rate limit: `rateLimit()` counts a request as one and has no call to charge more
(`src/rate-limit/index.ts`); that is a change of M27's interface and is noted under "after M45".

```ts
graphql({
  schema, resolvers,
  cost: {
    max: 1000,
    fields: {
      'Query.books': { size: 'first', most: 100 },   // the size is the argument `first`, at most 100
      'Book.reviews': { size: 20 },                  // the size is a fixed number
      'Query.report': { weight: 50 },                // a field that is expensive by itself
    },
    listSize: 10,   // for a list that the table does not name; without it such a list stops the boot
  },
})
```

- The cost of a field is its `weight` (default 1) plus the cost of what is asked under it; for a
  field that returns a list, what is under it is multiplied by the size. An alias is a field of its
  own, so asking one field 500 times costs 500. Fields that start with `__` cost nothing.
- A size from an argument: the value in the query or in the variables, else the argument's default
  in the schema. With `most`, a larger value is refused (`ARGUMENT_TOO_LARGE`, with the argument and
  the largest value). An argument that the field does not have, or that is not an `Int`, or that has
  neither a value nor a default, stops the boot or refuses the query with the reason.
- With `cost` on and without `listSize`, every field that returns a list of objects must be in the
  table; the boot lists those that are not. So no list is forgotten.
- It runs after validation and after the cache, with the variables, and before `execute`. It is not
  a validation rule, because a rule does not see the variables and its result would be cached.
  Fragments are added up once each.
- Over `max`: `400` with `extensions: { code: 'COST', cost, max }`, and a `warn` in the log.

**Corrected on 2026-12-27**, after IBM's cost directives and `graphql-query-complexity` were read: `size` may name
several arguments, `list` names the lists of a page that have the size, an item costs 1 at least, a negative or
missing size is refused, and the status is `422`. PLAN.md has the reasons.

Before anything is written, the rule is compared with one library that does it (see the list at the
end), for cases this design may miss: `@skip`, abstract types (take the most expensive case), and
arguments that are objects.

### Part 4: decorated resolvers and guards on a field

**Decision: the schema stays the text (or the `GraphQLSchema`) of M44, and the classes only attach
resolvers to it.** Classes that make the schema are not built (see part 6).

```ts
import { Field, Mutation, Query, Resolver, Subscription } from 'hinojs/graphql'

@Resolver()                       // root fields
@UseGuards(SignedIn)
class BookResolvers {
  @Query() books(args: { first: number }, c: Context) { ... }
  @Query('book') findBook(args: { id: string }, c: Context) { ... }     // the field's name, when it differs
  @Mutation() @Roles('librarian') removeBook(args: { id: string }, c: Context) { ... }
}

@Resolver('Book')                 // fields of the type Book
class BookFields {
  @Field() author(book: Book, args: {}, c: Context) { ... }
  @Field() @Roles('librarian') borrower(book: Book, args: {}, c: Context) { ... }
}
```

- `@Resolver(type?)` marks the class and makes it injectable (as `@Controller()` does). `@Query()`,
  `@Mutation()`, `@Subscription()`: `(args, c, info)`, the same as an undecorated method of M44, so
  adding the decorator to an existing method changes nothing. `@Field()`, only in a class with a
  type: `(parent, args, c, info)`, GraphQL's own order. Standard decorators, no parameter
  decorators. Nest's names; Nest's `@ResolveField()` is `@Field()` here, and
  `docs/coming-from-nest.md` says so.
- A decorated class and an undecorated class of M44 can be in one `resolvers` list. A decorated
  method wins nothing over an undecorated one: the same field twice stops the boot.
- A decorator that names a field the schema does not have, `@Field()` in a class without a type,
  `@Query()` in a class with one, and a field whose schema entry has its own `resolve`, each stop
  the boot.

**Guards.** `@UseGuards()`, `@Roles()`, `@Public()`, `@SetMetadata()` and decorators made with
`createDecorator()` are the ones of the core, unchanged, on the class or on a method. A field's
guards are the class's, then the method's. They run inside the table's resolver of that field,
before the method. A refusal is that field's error: what the guard throws goes through 1.4, and
`false` is a `ForbiddenException`, so the codes are `UNAUTHENTICATED` and `FORBIDDEN`, and the other
fields are answered.

A guard gets the core's `ExecutionContext`: `context.c` is the request, `getClass()` the resolver
class, `getHandler()` the method, `getMetadata()` the method's value over the class's. `route` is a
row made with `placeRoute` (the endpoint's path, the class, the field's guards, the method's name,
the metadata). New, optional, and `undefined` for a route:

```ts
context.field?: { readonly type: string; readonly name: string; readonly args?: Readonly<Record<string, unknown>> }
```

**How often a guard runs.** For a field of `Query`, `Mutation` or `Subscription`: once for each
time the query asks for it, with `field.args`. For a field of any other type: **once for the request
and the field**, whatever the number of rows, and without `field.args`; the result, or the refusal,
is kept in a `WeakMap<Context, Map<'Type.field', Promise<void>>>` and every row gets it. So 1,000
rows cost one run. A guard that must decide for each row belongs in the resolver, or in
`permissions` below, and the guide says it.

**The endpoint and its fields.** Two ways, chosen with one option, `guard`:

- `guard: 'endpoint'` (default, M44's): the app's guards and `guards` of the options run in front of
  the endpoint, and a field's guards come on top. `@Public()` on a field stops the boot here: the
  endpoint's guards have run already, so it would do nothing.
- `guard: 'fields'`: the router is mounted `public`, and `guards` of the options run for every root
  field that is not `@Public()`, once for the request, in front of that field's own guards. This is
  for an endpoint with a `login` mutation or a public catalogue. The app's own `guards` are not
  added (a plugin cannot read them); the guide says to list them in `guards`. `app.mounts()` shows
  the endpoint as public, and the table of fields shows the truth.

**`requireGuards` covers fields.** With the app's `requireGuards` and `guard: 'fields'`, a field of
`Query`, `Mutation` or `Subscription` that has no guard and no `@Public()` stops the boot, with the
list. With `guard: 'endpoint'` the mount is checked as today. `@Roles()` on a field that no guard
reads stops the boot by the rule of `assertRolesRead` (`src/http/router.ts:783`).

A guarded field that is not nullable (`!`) is a `warn` at boot that names it: a refusal would empty
its parent.

**The table.** `graphqlFields(app): readonly GraphqlFieldInfo[]`, exported by the entry, each
`{ endpoint, type, name, resolver: Class | undefined, handlerName, guards, public }`, for every
field of the root types and every field with a resolver. For a test like the one over
`app.routes()`.

**The other decorators on a field: each is refused at boot, with its reason, none is ignored.**
`@Use()`: middleware wraps a request and an answer, and a field has neither. `@RateLimit()`: the
limit counts requests; limit the endpoint, and bound a query with `cost`. `@Idempotent()`: it keeps
and replays a whole HTTP answer, and a mutation is a part of one. `@BodyLimit()`: the endpoint has
`bodyLimit`.

**Permissions of M36.** The decorator that `definePermissions()` makes is a guard with metadata
(`PermissionUse extends ClassOrMethodDecorator`, `src/auth/permissions.ts:201`), so it works on a
field by the rules above, for the question "may this caller do this kind of thing". The question
for one record stays a call in the resolver, as in a handler. The builder reads
`src/auth/permissions.ts` first and confirms that the guard reads nothing but the request and the
metadata; if it reads the route's parameters, it is refused on a field with the reason.

**What the core gets** (all internal, three small changes):

1. `App._checkedElsewhere: Set<Class>`. The router function of the entry adds its resolver classes
   (it runs before `assertOnRoutes`). `offRoute` returns nothing for a class in it, at boot and in
   `container.watch`. A `@Resolver()` class that is in no endpoint still stops the boot as today,
   and the message gains "or in `resolvers` of `graphql()`".
2. `ExecutionContext` gets the optional `field`, as a fourth constructor argument.
3. `App._requireGuards: boolean`, so that the entry knows the app's option.

### Part 5: subscriptions

**Decision: server-sent events first, on the endpoint itself, in the "distinct connections" mode of
the `graphql-sse` protocol. `graphql-ws` over `hinojs/ws` is not built in M45** and is listed under
"after". The reasons: it is one direction and plain HTTP; the endpoint's guards have already run
when the stream starts, with the same cookie or token as a query; `fetch` can post the query with
headers, which `EventSource` cannot, and `hinojs/client` reads such a stream already
(`readEvents`, `src/client/index.ts`); it works on Workers as soon as M40 has streams; and one
operation is one request, so the body limit, depth, cost, the cache and the rate limit apply to a
subscription with no code of their own. `graphql-ws` would need its own handshake, its own
authentication inside the socket and a second set of limits.

The interface: `subscriptions?: boolean | SubscriptionOptions`, default off.

```ts
interface SubscriptionOptions {
  /** Most open subscriptions on this instance. Default 1000. Over it: 503. */
  most?: number
  /** Most for one caller, with the key that says who it is. Default: no such limit. Over it: 429. */
  perCaller?: { key: (c: Context) => string | Promise<string>; most: number }
  /** Milliseconds after which a stream is ended, so that the client comes again and the guards run again. */
  maxAge?: number
  /** Milliseconds between comment lines that keep proxies from closing a quiet stream. Default 15000. */
  heartbeat?: number
}
```

- A `POST` whose `Accept` names `text/event-stream` goes the steps 1 to 7 of 1.3, with the same
  refusals as JSON (before the first event an error is an ordinary answer, as for `@Sse()`). Then
  `subscribe()` for a subscription, and `execute()` for a query or a mutation, whose one result is
  one event. Each result is sent as `event: next` with the result as JSON in `data`, and the end as
  `event: complete` with empty `data`. The errors inside each result go through 1.4.
- A resolver: `@Subscription() async *reviewAdded(args, c) { ... yield { reviewAdded: review } }`,
  or an undecorated method of that name. The method is given to GraphQL as the field's `subscribe`
  through `subscribeFieldResolver`, from the same table. What it yields is the root value of one
  event, so `{ reviewAdded: review }`; the guide shows the iterators of `hinojs/events` and of
  `EventLog`, and says that with several instances the events come through what M17 carries.
- **Guards at the start, once**: the endpoint's, then the field's by part 4. What changes later is
  handled as M33 settled for sockets: `maxAge` ends the stream (default: the one `sockets()` has
  for its `maxAge`, read in `src/ws/index.ts`; none when it has none), and
  `endSubscriptions(app, (c) => boolean)` of the entry ends those of a caller at sign-out.
- **What a reconnecting client missed:** the entry replays nothing and sends no ids. The resolver
  has `c`, reads `last-event-id` or an argument of the field (`since`), and reads on from an
  `EventLog`. The guide shows the argument, since `fetch` sends no `Last-Event-ID` by itself.
- **Shutdown and the client going away:** the stream is one of the app's open streams. For that the
  core changes: the loop of `compileSse` (`src/http/sse.ts:204` to the end) becomes an internal
  function `openEventStream(c, iterator, { streams, logger, encode, onError })` that `compileSse`
  and the entry both call, and `App` gets the internal `_streams`. Then `close()`, `streamGrace`,
  the `503` for a new stream while closing, `holdRequest` for the request scope and
  `whenRequestEnds` for the span hold for a subscription as for `@Sse()`, and `return()` of the
  resolver's iterator runs in every case. No second copy of that loop is written.

### Part 6: a schema from Hino's contracts

**Decision: dropped, after the trial that the plan asks for, and the trial is a comparison on
paper and not code.** The builder takes three routes of `examples/shop` (one list, one by id, one
that changes something), writes what an application would have to add to them to get a GraphQL
schema, and counts the lines against the schema text and resolvers written directly. The part is
built only if the first is under half of the second. It will not be, for reasons that no trial
changes, and these go into PLAN.md as the reason:

- A route's schema reaches Hino as Standard JSON Schema, which has no names for types. GraphQL needs
  one for each, and separate ones for input and output, so every schema gets an annotation.
- Routes are not a graph. Nothing says that `authorId` leads to an author. The relations are the
  reason to want GraphQL, and they would be written by hand, with a resolver each: that is part 4.
- A field would run either the route (through `app.request`, with guards, validation and filtering,
  once for each row: safe and slow, and no loader can batch it) or the handler alone (not safe).
- What is left, flat routes as flat fields, is what the REST API and the typed client already give.

Nothing in `examples/library` changes.

### Part 7: types for the front end

**Decision: the object form of the plan is built**, in a new entry **`hinojs/client/graphql`**, not
as `client.graphql`: the first level of `createClient()` is the application's controller names, and
`graphql` would take one of them; a front end that only uses REST should also not load it.

**The file.** One file, `graphql-schema.ts` (the name is an option), written by the server, and
the schema's text beside it as `schema.graphql`. It has the types and a small table that the client
needs at run time to write `$id: ID!` into a query. One file, so the two are never of two versions.

```ts
import { writeGraphqlTypes, graphqlTypes } from 'hinojs/graphql/types'
graphqlTypes(schema, { scalars: { DateTime: 'string' } })   // => { types: string, sdl: string }, always the same for the same schema
await writeGraphqlTypes(schema, { file: 'web/graphql-schema.ts', sdl: 'web/schema.graphql', scalars })  // Node; writes only when it differs
```

`hinojs/graphql/types` is its own export because `writeGraphqlTypes` needs `node:fs`, and the entry
itself must not. In one repository the application calls `writeGraphqlTypes` after `createApp` in
development, and a task (`runTask`, `hinojs/tasks`) calls it in CI, where a test compares
`graphqlTypes(schema).types` with the file that is checked in. In two repositories the option
`typesPath?: string` of `graphql()` answers a `GET` of that path with the file; it stops the boot
when `NODE_ENV` is `production`, as `ui` does. The guide shows both and recommends the first.

What the file contains, for the schema of the example:

```ts
export interface Book { __typename: 'Book'; id: string; title: string; author: Author }
export interface Author { __typename: 'Author'; name: string; books: Book[] }
export interface Query { __typename: 'Query'; me: string; books: Book[]; book: Book | null; stock: number | null }
export interface Mutation { ... }
export interface Schema {
  query: Query; mutation: Mutation; subscription: never
  args: { 'Query.book': { id: string }; 'Mutation.addBook': { title: string; author: string } }
}
export const schema = {                       // only fields with arguments or of an object type
  roots: { query: 'Query', mutation: 'Mutation' },
  types: { Query: { book: ['Book', { id: 'ID!' }], books: ['Book'] }, Book: { author: ['Author'] }, Author: { books: ['Book'] } },
} as const
```

Inputs are interfaces, enums are unions of strings, unions and interfaces of GraphQL are unions of
the interfaces of their cases. `ID`, `String` are `string`, `Int`, `Float` are `number`. A scalar of
the application's own has the type that `scalars` names, as text, else `unknown`. **The client
turns nothing**: the type is what JSON carries, so `DateTime` is `string`; who wants a `Date` makes
it where it is used. Types and fields are written in the schema's own order after
`lexicographicSortSchema`, so the same schema always gives the same file.

**The client.**

```ts
import { createGraphqlClient } from 'hinojs/client/graphql'
import { schema, type Schema } from './graphql-schema'

const gql = createGraphqlClient<Schema>(schema, { url: '/graphql', headers, fetch })   // the options of createClient, and `url`
const { book } = await gql.query({ book: { $: { id: '7' }, title: true, author: { name: true } } })
```

The spellings, each settled:

| What | Spelling | |
| --- | --- | --- |
| a plain field | `title: true` | |
| a field of an object type | an object with what is asked under it | |
| arguments | `$: { id: '7' }` in the field's object; for a scalar field with arguments the object has only `$` | sent as variables `$v1`, `$v2`, with the types from the table |
| an alias | the key `'first:book'`, answered as `first` | built last; dropped with the reason if it more than doubles the time of the type check on the test schema |
| the cases of a union or an interface | `$on: { Book: { title: true }, Author: { name: true } }`, and `__typename: true` | the answer is a union of the cases |
| a fragment that several queries share | no spelling: a constant that is spread, `const card = { title: true } satisfies Selection<Schema, 'Book'>` | |
| `@include`, `@skip` | left out: `...(wanted ? { reviews: { text: true } } : {})` says the same where the query is made | |
| a query as text | `gql.raw<T>(text, variables)` | for a query pasted from GraphiQL |

- `gql.query(selection)` and `gql.mutation(selection)` return `data`. When the answer has `errors`,
  they throw a `GraphqlClientError` with `errors` (each with `message`, `path`, and
  `extensions.code` of the type `GraphqlCode | (string & {})`) and `data`, which is what was
  answered. With the option `{ errors: 'return' }` they return `{ data, errors }` and do not throw:
  for a page that shows what it got. The type of `data` is the same in both: a field that was
  refused is `null`, and the schema already says which fields can be. An answer that is not `2xx`
  and has no `errors` (a guard's problem document) throws the `ClientError` of `hinojs/client`.
- `gql.subscribe(selection)` (after part 5) returns an async iterable of `data`, read with
  `readEvents`, which is exported from `hinojs/client` for it.
- The types are computed from the selection downwards, so the checker only visits the types that a
  query asks for, and a schema of some hundred types costs nothing where it is not asked. This is
  measured before the guide says it: a generated schema of 300 types and 20 queries, `tsc
  --extendedDiagnostics`, with the time written into the guide.
- **The other clients.** Not promised. `gql.document(selection)` returns `{ query, variables }` as
  text. Whether that, with a type on it, is taken by urql or Apollo is tried with urql; the guide
  gets the section only if it worked, and a `TypedDocumentNode`, which needs `graphql`'s parser in
  the browser, is not built.
- GraphQL Code Generator and `gql.tada` read `schema.graphql`; the guide has a short section for
  each. If the measurement or the example of part 8 shows that the object form is worse to write
  than the setup it saves, the second choice of the plan (the file that `gql.tada` reads) is taken,
  and this section is rewritten first.

Type tests in `test/types/`: a field that does not exist, a missing argument, an argument of another
type, a nullable field, a list, a union with `$on`, an alias.

### Part 8: the example project

`examples/library`, begun with M44 and grown by each part. One folder, one command
(`pnpm tsx examples/library/main.ts`), no server beside it.

```
examples/library/
  README.md            "I want to ..." for each feature, with the file
  schema.graphql.ts    the schema's text
  schema.ts            Drizzle tables: books, authors, copies, loans, reviews, users
  database.ts          hinojs/drizzle in memory, with seed rows
  app.ts               createApp: auth with a cookie, graphql({...}), the static front end
  main.ts
  accounts/            sign-in and sign-out (REST), SignedIn, roles reader, librarian, admin
  books/               books.resolvers.ts, book.fields.ts, authors.loader.ts, reviews.loader.ts
  loans/               loans.resolvers.ts (borrow, giveBack), with a mutation that fails for one field of two
  reviews/             reviews.resolvers.ts, with the subscription reviewAdded
  tasks.ts             writes web/graphql-schema.ts
  web/                 index.html, books.ts, book.ts, sign-in.ts, graphql-schema.ts (checked in), vite.config.ts
  app.test.ts          the server
  web.types.test.ts    the compile errors of part 7
```

| With | It gets | Its test |
| --- | --- | --- |
| M44 | the schema, undecorated resolvers over the database, sign-in, an endpoint behind `SignedIn` | a query, a hidden error, a refused deep query |
| part 1 | `ui: 'graphiql'` and `introspection` in development | the page is answered; it is refused with `NODE_ENV=production` |
| part 2 | `authors.loader.ts`, `reviews.loader.ts` | the number of database calls for 50 books, with and without |
| part 3 | lists by cursor with `first`, `cost: { max }` | a query refused with its cost |
| part 4 | decorated resolvers, `@Roles('librarian')` on `Book.borrower` and on mutations, `guard: 'fields'` with a public catalogue, `requireGuards` | a reader gets the book and an error for `borrower`; the table of fields |
| part 5 | `reviewAdded`, and the book's page listens | an event arrives; the stream ends when the app closes |
| part 7 | the pages ask through `createGraphqlClient`; `tasks.ts` | a wrong field does not compile; the checked-in file is the one the schema gives |

The front end is plain TypeScript and HTML built by Vite, no framework. Vite becomes a
`devDependency`. In development the server serves `web/` through Vite's middleware only if that
needs no second process; otherwise the README's one command builds `web/` first and the app serves
the built files, which is the form to prefer because the tests then need no Vite.

## 3. After M45, not parts of it

`graphql-ws` over `hinojs/ws`; `graphql` 17 in the peer range; the cost of a query charged to the
rate limit; ids and replay for subscriptions by the entry itself.

## 4. To check against the documentation

Read before the step that depends on it; none of these could be read here.

1. **GraphQL over HTTP** (name the version or date of the draft in the guide): the statuses for
   `application/json` and for `application/graphql-response+json` when a query is refused before it
   runs, and when `data` is `null`; which type is the default without `Accept`; what `406` and `415`
   are used for; whether `charset` must be accepted; the status for a mutation or a subscription
   that is sent the wrong way. Section 1.3 uses `400` for both types; if the specification *forbids*
   that for `application/json`, follow it there and keep `400` for the new type.
2. **`graphql` 16 changelog**: the first versions with `maxTokens` and with `hideSuggestions`, for
   the lower bound of the peer range; where `hideSuggestions` is missing, the flag is left out.
3. **`graphql-sse`**, distinct connections mode: the names and the `data` of the events (`next`,
   `complete`), what a query or a mutation over a stream answers, how an error before the first
   event is answered (this design: an ordinary `400`), the `Accept` that asks for a stream, and
   whether a `GET` must be taken (this design: no).
4. **GraphiQL**: the newest version that can be loaded as a few fixed files with `integrity` and no
   build, which files (React and ReactDOM too), the call that gives it a fetcher with
   `credentials`, and that its "Headers" tab exists in that version. The hashes are computed from
   the downloaded files, as for Swagger UI.
5. **DataLoader's README**: how it finds the end of a tick, against the rule of part 2.
6. **A cost library** (`graphql-cost-analysis`, or the `@listSize` and `@cost` directives of IBM's
   specification): `@skip`, abstract types, nested lists, object arguments.
7. **genql and Zeus**: their spellings of arguments, aliases and union cases, to see whether one is
   plainly better than the table of part 7 before it is built; and what each reports of the type
   checker's time.
8. **OpenTelemetry's semantic conventions for GraphQL**: the names `graphql.operation.name` and
   `graphql.operation.type`, and whether they belong on the HTTP span.
9. **`graphql-ws`**: only when it is taken up after M45.
