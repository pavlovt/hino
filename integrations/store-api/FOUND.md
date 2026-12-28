# What Hino made hard

A list for step 8 of M49: what was hard, what a guide did not say, and what an error looked like. The first half of
step 5 (the database and the services) wrote the sections up to "Smaller things", with `hinojs` 0.53.2. The second half
(the resolvers and the app) wrote the rest, with 0.55.0. Each of its items was tried, unless it says that it was read.

The store is now on 0.59.0, which did the wishes 20 to 25. Under [Wishes](#wishes) each says what the store does with
it. The sections after that say how the code was before.

## Triage

Step 8 of M49. Each item was tried against the source of 0.55.0 with a small script, unless its entry says otherwise. A
**bug** is where Hino does something plainly wrong. **Guide** means that it works, but no guide says how. A **wish** works as
designed, and the store wanted more. The items below that start with "Good" are not counted.

2 bugs, 17 guide gaps, 7 wishes, 4 withdrawn.

| # | Title | What | How much it matters |
|---|---|---|---|
| 1 | `defineDatabase()` cannot be built with `declaration: true` | bug | stops them |
| 2 | `mail()` without `queues()` gives the wrong advice | bug | small surprise |
| 3 | A loader keeps its rows between two mutations | guide | costs an hour: the answer is wrong, without an error |
| 4 | A field guard sees the caller of before, also after a sign-out | guide | costs an hour |
| 5 | With `app.fetch(request)` nobody has an address | guide | costs an hour: all visitors share one limit |
| 6 | `auth.api` passes better-auth's rate limit, and how to count tries | guide | costs an hour, and leaves sign-in open to guessing |
| 7 | `subscriptions.caller` on a `@Public()` field | guide | costs an hour |
| 8 | A scalar of your own, and the trap with `parseValue` | guide | costs an hour: bad values reach the resolver |
| 9 | A union or an interface needs `__typename` | guide | costs an hour |
| 10 | A cookie that the first mutation sets is not there for the second | guide | costs an hour |
| 11 | Sign-in from a resolver: how to send the cookies | guide | costs an hour |
| 12 | A cursor of your own, for an order that is no column | guide | costs an hour |
| 13 | A loader for a field with arguments | guide | costs an hour |
| 14 | A cursor does not know its direction | guide | small surprise |
| 15 | `Env` in `overrides` gets no defaults | guide | small surprise |
| 16 | `mapError` does not run for a service that a test calls | guide | small surprise |
| 17 | The names of a repository are taken | guide | small surprise |
| 18 | How to leave out better-auth's sign-in route | guide | small surprise |
| 19 | `storage()` with a folder from `Env` | guide | small surprise |
| 20 | `paginate()`: an expression, `limit: 0`, a late `total` | wish, done in 0.59.0 | costs an hour |
| 21 | A function that checks a value with a schema outside of a route | wish, done in 0.59.0 | small surprise |
| 22 | A function that says what an operation costs | wish, done in 0.59.0 | small surprise |
| 23 | An option `scalars` of `graphql()` | wish, done in 0.59.0 | small surprise |
| 24 | A loader from a function | wish, done in 0.59.0 | small surprise |
| 25 | A logger for `memoryDatabase()` | wish, done in 0.59.0 | small surprise |
| 26 | One refusal is an error for each row | wish | small surprise |
| 27 | An ordinary error in `parseValue` gives no reason | withdrawn | |
| 28 | The warning about `disconnect()` at each start | withdrawn | |
| 29 | A sign-in from another origin without a cookie | withdrawn | |
| 30 | The logger hides `password` | withdrawn | |

### Bugs

**1. `defineDatabase()` cannot be built with `declaration: true`.** The same small file was built by `tsc` 7.1.2 against the
declarations of three versions:

```text
v0.53.2  no error
v0.54.0  TS2883 for 'ColumnOf' and 'NumberColumnOf' from dist/drizzle/types.js
v0.55.0  the same
v0.55.0, with the types exported from the entry: no error
```

- It came with **0.54.0**, not with 0.55.0. Commit `5db0578` moved the types from `src/drizzle/index.ts` to `types.ts`.
  `hinojs/drizzle/sqlite` has the same error.
- A second, older case: when no file of the program imports `hinojs` itself, all versions, 0.53.2 too, give `TS2883` for `Class`
  from `dist/metadata.js`.
- **Fix:** export the types `ColumnOf`, `Key` and `NumberColumnOf` from `src/drizzle/index.ts` and `src/drizzle/sqlite.ts`. This was
  tried on the built declarations and is enough for the first case. For the second, export `Class` there too (not tried). A test should
  build a package with `declaration: true`.

**2. `mail()` without `queues()` gives the wrong advice.**

```text
plugins: [mail(...)]            no provider for Queues (needed by Mailer). Add @Injectable() to the class Queues, or give a replacement [...]
plugins: [queues(), mail(...)]  boots
```

`Queues` is a class of Hino, so nobody can add a decorator to it. `docs/mail.md` does say that `mail()` needs the plugin.
**Fix:** in `src/mail/index.ts`, look for `Queues` at the boot and say "add `queues()` of `hinojs/queue` to `plugins`".

### Gaps in a guide

**3. A loader keeps its rows between two mutations.** The price is 1, and `raise` adds 1 and reads it through a loader:

```text
mutation { a: raise b: raise }  =>  {"a":2,"b":2}        right is 2 and 3
the same, with renewRequest(c) before each read  =>  {"a":2,"b":3}
```

It is no bug by the rule above: `docs/batching.md` says that the rows stay until the request ends, and to call `clear(key)` after a write.
**Fix:** say it in `docs/batching.md`, "In GraphQL", and in `docs/graphql.md`, "Resolver classes". Better, do it in Hino: `src/graphql/`
calls `renewRequest(c)` of `src/http/request-scope.ts` before each field of `Mutation`, as a subscription does between two events.

**4. A field guard sees the caller of before.** With `SignedIn` in `fieldGuards`, and `signIn` and `signOut` open:

```text
mutation { signIn checkout }                 checkout: UNAUTHENTICATED
mutation { signOut checkout }  cookie: bob   checkout: "order of bob"
```

- The original item says that this is on the safe side. That is true for a sign-in, and **not for a sign-out**: the field after it still runs
  for the old caller.
- The cause is not only that `Auth` asks once. Here it was asked for the first time after `signIn`, and it read the cookie of the request,
  which is the old one. When the authenticator could see the new session, `signIn checkout` passed, but not after a guard had asked before.
- **Fix:** a point in `docs/graphql.md`, "Guards on a field": who the caller is does not change within one operation.

**5. With `app.fetch(request)` nobody has an address.**

```text
clientAddress(c)                                  undefined
the same, trustProxy: 1 and x-forwarded-for       203.0.113.9
rateLimit, limit 2, three visitors                200 200 429, and one warning
subscriptions, maxPerCaller 2, three visitors     200 200 429, and no warning
the same, trustProxy: 1                           200 200 200
```

- "Nothing warns" is wrong for `rateLimit()`: it logs `The rate limit cannot tell clients apart`. It is right for subscriptions and for code
  of your own that calls `clientAddress()`.
- `trustProxy: 1` with the header works, which the original item had not tried. This was with a `Request` alone, not in SvelteKit.
- **Fix:** a part in `docs/web-frameworks.md`, "Things to know", and a line in `docs/sveltekit.md`, "The route": set `x-forwarded-for` to
  the address that the framework knows, replace what the visitor sent, and give `trustProxy: 1`. `callerOf` in
  `src/graphql/subscriptions.ts` should warn once, as the rate limit does.

**6. `auth.api` passes better-auth's rate limit.** Six wrong sign-ins, with `rateLimit: { enabled: true }`:

```text
auth.api.signInEmail()    401 401 401 401 401 401
better-auth's own route   401 401 401 429 429 429
memoryStore().hit('signin:ada', 60_000, 2), three times    count 1, 2, 3
```

**Fix:** a point in `docs/better-auth.md`, "The rate limit", that a call of `auth.api` is not counted. In `docs/rate-limiting.md` a short
example that counts with `store.hit(key, window, limit)` in a service, and a link to it from "count the tries in the resolver" in
`docs/graphql.md`, "Many operations in one request".

**7. `subscriptions.caller` on a `@Public()` field.** The user is signed in, but no guard has run:

```text
caller: (c) => User.get(c), as in the guide   Internal error. Log: the request value "user" was read before it was set [...]
caller: (c) => User.find(c)                   the stream opens, and caller gives undefined
the same on a field with a guard              caller gives "ada"
```

So the line of the guide does more than count nobody: it ends the subscription. The log says why, and names `find()`.
**Fix:** in `docs/graphql.md`, "Who may listen, and for how long", in the row `caller`: on an open field no guard has set the caller. Use
`inject(Auth).find(c, Caller)`, or `find()` where an unknown caller is right.

**8. A scalar of your own, and the trap with `parseValue`.** A scalar of `buildSchema` got `parseValue` by `Object.assign`:

```text
cents(m: $m), m = "x"                          422, "cents is a number"
cents(m: "x")                                  200, the resolver got the text x
new GraphQLScalarType({ name, parseValue })    a value in the query is checked too
```

It is how `graphql` works and not Hino: the constructor makes `parseLiteral` from `parseValue`, and `Object.assign` comes after that.
**Fix:** a part "A scalar of your own" in `docs/graphql.md`, after "Errors", that sets all three functions.

**9. A union or an interface needs `__typename`.**

```text
pet: () => ({ name: 'Rex' })                      Internal error. Log: Abstract type "Pet" must resolve to an Object type [...]
pet: () => ({ __typename: 'Dog', name: 'Rex' })   {"name":"Rex"}
```

**Fix:** one sentence with an example in `docs/graphql.md`, "Resolver classes", at "For an interface or a union". The line in the log could also
name `__typename`.

**10. A cookie that the first mutation sets is not there for the second.**

```text
mutation { a: setIt b: setIt }   {"a":"none","b":"none"}, and two set-cookie headers
```

A request keeps the cookies it came with, as in any handler. **Fix:** a part "Several mutations in one operation" in `docs/graphql.md`,
which can hold items 3, 4 and 10: keep what has changed in a key of `createContextKey`, and read that first.

**11. Sign-in from a resolver.** `returnHeaders: true` and `c.header('set-cookie', value, { append: true })` sent the cookie
`better-auth.session_token`. This run was from a controller; the store did the same from a resolver. **Fix:** add this example to
`docs/better-auth.md`, "Calling better-auth's endpoints".

**12. A cursor of your own.** `paginate({ orderBy: 'length(note)' })` throws `orders has no column length(note)`, which is clear. No guide says what
to do then. **Fix:** a part after "Pages" in `docs/repositories.md`, with the condition `(expression, id) > (value, id)`, and a warning
that PostgreSQL keeps microseconds and a `Date` milliseconds. Hino's own cursor uses the text of the database for that.

**13. A loader for a field with arguments.** Not run: `docs/batching.md` has one sentence on a key of two parts, and no example that groups by the
arguments. **Fix:** an example in `docs/batching.md`, "In GraphQL", like `CategoryPageLoader` in `src/rows.ts` of the store.

**14. A cursor does not know its direction.** Six rows, two on a page. The cursor is from the first page of `desc`, which had 6 and 5:

```text
used with desc                 4, 3
used with asc                  6
used with asc, with a secret   6
```

It is no bug: `docs/repositories.md` says that a cursor belongs to one `orderBy`, and that a signature is for the table and `orderBy`.
**Fix:** say in "Pages" that the direction is not in it, so a client that changes the direction starts without a cursor. Or add the direction
to `scope` in `src/drizzle/core.ts`. That refuses every signed cursor made before.

**15. `Env` in `overrides` gets no defaults.**

```text
overrides: [{ provide: Env, useValue: { URL: 'x' } }]    DELAY is undefined
parseConfig(schema, { source: { URL: 'x' } })            {"URL":"x","DELAY":500}
```

**Fix:** use `useValue: parseConfig(schema, { source })` in `docs/configuration.md`, "In tests".

**16. `mapError` does not run for a service that a test calls.** The second insert of one key threw `DrizzleQueryError`, and
`databaseErrors()(error)` made a `ConflictException` of it. This is right, since a mapper belongs to a request. **Fix:** a sentence in
`docs/testing.md`, "One service".

**17. The names of a repository are taken.** `private count(key, limit)` gives `TS2416`. That is TypeScript's rule for a subclass. **Fix:** a sentence
in `docs/repositories.md`, where it says which names stay free: the names in the table are taken, also for a private method.

**18. How to leave out better-auth's sign-in route.** The original item says that no option does it. better-auth has one:

```text
disabledPaths: ['/sign-in/email']    the route: 404. auth.api.signInEmail(): works, and sends the cookie
```

**Fix:** a sentence in `docs/better-auth.md`, "better-auth's routes".

**19. `storage()` with a folder from `Env`.** A function as `adapter` fails with `put is not a function`. Without the plugin it works:

```text
providers: [{ provide: Storage, useFactory: () => new Storage(diskStorage(inject(Env).DIR)) }]
```

The run had `memoryStorage()` in the place of `diskStorage()`. **Fix:** show this in `docs/storage.md`. `introspection` and `ui` of `graphql()` take
no function either; the guide shows them with a configuration that is read before, which is enough.

### Wishes

- **20. `paginate()`.** `limit: 0` throws `limit is a whole number from 1`, and an expression throws as in item 12. `total` is a boolean. **Fix:** in
  `src/drizzle/core.ts`, let `total` be a function that counts when it is called, and `orderBy` an SQL expression. Item 12 helps without it.
  - **Done in 0.59.0. Used for the reviews only.** `ReviewService.ofProduct()` is one `paginate()` with `total: 'lazy'`.
    Its cursor has another text, and a wrong one has the message of Hino. The other lists stay by hand, in
    `src/page.ts`:
    - The catalogue and the stock list of the admin show sums of the variants and the reviews. `paginate()` returns
      rows of one table and takes no other fields and no join, so a second query would read the cards, and the sums
      would be written twice, once for the order.
    - `Category.products` reads a page of many categories in one query, which `paginate()` cannot do. It has to
      share its cursor with `Query.products`.
    - The orders are read with their items, events, payments and customer. `paginate()` takes no `with`. A customer
      sees them the newest first and an admin the oldest first, and the cursor of one has to be refused by the
      other. The direction is not in the cursor of `paginate()`.
- **21. A check outside of a route.** Hino exports `ValidationException`, a `400`, and no function that checks a value. **Fix:** export
  one from `hinojs` that takes a schema and a value and throws the exception, with the status as an option.
  - **Done in 0.59.0. Not used.** `checkValue()` puts the list in `extensions.errors` with the message "Request
    validation failed", and has no option for another message. The store has `extensions.issues` with its own
    message, which the pages show, also for checks that no schema makes. `check()` in `src/errors.ts` has three
    lines, and to turn the exception of `checkValue()` into the store's would take more.
- **22. What an operation costs.** `hinojs/graphql` exports `depthLimit`, and nothing of the cost or of the limit of root fields. **Fix:** export a
  function from `src/graphql/cost.ts` that takes the schema, the query, the variables and the option `cost`. The error about two copies of
  `graphql` was not tried again; it comes from this.
  - **Done in 0.59.0. Used.** `scripts/check-operations.ts` calls `graphqlCost()` with the options of the app. It no
    longer imports the source of the repository, and the type check covers it. It prints the same numbers as before.
- **23. `scalars` of `graphql()`.** **Fix:** an option in `src/graphql/index.ts` that sets the functions, and makes `parseLiteral` from
  `parseValue` when it is missing. It would end item 8.
  - **Done in 0.59.0. Used.** `src/scalars.ts` has no function that changes the schema, and `DateTime` no
    `parseLiteral`. `Money` keeps its own, so that `12.0` in the text of a query is still refused.
- **24. A loader from a function.** Not run. **Fix:** a function in `src/loader/index.ts` that makes the class from a `load`.
  - **Done in 0.59.0. Used.** All seven loaders in `src/rows.ts` are `defineLoader()`. The one of
    `Category.products` takes an object as its key, with the option `key`. Each has a `name`, since a function
    that is written in the call has none.
- **25. A logger for `memoryDatabase()`.** The guide says it: "`memoryDatabase()` makes its own connection, so tests log no queries". **Fix:** an option
  `logger` in `src/drizzle/index.ts`, and a test that counts queries in `docs/batching.md`.
  - **Done in 0.59.0. Used.** `test/setup.ts` collects the queries, and `test/operations.test.ts` counts them. The
    counts are the same as with the driver watched: 5 and 8.
- **26. One refusal is an error for each row.** Three rows gave three times `FORBIDDEN`, with the paths `rows.0.secret` to `rows.2.secret`, and the
  guard ran once. GraphQL gives each failed field an error with its path. **Fix:** a sentence in `docs/graphql.md`, "Guards on a field".

### Withdrawn

- **27. An ordinary error in `parseValue` gives no reason.** True, and the guide says so in "Errors": the message is only in the log. The run had
  the `422` for the client and the reason in a `warn`.
- **28. The warning about `disconnect()`.** Its last sentence says what turns it off: `transport: memoryTransport()`. With it there was no warning.
- **29. A sign-in from another origin.** The item itself says that it needs no change. Not run.
- **30. The logger hides `password`.** `docs/lifecycle.md`, "Secrets", says so, and the item calls it right. Not run.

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
