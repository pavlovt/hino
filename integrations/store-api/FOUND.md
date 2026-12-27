# What Hino made hard

A list for step 8 of M49: what was hard, what a guide did not say, and what an error looked like. The first half of
step 5 (the database and the services) wrote the sections up to "Smaller things", with `hinojs` 0.53.2. The second half
(the resolvers and the app) wrote the rest, with 0.55.0. Each of its items was tried, unless it says that it was read.

## Lists by cursor: `paginate()` did not fit

No list of the store uses `paginate()` of `hinojs/drizzle`. `src/page.ts` is written by hand. The reasons:

- It orders by one column of the table. The catalogue is sorted by the lowest price of the variants and by the
  average of the reviews, which are no columns.
- `limit` must be 1 or more. The schema allows `first: 0`, to ask for `total` alone.
- `total` is counted at once or not at all. In GraphQL it is a field, and whether it is asked for is known later. A
  function in its place would do.
- The cursor does not hold the direction. One of "the newest first" is taken by "the oldest first" of the same table
  and column, also with `secret`. This is from reading `src/drizzle/core.ts`.

What was needed instead: the condition for "behind this cursor", the encoding, and the check of a cursor, for any
SQL expression. `docs/repositories.md` does not say what to do when the order is no column. It also does not say, for
a cursor of one's own, that PostgreSQL has microseconds and a `Date` has milliseconds. The columns here have
`precision: 3` for it.

## Sign-in from a resolver

The question of step 2, tried with a small schema and three resolvers:

- **It works.** `auth.api.signInEmail()`, `signUpEmail()` and `signOut()` with `returnHeaders: true` give the
  cookies, and `c.header('set-cookie', value, { append: true })` in a resolver sends them. A request with the cookie
  is signed in, and after the sign-out it is not.
- **better-auth's rate limit does not count `auth.api`.** With `rateLimit: { enabled: true }`, eight wrong sign-ins
  through `auth.api` were eight times `401`. Through better-auth's route they were three times `401`, and then `429`.
- `docs/better-auth.md` shows neither. "Calling better-auth's endpoints" has an example that sends no cookie, and
  "The rate limit" does not say that a call of `auth.api` passes it.
- `docs/graphql.md` says "count the tries in the resolver" and not how. `memoryStore().hit(key, window, limit)` of
  `hinojs/rate-limit` does it, but `docs/rate-limiting.md` shows the store only as an option of the plugin.
- With a session cookie, a request from another origin is a `403` (`cross_site`). Without a cookie it passes, and the
  `signIn` then sets one. A browser has to ask first for `application/json`, so this needs no change here.

## Errors

- **The issues of a form are made by hand.** The schema wants a `422` with `issues` and a path from the argument.
  `ValidationException` is a `400`, and there is no function that checks a value with a schema outside of a route.
  `check()` in `src/errors.ts` is that function.
- **`mapError` does not run for a service that a test calls.** A slug that is taken is an error of Drizzle there, and
  a `409` only in a request. The tests call the mapper themselves, with `undefined` as the context.
- Good: `databaseErrors({ constraint: () => exception })` gives a `reason` for each constraint, so no service asks
  first whether a slug is free.

## Two copies of `graphql`

- `scripts/check-operations.ts` uses the cost and the limits from the source of the repository, since `hinojs/graphql`
  does not export them. With `graphql` installed in this package too, it stopped with
  `Cannot use GraphQLObjectType "Query" from another module or realm`. It now imports the repository's copy by its
  path. A function of `hinojs/graphql` that says what an operation costs would end this.
- In Vitest the boot stops because of the CommonJS and the ES build of `graphql`. The message names the section of the
  guide, which has the line for `vitest.config.ts`. That was a good error.

## Smaller things

- A service that extends `Repository()` cannot have a method with a name of the repository, also not a private one.
  `private count(key, limit)` was a `TS2416` of many lines, with the types of every table in it.
- A value for `Env` in `overrides` is taken as it is. The defaults of the schema are not filled in, and nothing says
  that `PAYMENT_DELAY` is missing.
- `Database.inTransaction` was useful: `Stock.change()` refuses to run without a transaction.

# The second half: resolvers, with `hinojs` 0.55.0

## Scalars

`docs/graphql.md`, "Errors", says what happens when a scalar of your own throws. It does not say how to make one.

- **`buildSchema` has no place for the functions.** What works is `Object.assign(schema.getType('Money'), { serialize,
  parseValue, parseLiteral })`, in `src/scalars.ts`. An option `scalars` of `graphql()` would do.
- **A trap: with `parseValue` alone, a value written in the query is not checked.** `parseLiteral` keeps the function that
  was there before. A variable `"x"` was a `422`, and `cents(m: "x")` reached the resolver as text. Nothing says so.
- An ordinary error in `parseValue` tells the client `Expected type "Money".` and no reason. An exception of Hino below
  500 tells the reason, as the guide says.

## A union and an interface

"Resolver classes" says: "GraphQL asks the type of the object". It does not say what the object has to have. Without it the
client gets `Internal error`, and the log has `Abstract type "Pet" must resolve to an Object type at runtime [...] Either the
"Pet" type should provide a "resolveType" function or each possible type should provide an "isTypeOf" function`. Both
cannot be written in a schema of `buildSchema`. The way out is a third one that the message does not name: the resolver adds
`__typename` to the object. It is only seen in a request, though the boot could warn.

