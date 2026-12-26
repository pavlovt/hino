# Performance

Hino does its work when the app boots. Per request it adds one closure and one small object,
the handler's input, on top of Hono.

## Measured

`pnpm bench` sends requests in-process, without a network, to a Hino app and to a plain
Hono app that does the same work by hand. Hino 0.22, Hono 5, Node 26, 40,000 requests a round,
median of 9 rounds:

| Route | plain Hono | Hino | Hino / plain |
|---|---:|---:|---:|
| GET, no schema | 533,188 req/s | 496,435 req/s | 93.1% |
| POST, validated JSON body | 205,871 req/s | 187,520 req/s | 91.1% |
| GET, guarded | 350,156 req/s | 377,862 req/s | 107.9% |

The guarded route is no slower than plain Hono: a Hino guard runs inside the route's one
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
| `onRequestEnd` | one lookup, which finds nothing for a request without request-scoped providers; one promise continuation when the route or the app has middleware |
| A middleware class | one method call more than a middleware function |
| `mapError` | nothing until an error is thrown |
| `@Sse()` | nothing on other routes; on its own route, one abort controller and the stream |
| App-level `middleware` | Hono's middleware dispatch for every route |
| `accessLog` | one middleware for every request, and the log line |
| `bodyLimit`, `@BodyLimit()` | one look at `Content-Length`, on the routes that take a body. A body without one is counted while it is read. On Node this is done where the server receives it, and costs little. On other runtimes, and for a request made in-process, it costs a stream around the body and about half of the requests per second of a route that does nothing else. Over HTTP/1 a request without a body costs nothing. `false` removes both |
| [`otel()`](opentelemetry.md) | one middleware for every request, and the span and the measurement of the SDK; without the plugin nothing |
| Header or media-type versioning | reading the version once for each handler of the routes that share the path |
