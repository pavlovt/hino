# What Hino made hard

A list for step 8 of M49: what was hard, what a guide did not say, and what an error looked like. The first half of
step 5 (the database and the services) wrote it, with `hinojs` 0.53.2.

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