## Several mutations in one operation

They run one after the other, but in one request. The guide says this nowhere, and three things follow:

- **A loader keeps its rows from one mutation to the next.** `mutation { a: raise { price } b: raise { price } }` answered 2 and 2,
  where 2 and 3 were right. `docs/batching.md` has "call it after a write" for `clear(key)`, but "In GraphQL" does not say
  that this is the case. Here `Rows.forget()` clears every loader after each write. A subscription already does that between
  two events, and `graphql()` could do it between two mutations.
- **A cookie that the first one sets is not there for the second.** Two `addToCart` of a guest would make two carts.
  `src/caller.ts` keeps what has changed beside the request, and a test has the case.
- **The guard of a field sees the caller of before.** `Auth` asks once for a request. After `signUp`, a `checkout` in the same
  operation is `UNAUTHENTICATED`. This is on the safe side and stays, but "Guards on a field" does not say it. This one is from
  reading `src/auth/index.ts`.

## Loaders

- **A field with arguments has no recipe.** `Category.products(sort, first, after)` needs a key of the id and the arguments, and
  `load()` has to group by the arguments again. "Write a loader" has one line on a key of two parts. See `CategoryPageLoader`
  in `src/rows.ts`: it is the longest of the seven.
- **Seven loaders are seven classes** of five lines, and each differs in one line. A function that makes a loader from a method of
  a service would remove most of `src/rows.ts`.
- Good: `Home` needs 5 queries and `ProductDetails` 8, and the photos of three lists were one query without any work.

## Counting queries

`memoryDatabase()` takes only `migrations`, so a test cannot give Drizzle a logger, and `queryLogger()` of the application is not
used either. The test for the loaders watches `db.$client.query` of PGlite. `docs/batching.md` advises a loader and has no
way to test on a real database that it works.

## Guards on a field

- Good: `requireGuards` with `public: true` names each field that says nothing, and `graphqlFields(app)` makes the list for a
  test in five lines. One guard on a class covers `Query.admin`, the type `Admin` and the mutations.
- **One refusal is an error for each row.** `variants { sku supplierPrice }` gives a customer the same `FORBIDDEN` once for each
  variant, although the guard ran once. A page that lists errors has to leave out what is the same.

## Subscriptions

- **`caller` gets nobody on an open field.** The guide has `caller: (c) => CurrentUser.get(c).id`. With `@Public()` on the field
  no guard has asked who the caller is, so the key is empty also for who is signed in. The guide does not say it. The store counts
  by address. This is from reading.
- **A warning at each start**, `Subscriptions.disconnect() reaches the streams of this process alone`, also for an app that has
  one process and never calls `disconnect()`. Nothing in the options turns it off but a transport.
- Good: "listen first, and read the store after that" was the right advice, and `afterCommit()` with `broadcast()` needed no
  more than one line.

## The address of the visitor

`docs/sveltekit.md` and `docs/web-frameworks.md` mount the app with `app.fetch(request)`. Then `clientAddress(c)` is `undefined`, which was tried
with a `Request` alone. Every limit by address becomes one count for all visitors: the tries of a sign-in, and the streams of
`maxPerCaller`. Neither guide says it, and nothing warns. `docs/rate-limiting.md` says in "The client's address" that a number for `trustProxy` works on a
runtime that names no peer, so a front end can send `x-forwarded-for`. That is for step 6, and it is not tried.

## The cost and the limits

- The check of the operations still needs the source of the repository. `depthLimit` is exported from `hinojs/graphql`, but the
  cost and the limit of root fields are not.
- Good: a list by cursor and the cost fit well. `{ size: 'first', most: 48, list: 'items' }` was all, and introspection by GraphiQL
  passes a `maxDepth` of 6.

## Smaller things of the second half

- **`betterAuthPlugin()` always adds better-auth's routes.** The store signs in by a mutation, which joins the cart. Somebody who signs in at
  `/api/auth/sign-in/email` keeps the cart of the cookie apart. No option leaves the routes out. This is from reading.
- **`storage({ adapter })` takes no function**, so the folder cannot come from `inject(Env)`. `introspection` and `ui` of `graphql()`
  are the same. The configuration is read before `createApp`, as the tracker does it.
- **`mail()` without `queues()`** stops the boot with `no provider for Queues (needed by Mailer). Add @Injectable() to the class
  Queues, or give a replacement in providers`. That is the wrong advice: the plugin `queues()` is missing.
- **The logger hides a field that is called `password`**, which is right. The password of the seed had to go into the message.
- **A regression: a package that uses `defineDatabase()` cannot be built with `declaration: true`.** `tsc` says `TS2883: The inferred type
  of '{ Database, Repository }' cannot be named without a reference to 'ColumnOf' from '../node_modules/hinojs/dist/drizzle/types.js'`,
  and the same for `Key` and `NumberColumnOf`. With 0.53.2 the same file of the tracker is built. In 0.55.0 these types are in a file
  of their own, which no entry of the package exports. `docs/web-frameworks.md` has the API as such a package, so the tracker stops
  building when it moves to 0.55.0. `src/database.ts` writes the type out for now.
