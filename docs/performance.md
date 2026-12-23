# Performance

Hino does its work when the app boots. Per request it adds one closure on top of Hono.

## Measured

`pnpm bench` sends requests in-process, without a network, to a Hino app and to a plain
Hono app that does the same work by hand. Node 26, 40,000 requests a round, median of 9
rounds:

| Route | plain Hono | Hino | Hino / plain |
|---|---:|---:|---:|
| GET, no schema | 512,271 req/s | 494,068 req/s | 96.4% |
| POST, validated JSON body | 209,767 req/s | 194,949 req/s | 92.9% |
| GET, guarded | 353,872 req/s | 366,753 req/s | 103.6% |

The guarded route is within noise of plain Hono: a Hino guard runs inside the route's one
handler, where plain Hono needs a second middleware layer.

These numbers measure the framework alone. Behind a real network and a database the
difference disappears.

## Why it is cheap

- **No scanning, no reflection.** Controllers are listed, and their decorators are read
  once into a route table.
- **Singletons are built at boot.** Nothing is resolved per request unless a provider is
  request-scoped.
- **Each route is assembled once.** Guards, validation and response filtering are only
  part of a route's handler when that route uses them. A route with none of them is
  `(c) => respond(c, controller.method(input, c))`.
- **Input is lazy.** `input.query` is not parsed until a handler reads it, and the body is
  not read without a body schema.

## What does cost something

| Feature | Cost per request |
|---|---|
| Request schemas | the schema library's validation |
| `response` schema | one more validation; `validateResponses: false` removes it |
| Guards | one small object, and the guards' own work |
| `Scope.REQUEST` providers | one object each, when used |
| App-level `middleware` | Hono's middleware dispatch for every route |
