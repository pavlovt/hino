# Performance

Hino does its work when the app boots. Per request it adds one closure and one small object,
the handler's input, on top of Hono.

## Measured

`pnpm bench` sends requests in-process, without a network, to a Hino app and to a plain
Hono app that does the same work by hand. Hino 0.56.1, Hono 5, Node 26, 40,000 requests a round,
median of 9 rounds, the middle one of three runs on 2026-12-27:

| Route | plain Hono | Hino | Hino / plain |
|---|---:|---:|---:|
| GET, no schema | 498,988 req/s | 452,580 req/s | 90.7% |
| POST, validated JSON body | 192,288 req/s | 162,401 req/s | 84.5% |
| GET, guarded | 316,950 req/s | 338,089 req/s | 106.7% |

The guarded route is no slower than plain Hono: a Hino guard runs inside the route's one
handler, where plain Hono needs a second middleware layer.

These numbers measure the framework alone. Behind a real network and a database most of the
difference is lost in the rest of the work: see [two applications](#two-applications) below.

`pnpm bench` also sends a POST whose body has no `Content-Length`. In-process, where the body
limit costs a stream around the body, Hino gets about 42% of the requests per second of plain
Hono, which applies no limit. Over HTTP on Node the limit is counted where the server receives
the body: there a body without a length took 100% to 108% of the CPU time of the same request
with one (`pnpm exec tsx bench/body-limit.ts`).

Answers that are errors cost more, next to a Hono route that answers with a short JSON object: Hino
makes a problem document, and goes through what an application can hook into on the way. The logger
is off here.

| Route | plain Hono | Hino | Hino / plain |
|---|---:|---:|---:|
| GET, no route (404) | 451,428 req/s | 396,678 req/s | 87.9% |
| GET, thrown 409 | 299,041 req/s | 165,129 req/s | 55.2% |
| GET, error (500) | 300,582 req/s | 181,071 req/s | 60.2% |
| POST, invalid body (400) | 133,075 req/s | 89,213 req/s | 67.0% |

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
| `onRequestEnd` | one lookup, which finds nothing for a request without request-scoped providers, and one note that it has ended; one promise continuation when the route or the app has middleware |
| A middleware class | one method call more than a middleware function |
| `mapError` | nothing until an error is thrown |
| `@Sse()` | nothing on other routes; on its own route, one abort controller and the stream |
| App-level `middleware` | Hono's middleware dispatch for every route |
| `accessLog` | one middleware for every request, and the log line |
| `bodyLimit`, `@BodyLimit()` | one look at `Content-Length`, on the routes that take a body. A body without one is counted while it is read. On Node this is done where the server receives it, and costs little. On other runtimes, and for a request made in-process, it costs a stream around the body and about half of the requests per second of a route that does nothing else. Over HTTP/1 a request without a body costs nothing. `false` removes both |
| [`otel()`](opentelemetry.md) | one middleware for every request, and the span and the measurement of the SDK; without the plugin nothing |
| Header or media-type versioning | reading the version once for each handler of the routes that share the path |

## Two applications

Hino 0.48.0 was also measured over HTTP on two whole applications, with their databases. The
machine had an Intel Core i5-14500 (20 logical processors), 64 GB of memory, Windows 11 and Node
26.15.1. The server, its databases and the load generator all ran on it. Each number is the median
of 5 rounds of 10 seconds, with as many requests as the server takes.

### An orders API

[`examples/orders`](https://github.com/pavlovt/hino/tree/main/examples/orders): four routes for
products and orders, with JWT sign-in, a rate limit, a cache, an outbox and a queue, over
`hinojs/drizzle`. The data was 100,000 orders of 1 to 5 lines, 10,000 customers and 1,000
products. Hono 5.0.4, `@hono/node-server` 2.1.13, Drizzle 1.0.0-rc.6, `pg` 8.23.1, Zod 4.6.7,
BullMQ 6.9.0, PostgreSQL 17.12 and Redis 7.4.12 in Docker, 64 connections.
[The benchmark](https://github.com/pavlovt/hino/tree/main/bench/orders) starts both and needs
Docker:

```powershell
pnpm bench:orders --size 100000
```

| Request | What it does | req/s | p50 ms | p99 ms | CPU ms | SQL statements |
|---|---|---:|---:|---:|---:|---:|
| `product` | a product from the cache | 16,386 ±4% | 3.80 | 5.94 | 0.064 | 0 |
| `list` | a page of the caller's orders | 3,953 ±4% | 15.73 | 22.57 | 0.287 | 1 |
| `list-filtered` | the same with filters | 4,474 ±4% | 14.08 | 19.24 | 0.245 | 1 |
| `list-deep` | a page far down the list | 3,719 ±4% | 16.92 | 23.07 | 0.295 | 1 |
| `show` | an order with its lines, varies | 3,928 ±11% | 15.92 | 21.53 | 0.282 | 1 |
| `place` | a new order, varies | 1,564 ±19% | 40.09 | 50.31 | 0.863 | 6 |
| `mixed` | all of them, 80% reads | 3,108 ±2% | 25.40 | 42.05 | 0.378 | |

`±` is half of the distance from the lowest round to the highest, in requests per second. `place`
and `show` vary more than the rest: compare them only with a large margin. The 6 statements of
`place` are those inside the request, `begin` and `commit` among them; with the outbox and the job
it is 7.06. [A test of the example](https://github.com/pavlovt/hino/blob/main/examples/orders/app.test.ts)
fails when a request sends another number of statements, which is the same on every machine.

### Brace CMS

[Brace CMS](https://github.com/pavlovt/brace-cms) is a content management system whose API has 171
routes in about 22,000 lines. It uses Hino's core over its own layer on `node:sqlite` (SQLite
3.54.1), not `hinojs/drizzle`, the outbox or the queues. The data was 10,000 or 100,000 posts in
three languages, with their authors, topics, media records, audit log and more. Three variants
ran:

- plain Hono: the CMS before it moved to Hino (commit `c7331b2`, which also has an older
  `brace-auth`, 0.2.0 instead of 0.6.0). It got only the requests whose code and statements are
  the same;
- Hino 0.29.0 and Hino 0.48.0: the same code (commit `bc90a4c`) with each version.

All had Hono 5.0.1, `@hono/node-server` 2.1.11 and Valibot 1.5.0, with 64 connections for 10,000
posts and 32 for 100,000. In the Brace CMS repository:

```powershell
pnpm bench:http -- --fresh --size=10000
pnpm bench:http -- --fresh --size=100000 --connections=32
```

The benchmark takes plain Hono from the local branch `main`, which has Hino now. To compare with
plain Hono again, in a clone of its own check out `bc90a4c` and point `main` at `c7331b2`.

Requests per second:

| Request | 10,000: plain Hono | 10,000: Hino 0.29.0 | 10,000: Hino 0.48.0 | 100,000: Hino 0.29.0 | 100,000: Hino 0.48.0 |
|---|---:|---:|---:|---:|---:|
| locales | 28,507 | 29,274 | 27,419 | 29,387 | 28,670 |
| read one | 12,955 | 12,018 | 11,554 | 10,108 | 9,600 |
| read one, depth 2 | 868 | 865 | 856 | 134 | 134 |
| list | 1,433 | 1,394 | 1,389 | 93 | 93 |
| list, no total | 2,288 | 2,290 | 2,244 | 2,368 | 2,385 |
| list, in Bulgarian | varies | varies | varies | 2,160 | 2,140 |
| list, depth 2 | 535 | 542 | 540 | 131 | 131 |
| list, sorted by an index | varies | varies | varies | 2,107 | 2,057 |
| list, filter by an index | varies | varies | varies | 1,484 | 1,456 |
| list, posts of an author | 103 | 102 | 103 | 28 | 28 |
| list, page 50 | 436 | 443 | 442 | varies | varies |
| list, after a cursor | – | 1,686 | 1,635 | 1,666 | 1,624 |
| search | 28 | 28 | 28 | varies | varies |
| media library | 4,059 | 4,021 | 3,926 | varies | varies |
| versions | 9,574 | 9,191 | 8,893 | 8,817 | 8,648 |
| where an author is used | 183 | 183 | 185 | 55 | 53 |
| create | 635 | 623 | 609 | varies | varies |
| publish | – | varies | varies | 479 | 490 |
| who am I | – | varies | varies | 15,252 | 14,714 |
| dashboard | – | varies | varies | 756 | 773 |
| drafts in the admin | – | 1,633 | 1,564 | 222 | 224 |
| audit log | – | varies | varies | 4,639 | 4,638 |
| trash | – | varies | varies | 181 | 184 |
| webhook deliveries | – | varies | varies | 2,257 | 2,342 |
| automations | – | varies | varies | 3,424 | 3,316 |

"–" was not measured. "varies" stands where the spread (`±`, as above) of some variant was 15% or
more; for the numbers shown it was 12% or less. `patch` and the mixed load varied that much at
both sizes and are not listed.

- Between Hino 0.29.0 and 0.48.0 the benchmark found no difference in requests per second that
  is larger than the spread.
- Against plain Hono at 10,000 posts it found two: `read one` (plain Hono 12% more requests per
  second than Hino 0.48.0) and `versions` (8% more). These are requests with little work of their
  own.
- The slow requests are as slow on plain Hono: the time goes to the CMS's own queries.

`read one` with Hino 0.48.0 used 7% to 8% more CPU per request than with 0.29.0:

| CPU ms per `read one` | plain Hono | Hino 0.29.0 | Hino 0.48.0 |
|---|---:|---:|---:|
| 10,000 posts | 0.080 | 0.087 | 0.094 |
| 100,000 posts | – | 0.100 | 0.107 |

## The outbox

`bench/database/outbox.ts` measures the [outbox](outbox.md) on PostgreSQL, without HTTP, with a
queue that answers at once, so Redis is not in it. It needs `POSTGRES_URL`:

```powershell
pnpm exec tsx bench/database/outbox.ts
```

From the commit to the queue took 0.83 ms at the median and 1.00 ms at p95, and a transaction with
one message was 5.0 statements, `begin` and `commit` among them. With 20,000 messages waiting, and
the relays in one process:

| Relays | Messages per second | Statements per message | Sent twice |
|---:|---:|---:|---:|
| 1 | 38,922 | 0.02 | 0 |
| 2 | 75,146 | 0.02 | 0 |
| 4 | 123,168 | 0.02 | 0 |

## What these numbers do not show

- Another machine or system. All of it is one Windows computer, with the load generator beside the
  server, so compare only runs made on the same machine.
- Latency at a given rate. The connections send as fast as they are answered, so the times are
  mostly waiting in line.
- The orders API against anything: it was measured with Hino 0.48.0 alone. Its databases kept
  their data in memory, so a commit waited for no disk, and writes are slower in production.
- Plain Hono at 100,000 posts. The third variant of that run turned out to be the same code as the
  Hino 0.48.0 one. It still came out 5% lower in `list, no total`, so a difference of that size
  can be noise.
