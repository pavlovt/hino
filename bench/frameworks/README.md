# The same application on Hino and on other frameworks

One application, written once for each framework, and one set of contract tests that every version has to pass
before it is measured. CI runs the tests of every variant, in the job `frameworks`.

```powershell
pnpm bench:frameworks --check
```

That packs Hino from this repository, installs the pinned packages of this folder, compiles every variant, starts
each in a process of its own and checks its answers. It needs an installed repository and `tar`. The exit code is 1
when something is wrong.

| Option          |                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------ |
| `--only a,b`    | some variants                                                                              |
| `--no-database` | without the requests that need PostgreSQL                                                  |
| `--no-setup`    | neither pack nor install. After a change in `src/` leave it out, or the old Hino is tested |

**The database.** With `POSTGRES_URL` set the tests use that server: they **drop and make the database
`hino_bench_orders`**, like `pnpm bench:orders`, and touch nothing else. Without it they start PostgreSQL 17 in
Docker, `hino-m41-pg` on port 56801 with its data in memory, and remove it at the end. With neither they say so and
check the rest.

## The variants

| Folder                                                                            |                                                                                                                          | Groups      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `hino`, `hono`, `express`, `fastify`, `nest-node`, `nest-fastify`, `nest-express` | the main table: Zod everywhere. Of the three of Nest, `nest-node` is what Nest recommends and `nest-express` its default | bare, equal |
| `fastify-schema`                                                                  | the second table: JSON Schema with Ajv, and a schema for each answer, from which Fastify makes a serializer              | equal       |
| `nest-node-class`, `nest-fastify-class`, `nest-express-class`                     | the second table: `class-validator` and `ValidationPipe`                                                                 | equal       |
| `hono-length`, `hono-fast`                                                        | Hono with another body limit, and with that and synchronous Zod: see [Hono](#hono)                                       | equal       |
| `express-no-etag`                                                                 | Express without its ETag, for the requests without input: see [Express](#express)                                        | equal       |

`nest/` is what the variants of Nest share, and no variant. Hino and Hono are in the second table as they are: Zod is
their usual way.

`variant.json` has the label, the `table` (`main`, `usual`, or `part` of one) and the `packages` whose size counts. `requests`
are the topics to measure (all without it), `without` the requests that the framework has no documented way
for, and `ownSchemas` says that the messages are not those of Zod. The tests check all requests of every variant, also
those that are not measured. `notes` are what a reader has to know about the numbers: the page shows them under the tables
of their requests. `short` and `order` are for the columns, and `recommended` puts a star at the way that the
framework itself recommends.

## The two groups

A process serves one group, `BENCH_GROUP`, and loads only the code of that one.

**bare** is the framework with nothing added. Its requests: plain text, small JSON, a path parameter, the last of 200
routes, a 404, a JSON body of some bytes and one of 100 KB, 1,000 rows as JSON, a stream, and 5 middleware.

- A body is read as JSON and not validated.
- The 404 is the framework's own, so only its status is in the contract.
- Not in it: a thrown error, because most frameworks write one to the console, and that would be measured. And what
  is no part of a framework: validation, a guard, the database, files, events.

**equal** (equal work) has all of the application. In every variant:

| Part       |                                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation | the Zod schemas of `shared/schemas.ts` for query, path and body. Answers are neither checked nor filtered                                            |
| Guard      | `callerOf()` of `shared/caller.ts` (`jose`, HS256), in the framework's kind of guard. It runs before the validation. A public route reads no token   |
| Errors     | problem documents (RFC 9457) as `shared/errors.ts` makes them, also for a 404 of an unknown path, a 413 and an unknown error, whose text is not sent |
| Body limit | 1 MiB, and 11 MiB for the upload                                                                                                                     |
| Log        | none: no access log, and no line for an error                                                                                                        |
| Database   | the SQL of `shared/shop.ts`, `pg`, a pool of 10, no cache                                                                                            |

Its requests are the ones of bare, and: a query and a small body validated, a body of 100 KB, an invalid body (400), a
guard, a thrown error (500), six kinds of database requests, an upload of 10 MB, and events to 1,000 clients. The
upload is two requests, since they are two designs: `upload` holds the file in memory, `upload-stream` reads it as it
comes.

`contract/requests.ts` and `contract/database.ts` have every request with its exact answer.

## The rules

- **A difference must come from the framework.** What is not the framework is in `shared/`, and a variant does not write
  it again: data, schemas, SQL, the token check, the text of errors.
- **As its documentation says.** Each variant is built the way the framework's own documentation recommends, with its
  usual packages, and is not tuned beyond that. This holds for Hino too. Where the documentation leaves a choice, say in
  a comment why.
- **Defaults stay**, also where they cost something, such as the `ETag` that Express makes. What the contract compares:
  status, media type, body, `Content-Length` or its absence in a stream, `WWW-Authenticate`. Other headers are free.
- The same routes, the 200 resource routes last, in the order of `RESOURCES` and `RESOURCE_ROUTES`: a router that
  looks through a list then pays for them in `last-route` and nowhere else.
- `NODE_ENV=production`, one process, compiled JavaScript, no loader.
- Versions are exact in `package.json` and pinned in the lockfile. A version has to be a day old
  (`minimumReleaseAge`). Never go around that: take the version before it.

## What the tests cannot see

A review has to look for these, in favour of a framework and against it:

- an answer that is made before it is asked for, such as the 1,000 rows as finished text,
- a stream that is put together first and then sent in pieces,
- five middleware that are one, or a file that is held in memory in `upload-stream`,
- settings of the framework or of Node that no documentation recommends.

Beside the answers the tests see: the SQL statements of each request, anything written to the console, a connection
that is closed after an answer, a client of the events that is not released, every guarded route without a token, every
body over the limit, and a wrong value for every schema.

## How each variant is built

Read on 2026-12-26. Where nothing is said, a setting is the default. The pages of Nest were read in the
[repository of its documentation](https://github.com/nestjs/docs.nestjs.com), and are linked as it names them.

**All.** No access log and no log of errors. No compression: the
[performance page of Express](https://expressjs.com/en/advanced/best-practice-performance.html) leaves it to a
proxy on a busy site. `trust proxy` is off everywhere, since nothing is in front.

### Hino

|                           |                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Log                       | `logger: false` ([Lifecycle](../../docs/lifecycle.md))                                                         |
| Guard                     | `auth()` with `SignedIn` for every route, `@Public()` for the open ones ([Authentication](../../docs/auth.md)) |
| `upload`, `upload-stream` | `z.file()` in the `body` schema, and `uploadParts()` ([Uploads](../../docs/uploads.md))                        |
| Errors                    | its own format, and `mapError` for those of the shop ([Errors](../../docs/errors.md))                          |

### Hono

|                 |                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation      | `zValidator()` with its default, `safeParseAsync()` ([Validation](https://hono.dev/docs/guides/validation))                                  |
| Body limit      | `bodyLimit()` ([Body Limit](https://hono.dev/docs/middleware/builtin/body-limit)). Hono has none by default, and every other variant has one |
| `upload`        | the validator `form`, which reads the form into memory as `parseBody()` does ([File Upload](https://hono.dev/examples/file-upload))          |
| `upload-stream` | none: its documentation names `parseBody()` and `formData()`, which read the whole form first ([Request](https://hono.dev/docs/api/request)) |
| Events          | `streamSSE()` ([Streaming](https://hono.dev/docs/helpers/streaming))                                                                         |

Two things that are as documented cost time that no other variant spends, and neither is a part of Hono's core:

- `bodyLimit()` looks at `c.req.raw.body`, and for that the adapter for Node makes a complete `Request`. **`hono-length`** has
  a limit by `Content-Length`, as Hino and the others have.
- `zValidator()` calls `safeParseAsync()`. Zod 4 compiles code for an object, and uses it only when it runs synchronously.
  **`hono-fast`** has the limit of `hono-length`, and gives the validator `safeParse()` with its option
  [`validationFunction`](https://github.com/honojs/middleware/tree/main/packages/zod-validator).

So `hono-length` against `hono` is the cost of the first, and `hono-fast` against `hono-length` that of the second. **What
Hino adds to Hono is counted against `hono-fast`**, with `hono` beside it: against `hono` alone Hino would look better than
it is. `hono-fast` is measured with input, uploads, the database and the mixed load. In all other requests it is the same
code as `hono`.

### Express

|            |                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings   | `x-powered-by` off in equal ([security checklist](https://expressjs.com/en/security)). `etag` stays on, the default: its performance page does not mention it, and it is work that the others do not do |
| Body       | `express.json()` for the application ([Using middleware](https://expressjs.com/en/guide/using-middleware.html)), with 1 MiB in equal                                                                    |
| Validation | Express has none. A middleware for each part calls `safeParse()` and leaves the result in `res.locals`, since `req.query` cannot be set in Express 5                                                    |
| Errors     | an error handler behind all routes ([Error handling](https://expressjs.com/en/guide/error-handling.html))                                                                                               |
| Uploads    | [Multer](https://github.com/expressjs/multer): `memoryStorage()`, and for `upload-stream` a [storage engine](https://github.com/expressjs/multer/blob/main/StorageEngine.md), which gets the stream     |
| Events     | written by hand with `res.write()`: Express has nothing for them                                                                                                                                        |

**`express-no-etag`** has `etag` off. Express, and so Nest on Express, takes a hash (SHA-1) of each answer that it sends as a
whole, also of the 1,000 rows. The page has to say which part of the distance that is.

### Fastify

|            |                                                                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation | [`fastify-type-provider-zod`](https://github.com/turkerdev/fastify-type-provider-zod), a [type provider](https://fastify.dev/docs/latest/Reference/Type-Providers/)                                                                                               |
| Answers    | no schema in `fastify`, because no variant of the main table checks its answers. Its [recommendations](https://fastify.dev/docs/latest/Guides/Recommendations/) name response schemas for speed: `fastify-schema` has them                                        |
| Middleware | five `onRequest` hooks: the same page prefers hooks to middleware                                                                                                                                                                                                 |
| Guard      | an `onRequest` hook in a plugin of its own, so before the body is read ([Hooks](https://fastify.dev/docs/latest/Reference/Hooks/))                                                                                                                                |
| Uploads    | [`@fastify/multipart`](https://github.com/fastify/fastify-multipart): `toBuffer()`, and `file.file` as a stream                                                                                                                                                   |
| Events     | [`@fastify/sse`](https://github.com/fastify/sse), with its heartbeat of 30 seconds                                                                                                                                                                                |
| Ajv        | in `fastify-schema`, the defaults: it converts types, removes unknown fields and stops at the first mistake ([Validation](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/)). So `body-invalid` finds one mistake there, and two elsewhere |

### NestJS

|              |                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Log          | `logger: false`                                                                                                                                                                                                                                                                                                                                                          |
| Validation   | `StandardSchemaValidationPipe` for the application, and `@Body({ schema })` ([Pipes](https://docs.nestjs.com/pipes)). In the class variants `ValidationPipe` with `transform` and `whitelist` ([Validation](https://docs.nestjs.com/application/validation)). Both are extended by a few lines, because their exception does not say which part of the request was wrong |
| Guard        | `APP_GUARD`, with a decorator for the open routes ([Guards](https://docs.nestjs.com/guards)). It runs after the body was read                                                                                                                                                                                                                                            |
| Errors       | one filter for everything ([Exception filters](https://docs.nestjs.com/exception-filters))                                                                                                                                                                                                                                                                               |
| Middleware   | five classes: Nest runs a class that is given five times once                                                                                                                                                                                                                                                                                                            |
| Body limit   | Express: `useBodyParser('json', { limit })` ([Raw body](https://docs.nestjs.com/faq/raw-body)), and `x-powered-by` off as above. Fastify: `bodyLimit` of the adapter                                                                                                                                                                                                     |
| Stream       | the handler returns an async generator ([Streaming responses](https://docs.nestjs.com/http/streaming-responses))                                                                                                                                                                                                                                                         |
| Events       | `@Sse()` with an `Observable`, and `@SseSignal()` for the end ([Server-Sent Events](https://docs.nestjs.com/http/server-sent-events))                                                                                                                                                                                                                                    |
| Uploads      | `FileInterceptor()`. For `upload-stream`, on Fastify `FileStreamInterceptor()`, and on Express the storage engine of Multer ([File upload](https://docs.nestjs.com/http/file-upload))                                                                                                                                                                                    |
| Answers      | plain objects. `ClassSerializerInterceptor` is an option that is off by default, so it is not in the class variants                                                                                                                                                                                                                                                      |
| Node adapter | `new NodeAdapter()` and `useBodyParser('json', { limit })`. Its uploads are Multer's, as on Express ([HTTP adapters](https://docs.nestjs.com/http/performance))                                                                                                                                                                                                          |

**Nest recommends `@nestjs/platform-node` since 12.3** and calls it the fastest of the three
([HTTP adapters](https://docs.nestjs.com/http/performance)). Express is still the default. The page leads with the first and
says that the other is the default. A parameter without a schema, such as the caller, goes past our lines in the two pipes.

## How to add a variant

1. A folder `variants/<name>/` with a `variant.json` (see above) and a `tsconfig.json`, which makes it a variant. That
   one extends `../../tsconfig.json`, writes to `../../.tmp/build/<name>`, and has the compiler options that only this
   framework needs.
2. `main.ts`, as in `variants/hono/`: it gives `run()` the modules of the two groups.
3. `bare.ts` with `start()` and `equal.ts` with `start({ shop, feed })`. Each listens on a free port of `127.0.0.1` and
   returns `{ port, close }`. `run()` does the rest: the choice of the group, the database, the probe.
4. The packages, with exact versions: `pnpm add --save-exact <package>` in this folder, after one run of the setup.
5. `pnpm bench:frameworks --check --only <name>` until it passes.

**NestJS** needs decorators of the old kind with metadata, and Hino the standard ones. So each variant is a
compilation of its own, with its own copy of `shared/` in its output. A class that Nest injects must not be imported
with `import type`, or Nest does not find it; Biome's rule for that is off in the folders `nest*`.

**The events.** `feed.subscribe(signal)` is an async iterable, and `return()` ends it. An event has `id`, `event` and
`data`, which is sent as JSON. The first one comes at once. When a client leaves, end its subscription: the tests wait
until the server has no reader left. Events come only when the measuring process asks: `server.ask('publish')`
returns how many clients got it, `server.ask('readers')` how many there are.

## Measuring

```powershell
pnpm bench:frameworks                    # everything, into bench/results/frameworks/final.json
pnpm bench:frameworks --profile          # after it: CPU profiles, into the same result
pnpm bench:frameworks --report           # tables and charts
```

It tests every variant, puts 100,000 orders into PostgreSQL, looks for the rates of the latencies, and measures. It
says at the beginning when it will be done. **Leave the computer alone for that time**, plugged in and without a sleep
timer. It needs Docker, or `POSTGRES_URL`.

**It does not start when other work takes more than 10% of the computer**, and stores nothing then. While it runs it looks again
before each request and waits until it is quiet, at most 15 minutes. What it saw is stored with each round. `--force` goes on
in spite of it, and the result says that it is none to publish.

**Cores.** The same server takes 13 microseconds for a request on two fast cores, about 20 on two threads of one, and 40 on a
slow one. So the script asks the system for the cores and gives the servers the first two fast ones, and the rest of the
fast ones to the processes that send and to itself: `0xf` and `0xff0` on an i5-14500. `--servers-mask` and
`--generators-mask` choose others, as masks of threads. The masks are in the result, and a run is only continued with the same.
With fewer than four fast cores nothing is set, which is a doubt on a processor with two kinds of cores. **PostgreSQL in Docker
does not follow the masks.**

| Option                                          |                                                                                               |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `--only a,b`, `--groups equal`                  | some variants, one group                                                                      |
| `--requests json,row`                           | some requests. `process` is start and memory, `events` the server-sent events                 |
| `--kinds throughput-64,latency`                 | some ways to measure: `throughput-1`, `-64`, `-256`, `latency`, `upload`, `process`, `events` |
| `--rounds 5`, `--duration 2`                    | how often, and seconds of one measurement                                                     |
| `--size 100000`                                 | orders in the database                                                                        |
| `--name final`                                  | the name of the result                                                                        |
| `--redo`                                        | measure again what the other options choose, and drop what is there                           |
| `--no-check`                                    | without the contract tests before it                                                          |
| `--force`                                       | also when other work takes more than 10% of the computer                                      |
| `--servers-mask 0xf`, `--generators-mask 0xff0` | other cores than the script would choose                                                      |
| `--short`                                       | a tiny run that shows whether everything works. Its numbers say nothing                       |

**Stop and go on.** Each part (group, request, variant, kind) has a file in `bench/results/frameworks/<name>/parts/`, written
after each round. Started again, the script measures what is missing, so more rounds, a new variant or one more
request only add to the result. All parts are joined in `<name>.json` at the end. It refuses to go on when the settings,
the machine, its cores, Node, the database or the code are not the same as before; texts, `variant.json` and `report/` may change.

**How a round goes.** Each variant gets a new process, and all processes of a group live through the round. For each
request the variants come right after one another, another one first each time, and every second round goes the other
way round. Each new process first answers the same mix of all requests for 2 seconds: one that is measured with fewer
requests would be colder, and slower. Then it answers each request for a second before that is measured. The load comes from
processes of its own: two for 64 connections and more, or the generator would be the limit for small answers. They connect
first, and send when all are ready.

**When a measurement counts.** No error, the right number of SQL statements, the rate held, the generator not late, and
not both a busy generator and a server with time left. Otherwise it is made again, up to three times, and what was
wrong stays in the result under `discarded`. A server that dies is started again, and its request is measured again. The answers are compared before and after: with the contract, or, for rows
of the large database, with those of the first variant. After writes `reset()` removes the new orders, and after each round a
sum over all rows of all tables has to be what it was at the beginning, or that round is deleted.

**Values.** `rps`; `cpu`, milliseconds of the server's processor for a request; `mean`, and percentiles where one process
sent; `waited`, the time in which a request had something open at the database, which with one connection gives the share
of the database; `peak`, memory. The rate for latencies is half of what the slowest variant of the main table takes with
64 connections, whatever `--only` says. It is found once and kept in `rates.json`.

**Shortened, so that a run fits into an evening.**

- 2 seconds for a measurement and 4 for latencies, not 10: five rounds with new processes say more than one long one.
  The spread shows whether it was enough. Below 500 requests per second a latency takes 10 seconds, or its p99 would be
  a few requests.
- 1 and 256 connections, and latencies, only in the main table of equal work, and only for the requests that
  `load/plan.ts` names: they differ in kind, and the others would repeat them. One connection has all requests with a
  database, for its share of the time.
- The second table and the parts have 64 connections only, and the class variants of Nest only the requests with a
  validated input: the others are the code of the main table. The topics of each are in its `variant.json`.
- 64 connections send uploads of 10 MB from 640 MB of memory, so they have four.
- Start, memory and events only for the main table. The page's CPU profiles are not a part of the rounds: a profiler
  costs time.

**The report** takes the median of the rounds, and half of the distance between the lowest and the highest as the spread. A
variant whose rounds overlap with those of the best is a tie with it: bold in the tables, `≈` in the charts. It writes the
charts to `docs/benchmarks/` and the tables to `bench/results/frameworks/<name>/tables.md`, and when `docs/benchmarks.md` is
there, also between its marks `<!-- name -->` and `<!-- /name -->`. It refuses a result with `doubts`: a part of
the whole list that is missing or has fewer than five rounds (`missing` names them), a busy computer, short
measurements, a rate that was found without a variant, servers on any core, or code that is not committed. `--draft` writes such a result
beside its JSON, to look at. The charts have colours for light and dark.

A closed connection keeps its port for minutes, and Windows has 16,384. So the generator cuts its connections off, and so do
the clients of the events.

`NODE_OPTIONS` of the caller does not reach the server.

**A run that was killed** leaves its container, `hino-m41-pg`. The next one removes it when the process that started it is
gone. `--no-setup` refuses a packed Hino of another `src/`.

**The table `reading`** has what a reader of the page has to know: that a tie is a difference that was not shown, how memory is
read, that answers are compared before and after a load and not in it, and what is in the delivery of an event.

## Decisions

- **An invalid request is a 400**, not a 422, with a list of `{ in, path, message }`. It is Hino's own format, so Hino
  needs no code for it, and the others use `problem()` and `invalid()`. The order of the fields in it is free.
- **Hino is linked, not installed from its tarball.** `.tmp/hinojs` is the unpacked result of `pnpm pack`, and finds its
  peers in this folder's `node_modules`. A tarball would stand in the lockfile with a hash that changes with
  every change of Hino.
- **The data comes from the repository's own packages.** `bench/orders` makes the tables with Drizzle, which only the
  test process loads, from the root's `node_modules`. No measured process does.
- **The body of 100 KB is a little under 102,400 bytes**, so that Express takes it with its default limit in bare.
- **The large stream is 1 MB in 100 pieces**, as lines of JSON.
- **The upload answers with a CRC32** of the file: it shows that all of it was read, and costs little.
- **The guard of all variants uses `jose`** and not Hono's `verify()`, which only two of them would have.

## The files

|             |                                                     |
| ----------- | --------------------------------------------------- |
| `start.mjs` | setup, compilation, start                           |
| `contract/` | the requests with their answers, and the tests      |
| `shared/`   | all that is not the framework                       |
| `load/`     | the measurements: `plan.ts` says which and how long |
| `report/`   | tables and charts from the JSON                     |
| `variants/` | a folder for each variant, and `nest/`              |
| `.tmp/`     | the packed Hino and the compiled code, not in Git   |
