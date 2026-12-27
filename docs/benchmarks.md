# Benchmarks

One application, written once each for Hino, plain Hono, Express 5, Fastify and NestJS, and measured
on one machine. This page has the results, the reasons as far as we found them, and what they mean for
somebody who is choosing. It is written by Hino's author, so read it with that in mind. The
[code of every version](https://github.com/pavlovt/hino/tree/main/bench/frameworks) is public: if one is
not how you would write it, please [open an issue](https://github.com/pavlovt/hino/issues).

The numbers are for Hino 0.48.0 on Node.js 26.15.1, measured on 2026-12-27 on an Intel Core i5-14500
with 64 GB of memory and Windows 11. All versions are [at the end](#versions).

## In short

- **With a database in the request, the choice of the framework hardly shows.** In all seven kinds of
  database requests, Hino, Fastify, Express and Nest on its Node adapter tie at 64 connections.
- **Without one, Fastify is the fastest.** It is ahead of Hino with a small JSON body, an invalid
  body, five middleware, a thrown error and uploads. The other requests tie by our rule, but two of Fastify's
  five rounds were slow for a reason that we did not find: without them it also leads in the path
  parameter, the unknown route and the validated query, and with the framework alone it leads in six of
  ten. Hino is ahead only in the large stream.
- **Hino costs little on top of Hono.** Against Hono at its fastest, only one of the requests of the
  main group shows a difference: a thrown error takes 13.4 microseconds more. Server-sent events and memory cost a little more too.
- **Hino is ahead of Express** in most requests without a database, and behind it in the large
  stream and in an upload that is held in memory.
- **Hino is ahead of Nest on its Node adapter**, the one that Nest recommends, by 8% to 16% in six small
  requests and by 52% with a large body. It ties with it in most others, and is behind it in a thrown
  error and in an upload that is held in memory.

## How to read the numbers

**A tie is a difference that was not shown.** It does not say that two frameworks are equally fast. Two
results tie when the ranges of their five rounds overlap. Bold marks the best of a row and everything that ties with
it. Where the text compares two frameworks directly, it uses the same rule for those two alone.

<!-- reading -->

- **Bold, and ≈ in a chart, is the best and every tie with it.** The rounds of a tie overlap: a difference was not shown. It does not mean that the two are equal.
- **The number is the median of the rounds**, and ± is half of the distance between the lowest and the highest.
- **The servers have physical cores of their own**, and so do the processes that send. PostgreSQL in Docker does not follow that: it runs where the system puts it, also on the same cores.
- **Memory is what the process has in physical memory** (the working set on Windows, the resident set on Linux), asked for every 100 ms. A shorter peak is not seen.
- **The answers are compared before and after a measurement.** During it only their status and length are read, so a wrong body in the middle would not be seen.
- **The delivery of an event has the work of the measuring process in it**, which is the client of all connections. The CPU time is only that of the server.
- **Every server first answers the same mix of requests** for 2 s, and then each request for 1 s, before it is measured.

<!-- /reading -->

**Two of Fastify's five rounds were slow.** In the main group, Fastify took 19% to 44% more processor time for a
request in the first and the fourth round than in the other three, and answered 6% to 15% fewer requests, in 11 of the
14 requests without I/O. The invalid body and the 1,000 rows show it less, and the stream does not. The small JSON and the small body
show it with 1 and 256 connections too. Each version has one process in each round, so these are two of Fastify's five
processes. Fastify with the framework alone, Fastify with JSON Schema and Nest on Fastify do not show it. We do not know the reason.

All rounds count, so Fastify's spread is wide, and that makes ties:

- **Hino's.** Without those two rounds, Fastify would lead Hino in the path parameter, the unknown route and the
  validated query as well.
- **Those of others**, so some of their bold numbers come from it: Nest on Node in the small JSON and the thrown error, and Hono in the
  unknown route and the thrown error.
- **In the table of the processor time** it is so in most small requests, for Nest and also for Hino, and in a few for Hono and
  Express.

<!-- conditions -->

|  |  |
| --- | --: |
| Date | 2026-12-27, commit 495f07b |
| Machine | Intel(R) Core(TM) i5-14500, 20 threads, 64 GB, win32 10.0.26300 |
| Cores | servers 0xf, load generators and script 0xff0, as masks of threads |
| Node.js | v26.15.1 |
| PostgreSQL | 17.12, 100,000 orders, storage: memory |
| Rounds | 5 to 5, of 2 s, and 4 s for latencies |
| Measurements that did not count | 0 |

<!-- /conditions -->

## Equal work

Every version has the same validation with Zod, the same check of a token, the same error format, a body limit and no
log. Each is built as the framework's own documentation recommends, and passes the same tests before it is
measured. The numbers are requests per second with 64 connections, or 4 for uploads: more is better.

Nest has three columns, because its result depends on the HTTP adapter. The one with the star,
`@nestjs/platform-node`, is what Nest recommends, so the text means that one when it says
Nest. Express is still Nest's default adapter.

### Small answers

![Requests per second for small answers](benchmarks/equal-plain.svg)

<!-- equal-plain -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Text | **64,344** ±2% | **64,297** ±4% | **65,037** ±10% | 44,832 ±5% | 55,381 ±5% | 53,930 ±4% | 37,237 ±4% |
| Small JSON | **66,190** ±5% | **66,160** ±5% | **66,294** ±9% | 43,707 ±5% | **57,562** ±5% | 52,629 ±2% | 35,908 ±7% |
| Path parameter | **60,181** ±4% | **63,308** ±5% | **63,886** ±11% | 43,052 ±2% | 53,701 ±2% | 48,183 ±3% | 34,392 ±5% |
| Last of 200 routes | **60,368** ±6% | **63,209** ±3% | **63,212** ±7% | 28,595 ±6% | 53,796 ±2% | 47,646 ±3% | 23,496 ±5% |
| Unknown route, 404 | **53,844** ±5% | **55,131** ±4% | **60,784** ±8% | 30,208 ±2% | 51,456 ±4% | 49,323 ±3% | 24,867 ±6% |

- **Hino** (Unknown route, 404): Its error format is Hino's own, so no code of the application makes it.
- **Fastify** (Small JSON): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-plain -->

Hino, Hono and Fastify tie in all five. For Fastify that is partly its two slow rounds
([see above](#how-to-read-the-numbers)): without them it leads Hino in the path parameter and the unknown route. Fastify with JSON
Schema, whose rounds are even, leads Hino in the text (4%), the last route (9%) and the unknown route (16%).

Hino is 40% to 111% ahead of Express, and 12% to 16% ahead of Nest,
except for the unknown route, where the two tie.

- **Most of this work is Node's.** In the CPU profile of the small JSON, 64% of Hino's time and 68% of Fastify's is one
  function of Node that writes the answer to the socket. No framework can save that.
- **Express looks through its routes one after another.** The last of 200 routes falls from the 43,052 of a
  path parameter to 28,595. The profile shows the time in its router and in `path-to-regexp`, which
  tests each path. The others do not slow down like this. Nest on Express does.
- **Express makes an ETag for each answer.** That is a little under half of its distance to Hino in the text and the small JSON: see
  [below](#what-express-pays-for-its-etag).

### Input

![Requests per second for requests with input](benchmarks/equal-input.svg)

<!-- equal-input -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Query, validated | **50,767** ±6% | 47,015 ±5% | **60,150** ±10% | 37,519 ±2% | 45,933 ±3% | 42,191 ±2% | 28,693 ±5% |
| Small JSON body | 42,185 ±7% | 18,951 ±11% | **49,625** ±9% | 31,824 ±4% | 38,500 ±3% | 34,127 ±3% | 23,190 ±5% |
| 100 KB JSON body | **1,750** ±4% | 1,085 ±5% | **1,616** ±9% | **1,679** ±5% | 1,153 ±4% | 1,164 ±4% | 1,118 ±4% |
| Invalid body, 400 | 28,832 ±9% | 12,685 ±9% | **31,983** ±3% | 26,790 ±7% | 28,563 ±2% | 26,947 ±3% | 19,294 ±7% |

- **Hino** (Invalid body, 400): Its error format is Hino's own, so no code of the application makes it.
- **Hono** (Query, validated, Small JSON body, 100 KB JSON body, Invalid body, 400): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-input -->

- **Small body:** Fastify is 18% ahead of Hino. Hino is 33% ahead of Express and ties with Nest. Hono at its
  fastest ties with Hino, so we think that Fastify's lead comes from what Hino and Hono share: the adapter
  between Node's HTTP server and the web's `Request`. The profile does not single out one function.
- **Validated query:** Hino ties with Fastify only because of Fastify's two slow rounds. Without them Fastify leads. Hino is 35% ahead of Express and 11% ahead of Nest.
- **Body of 100 KB:** Hino, Fastify and Express tie. Zod takes about half of Hino's time here. Nest is behind,
  and its profile shows a reason: 23% of its time goes to a step that removes `__proto__` keys from the body before the validation.
- **Invalid body:** Fastify is 11% ahead of Hino. Hino ties with Express and Nest.
- **Hono** is far behind with a body, and this is not its core. It is its documented body limit and
  validator: see [below](#what-hino-adds-to-hono).

### Output

![Requests per second for large answers](benchmarks/equal-output.svg)

<!-- equal-output -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| 1,000 rows as JSON | **8,719** ±7% | **8,470** ±3% | **8,861** ±5% | 5,502 ±7% | **8,267** ±2% | **8,045** ±3% | 5,141 ±6% |
| 1 MB as a stream | 1,486 ±2% | 1,470 ±3% | 1,362 ±3% | **1,732** ±3% | 1,471 ±2% | 1,426 ±2% | 1,447 ±3% |

- **Fastify** (1,000 rows as JSON): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-output -->

**1,000 rows as JSON:** all tie, except Express and Nest on Express. Most of the time is `JSON.stringify()` and
the write to the socket. In Express, another quarter is the hash for the ETag.

**1 MB as a stream:** Express is the fastest, 17% ahead of Hino, and Hino is 9% ahead of Fastify. We cannot
explain this one. All of them spend most of the time in the same write function of Node, and Fastify is behind Hino though it
does not use web streams, which Hino does.

### Around the handler

![Requests per second with middleware, a guard and an error](benchmarks/equal-around.svg)

<!-- equal-around -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Five middleware | 53,108 ±6% | 55,207 ±9% | **64,887** ±8% | 42,139 ±7% | 49,388 ±5% | 41,683 ±4% | 31,949 ±7% |
| Guard with a JWT | **29,885** ±3% | **29,739** ±4% | **30,034** ±10% | 25,548 ±7% | **27,795** ±8% | 24,295 ±7% | 22,210 ±7% |
| Error thrown, 500 | 30,742 ±5% | **49,908** ±4% | **53,875** ±12% | 25,725 ±2% | **45,206** ±10% | 42,881 ±5% | 31,120 ±4% |

- **Hino** (Error thrown, 500): Its error format is Hino's own, so no code of the application makes it.
- **Fastify** (Five middleware): Five hooks in the place of middleware, as Fastify recommends.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-around -->

- **Five middleware:** Fastify is 22% ahead of Hino, which ties with Hono and Nest. Fastify's hooks call the next
  one with a callback, where a Hono middleware is an `async` function that awaits the next. That this is the reason is a guess.
- **A guard with a JWT:** Hino, Hono and Fastify tie. Hino is 17% ahead of Express and 8% ahead of Nest. All use
  the same library to check the token, and in Hino's profile it is the largest part after the write to the socket.
- **A thrown error is Hino's worst result here.** Hono answers 62% more of these requests, Fastify 75% more and Nest 47% more. Only
  Express is slower. The reason is known: Hino makes a cleaned copy of the error for the log, and
  reads its stack trace for that, which Node only turns into text when somebody reads it. It does so even when the
  log is off, as it is here. This copy takes 22% of the profile, and Hono's profile has nothing like it. It can be fixed for an application without a log. It
  counts only for errors that nobody expected.

### Database

![Requests per second with PostgreSQL](benchmarks/equal-database.svg)

<!-- equal-database -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| A row by its key | **12,866** ±10% | **13,134** ±9% | **13,062** ±4% | **12,319** ±11% | **12,777** ±9% | **12,415** ±11% | **10,730** ±18% |
| A page with filters | **6,855** ±15% | **6,914** ±11% | **7,539** ±12% | **6,882** ±9% | **7,046** ±9% | **7,119** ±10% | **6,201** ±7% |
| An order with its lines | **6,680** ±13% | **6,738** ±11% | **6,796** ±10% | **6,490** ±12% | **6,744** ±12% | **6,652** ±12% | **6,213** ±14% |
| Five queries | **2,494** ±6% | **2,515** ±9% | **2,499** ±4% | **2,437** ±5% | **2,506** ±5% | **2,459** ±7% | **2,425** ±5% |
| An insert | **7,471** ±13% | 5,362 ±4% | **7,295** ±16% | **6,768** ±7% | **7,909** ±10% | **7,260** ±10% | 6,249 ±9% |
| A transaction | **2,273** ±3% | 2,043 ±4% | **2,281** ±3% | **2,200** ±4% | **2,278** ±3% | **2,236** ±4% | 2,181 ±3% |
| Mixed, 80% reads | **5,175** ±11% | **4,505** ±12% | **5,326** ±8% | **4,769** ±12% | **5,133** ±15% | **4,604** ±12% | **4,016** ±18% |

- **Hono** (A row by its key, A page with filters, An order with its lines, An insert, A transaction, Mixed, 80% reads): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Fastify** (A row by its key, A page with filters, An order with its lines): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-database -->

Hino, Fastify, Express, Nest on Node and Nest on Fastify tie in all seven. The exceptions are the insert and the
transaction. In the insert, Nest on Express is behind Hino, Fastify and Nest on Node. In the transaction it is behind Fastify only, and only
just. Hono as documented is behind Hino in both, by 28% and 10%, because of its body limit or its validator: the two were not
measured apart here.

The reason is that the request waits. This is the share of a request's time in which it waits for the database, with one
connection:

<!-- database -->

| Share of the time of a request in which it waits for the database | Statements | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: | --: |
| A row by its key | 1 | 85.8% | 85.0% | 86.9% | 83.0% | 84.7% | 84.2% | 81.0% |
| A page with filters | 1 | 79.7% | 79.6% | 81.1% | 78.0% | 79.7% | 78.9% | 76.1% |
| An order with its lines | 1 | 85.6% | 85.5% | 86.4% | 83.9% | 85.2% | 84.8% | 82.7% |
| Five queries | 5 | 92.9% | 93.0% | 93.1% | 92.0% | 92.9% | 92.5% | 91.7% |
| An insert | 1 | 78.9% | 74.5% | 80.3% | 77.2% | 79.5% | 78.0% | 75.3% |
| A transaction | 6 | 88.0% | 84.5% | 86.9% | 85.8% | 86.8% | 86.9% | 85.7% |

<!-- /database -->

For Hino it is between 78.9% and 92.9%. And this PostgreSQL is a fast one: it runs on the same machine and has its data
in memory. One behind a network takes longer, and the framework's share is then smaller still.

These rows also have a wider spread than most, up to 18%. PostgreSQL runs in Docker and does not follow the split of the processor's
cores, so it can disturb the server and the load. A small difference between frameworks would not be seen here.

### Uploads

![Requests per second for uploads of 10 MB](benchmarks/equal-files.svg)

<!-- equal-files -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| 10 MB, in memory | 36.1 ±4% | 32.8 ±3% | **88.1** ±6% | 59.3 ±5% | 57.6 ±2% | **84.0** ±6% | 56.8 ±4% |
| 10 MB, as it comes | 70.5 ±7% | – | **106** ±5% | 67.7 ±2% | 65.0 ±3% | **102** ±3% | 64.7 ±2% |

- **Hono** (10 MB, in memory): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /equal-files -->

**Hino is slow with a file that is held in memory.** Fastify takes 2.4 times as many of these uploads, and Express and Nest
1.6 times as many. Hono is as slow as Hino or slower, since both read the form with the `formData()` of the web standard. The profile shows
the body copied several times on that way: when its pieces are joined, for the `Response` that parses the
form, and again when the file is read.

**Read a large file as it comes**, with [`uploadParts()`](uploads.md). That takes Hino from 36.1 to 70.5 uploads per second. It
then ties with Express and is 8% ahead of Nest, but Fastify still takes 1.5 times as many. In Hino's profile, 35% of the
time is in the step of Node that turns its own stream into a web stream and copies each piece. Fastify
hands on Node's stream as it is. Hono has no entry, because its documentation has no way to read a form as it comes.

## Other numbers of connections

<!-- connections -->

**1 connection**

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Small JSON | **30,571** ±3% | **31,702** ±3% | **30,737** ±6% | 24,593 ±6% | 28,533 ±2% | 27,099 ±2% | 21,209 ±3% |
| Small JSON body | 22,099 ±2% | 13,621 ±4% | **24,881** ±7% | 18,058 ±8% | 21,594 ±5% | 20,148 ±5% | 15,743 ±6% |
| Guard with a JWT | **14,814** ±4% | **15,552** ±4% | **15,775** ±6% | 13,169 ±8% | **14,952** ±7% | 14,337 ±5% | 12,256 ±3% |
| A row by its key | **1,997** ±9% | **1,943** ±9% | **2,002** ±8% | **1,933** ±7% | **1,977** ±7% | **1,933** ±7% | **1,800** ±11% |
| A transaction | **340** ±11% | **325** ±10% | **345** ±11% | **339** ±10% | **336** ±9% | **338** ±12% | **328** ±5% |

**64 connections**

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Small JSON | **66,190** ±5% | **66,160** ±5% | **66,294** ±9% | 43,707 ±5% | **57,562** ±5% | 52,629 ±2% | 35,908 ±7% |
| Small JSON body | 42,185 ±7% | 18,951 ±11% | **49,625** ±9% | 31,824 ±4% | 38,500 ±3% | 34,127 ±3% | 23,190 ±5% |
| Guard with a JWT | **29,885** ±3% | **29,739** ±4% | **30,034** ±10% | 25,548 ±7% | **27,795** ±8% | 24,295 ±7% | 22,210 ±7% |
| A row by its key | **12,866** ±10% | **13,134** ±9% | **13,062** ±4% | **12,319** ±11% | **12,777** ±9% | **12,415** ±11% | **10,730** ±18% |
| A transaction | **2,273** ±3% | 2,043 ±4% | **2,281** ±3% | **2,200** ±4% | **2,278** ±3% | **2,236** ±4% | 2,181 ±3% |

**256 connections**

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Small JSON | **59,924** ±6% | **64,717** ±5% | **64,635** ±7% | 41,580 ±4% | 55,581 ±2% | 49,211 ±2% | 35,609 ±5% |
| Small JSON body | 40,219 ±8% | 20,064 ±2% | **46,644** ±11% | 29,606 ±11% | 36,531 ±3% | 32,222 ±5% | 23,175 ±4% |
| Guard with a JWT | **28,267** ±9% | **30,212** ±7% | **28,799** ±5% | 25,027 ±7% | 26,885 ±6% | 24,463 ±3% | 21,074 ±8% |
| A row by its key | **13,138** ±7% | **13,132** ±7% | **13,144** ±5% | **12,543** ±9% | **12,941** ±7% | **12,746** ±9% | 11,470 ±12% |
| A transaction | **2,257** ±3% | 2,107 ±3% | **2,273** ±2% | **2,227** ±3% | **2,232** ±3% | **2,255** ±7% | **2,183** ±4% |

- **Hono** (Small JSON body, A row by its key, A transaction): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Fastify** (Small JSON, A row by its key): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /connections -->

The order stays much the same with 1 and with 256 connections. With one connection the row and the transaction tie for
all seven.

## Latency

Here each version gets the same number of requests per second, about half of what the slowest can take. The numbers are milliseconds:
less is better.

![The 99th percentile of the latency](benchmarks/latency.svg)

<!-- latency -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Small JSON, 18,000/s, p50 | **0.03** ±3% | **0.02** ±3% | **0.03** ±2% | 0.03 ±2% | 0.03 ±2% | 0.03 ±2% | 0.04 ±3% |
| Small JSON, 18,000/s, p95 | **0.07** ±37% | **0.05** ±27% | **0.08** ±35% | 0.10 ±25% | **0.07** ±22% | **0.08** ±22% | 0.13 ±20% |
| Small JSON, 18,000/s, p99 | **0.25** ±59% | **0.20** ±38% | **0.27** ±284% | **0.32** ±51% | **0.20** ±74% | **0.26** ±10% | **0.35** ±9% |
| Small JSON body, 10,000/s, p50 | 0.04 ±4% | 0.06 ±3% | **0.03** ±6% | 0.05 ±5% | 0.04 ±6% | 0.04 ±4% | 0.05 ±16% |
| Small JSON body, 10,000/s, p95 | **0.09** ±52% | 0.95 ±35% | **0.11** ±31% | **0.12** ±46% | **0.10** ±39% | **0.10** ±49% | **0.16** ±37% |
| Small JSON body, 10,000/s, p99 | **0.36** ±92% | 9.84 ±26% | **0.50** ±90% | **0.28** ±107% | **0.21** ±50% | **0.23** ±63% | **0.39** ±119% |
| 1,000 rows as JSON, 1,900/s, p50 | **0.16** ±9% | **0.17** ±8% | **0.16** ±13% | 0.23 ±6% | **0.17** ±10% | **0.17** ±10% | 0.24 ±4% |
| 1,000 rows as JSON, 1,900/s, p95 | **0.27** ±34% | **0.28** ±33% | **0.27** ±27% | **0.34** ±17% | **0.27** ±33% | **0.28** ±34% | **0.38** ±19% |
| 1,000 rows as JSON, 1,900/s, p99 | **0.51** ±42% | **0.70** ±60% | **0.64** ±23% | **0.66** ±137% | **0.47** ±41% | **0.58** ±37% | **0.71** ±32% |
| Guard with a JWT, 10,000/s, p50 | 0.06 ±5% | 0.05 ±2% | **0.05** ±3% | 0.07 ±3% | 0.06 ±4% | 0.06 ±6% | 0.07 ±3% |
| Guard with a JWT, 10,000/s, p95 | **0.16** ±23% | **0.13** ±16% | **0.14** ±23% | **0.17** ±55% | **0.14** ±39% | **0.15** ±15% | 0.20 ±15% |
| Guard with a JWT, 10,000/s, p99 | **0.32** ±278% | **0.30** ±23% | **0.38** ±118% | **0.37** ±137% | **0.33** ±114% | **0.30** ±11% | 0.39 ±15% |
| A row by its key, 5,300/s, p50 | 0.53 ±2% | 0.54 ±2% | **0.52** ±2% | 0.56 ±2% | 0.54 ±2% | 0.55 ±2% | 0.58 ±1% |
| A row by its key, 5,300/s, p95 | **0.71** ±4% | **0.72** ±10% | **0.70** ±4% | 0.75 ±6% | **0.71** ±3% | **0.75** ±6% | 0.77 ±5% |
| A row by its key, 5,300/s, p99 | **1.24** ±31% | 0.94 ±10% | **0.94** ±37% | 1.01 ±6% | **0.90** ±4% | **1.02** ±12% | 1.10 ±11% |
| An order with its lines, 3,000/s, p50 | 1.12 ±3% | 1.12 ±2% | **1.07** ±2% | 1.15 ±1% | 1.12 ±1% | 1.13 ±1% | 1.17 ±2% |
| An order with its lines, 3,000/s, p95 | **1.52** ±10% | **1.40** ±3% | **1.38** ±7% | **1.44** ±4% | **1.40** ±7% | **1.39** ±9% | **1.48** ±9% |
| An order with its lines, 3,000/s, p99 | **2.78** ±26% | **1.74** ±5% | **1.73** ±44% | **1.85** ±5% | **1.74** ±58% | **1.75** ±17% | **1.89** ±37% |
| A transaction, 1,000/s, p50 | **3.24** ±2% | 3.37 ±1% | **3.22** ±2% | 3.28 ±2% | **3.25** ±2% | **3.28** ±8% | 3.34 ±3% |
| A transaction, 1,000/s, p95 | **3.90** ±3% | **4.17** ±4% | **3.81** ±4% | **3.86** ±3% | **3.78** ±4% | **3.92** ±15% | **3.97** ±15% |
| A transaction, 1,000/s, p99 | **4.54** ±9% | 5.73 ±15% | **4.51** ±16% | **4.55** ±5% | **4.47** ±6% | **4.52** ±19% | **4.56** ±18% |
| Mixed, 80% reads, 2,500/s, p50 | **0.83** ±3% | **0.87** ±4% | **0.82** ±2% | 0.88 ±5% | **0.84** ±6% | **0.87** ±3% | 0.91 ±4% |
| Mixed, 80% reads, 2,500/s, p95 | **3.78** ±2% | 3.98 ±2% | **3.72** ±2% | 3.89 ±4% | **3.75** ±5% | **3.82** ±2% | 3.93 ±3% |
| Mixed, 80% reads, 2,500/s, p99 | **4.32** ±6% | **4.63** ±3% | **4.21** ±8% | **4.55** ±8% | **4.29** ±9% | **4.42** ±3% | **4.47** ±6% |

- **Hono** (Small JSON body, A row by its key, An order with its lines, A transaction, Mixed, 80% reads): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Fastify** (1,000 rows as JSON, Small JSON, A row by its key, An order with its lines): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /latency -->

**At a load that all of them can hold, the framework makes little difference.** The medians for one row from the database are
between 0.52 and 0.58 ms. Hino ties with the best in every p95 and p99 in the table.

In the median, Fastify is alone at the top in four of the eight requests: the small body, the guard, the row and the order. It is ahead
of Hino by 0.05 ms in the order and by about 0.01 ms in the others.

**Hino's p99 is the highest in the table for an order, 2.78 ms, and for a row, 1.24 ms.** Three of its five rounds of the order are between
2.78 and 3.14 ms, where all rounds of Hono and Express are below 2 ms. By the rule it is a tie, because
the other two rounds are 1.71 and 1.75 ms. We do not know the reason.

Hono as documented stands out with the small body, with a p99 of 9.84 ms. The rate is half of what Hono itself takes, as it is the
slowest there. We did not look for the reason of the long tail.

## Processor time

Microseconds of the server's processor for one request, with 64 connections: less is better.

<!-- cpu -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Text | **15.9** ±7% | **15.6** ±7% | **15.5** ±25% | **22.9** ±5% | **18.2** ±5% | **18.8** ±3% | 28.3 ±5% |
| Small JSON | **15.3** ±7% | **15.6** ±5% | **15.1** ±25% | 23.8 ±6% | **17.4** ±6% | **18.9** ±3% | 27.5 ±8% |
| Path parameter | **17.1** ±5% | **16.2** ±5% | **15.5** ±23% | 23.8 ±7% | **18.5** ±2% | **20.2** ±3% | 29.3 ±7% |
| Last of 200 routes | **16.9** ±6% | **16.1** ±6% | **15.8** ±16% | 34.8 ±9% | **18.3** ±4% | 20.7 ±5% | 43.3 ±5% |
| Unknown route, 404 | **20.3** ±11% | **18.7** ±3% | **16.7** ±21% | 33.8 ±5% | **19.4** ±4% | **20.3** ±5% | 41.7 ±10% |
| Query, validated | **20.9** ±13% | **23.4** ±11% | **16.6** ±26% | 27.0 ±3% | **21.7** ±4% | **23.5** ±4% | 34.2 ±5% |
| Small JSON body | **25.1** ±14% | 65.0 ±15% | **20.1** ±23% | 32.8 ±6% | **26.3** ±2% | **29.2** ±6% | 44.1 ±10% |
| 100 KB JSON body | **579** ±5% | 957 ±5% | **645** ±18% | **589** ±5% | 864 ±7% | 849 ±7% | 883 ±6% |
| Invalid body, 400 | **35.4** ±19% | 91.6 ±12% | **34.8** ±9% | 42.6 ±9% | **34.8** ±3% | **37.8** ±6% | 58.2 ±10% |
| 1,000 rows as JSON | **116** ±8% | **119** ±4% | **117** ±9% | 188 ±8% | **125** ±3% | **128** ±3% | 207 ±4% |
| 1 MB as a stream | 700 ±5% | 708 ±8% | 742 ±3% | **573** ±6% | 711 ±3% | 744 ±5% | 723 ±9% |
| Five middleware | **19.7** ±13% | **18.6** ±11% | **15.3** ±28% | **24.3** ±8% | **20.5** ±4% | 23.8 ±4% | 32.1 ±10% |
| Guard with a JWT | **46.8** ±6% | **44.6** ±4% | **44.3** ±23% | **52.5** ±3% | **45.6** ±6% | **48.3** ±13% | **55.3** ±7% |
| Error thrown, 500 | 33.5 ±7% | **20.1** ±6% | **18.3** ±24% | 39.7 ±3% | **22.0** ±8% | **23.3** ±4% | 33.1 ±4% |
| A row by its key | **78.7** ±18% | **73.4** ±13% | **76.0** ±11% | **85.4** ±13% | **75.0** ±11% | **81.6** ±17% | 102 ±24% |
| A page with filters | **173** ±12% | **164** ±9% | **148** ±10% | **164** ±11% | **161** ±8% | **158** ±8% | **180** ±7% |
| An order with its lines | **165** ±13% | **164** ±10% | **164** ±8% | **168** ±13% | **159** ±12% | **166** ±11% | **179** ±11% |
| Five queries | **339** ±12% | **302** ±21% | **324** ±8% | **346** ±14% | **328** ±12% | **319** ±11% | **355** ±10% |
| An insert | **150** ±12% | 208 ±5% | **157** ±20% | **173** ±7% | **149** ±8% | **166** ±8% | 182 ±8% |
| A transaction | **368** ±2% | 464 ±7% | **368** ±13% | **408** ±12% | **393** ±13% | **378** ±11% | **406** ±8% |
| Mixed, 80% reads | **215** ±9% | **243** ±11% | **194** ±8% | **226** ±15% | **216** ±20% | **228** ±18% | **271** ±19% |
| 10 MB, in memory | 45,913 ±6% | 50,493 ±12% | **15,278** ±12% | **19,400** ±14% | 22,224 ±5% | **17,374** ±13% | 23,376 ±8% |
| 10 MB, as it comes | 19,297 ±7% | – | **12,548** ±10% | 18,248 ±9% | 18,482 ±3% | **14,335** ±11% | 19,409 ±8% |

- **Hino** (Invalid body, 400, Unknown route, 404, Error thrown, 500): Its error format is Hino's own, so no code of the application makes it.
- **Hono** (Query, validated, Small JSON body, 100 KB JSON body, Invalid body, 400, 10 MB, in memory, A row by its key, A page with filters, An order with its lines, An insert, A transaction, Mixed, 80% reads): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Fastify** (1,000 rows as JSON, Small JSON, A row by its key, A page with filters, An order with its lines): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Fastify** (Five middleware): Five hooks in the place of middleware, as Fastify recommends.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /cpu -->

This is the better measure of what a framework costs you. In the small JSON, Express takes 23.8 microseconds and Hino 15.3. A service
with 1,000 such requests per second saves 8.5 milliseconds of processor time in each second, which is less than 1% of one core.

## What Hino adds to Hono

Hino runs on Hono, so this is the price of its controllers, injection, guards and contracts. It has to be read against the
fastest ordinary Hono, and not against Hono as documented, which is slower for two reasons that are not in its core:

- `bodyLimit()` looks at the body of the request, and for that the adapter for Node has to build a full `Request`. Hino and
  the others look at `Content-Length`.
- `zValidator()` runs Zod asynchronously, and Zod 4 uses its compiled code only when it runs synchronously.

"Hono, fast" has neither: it checks `Content-Length` and gives the validator a synchronous function. "Hono, other limit" has only the
first change. Where no fast version is measured, the two have the same code.

<!-- hono-variants -->

|  | Hino | Hono | Hono, other limit | Hono, fast |
| --- | --: | --: | --: | --: |
| Query, validated | **50,767** ±6% | **47,015** ±5% | 45,603 ±4% | **47,722** ±2% |
| Small JSON body | **42,185** ±7% | 18,951 ±11% | **38,878** ±4% | **40,620** ±2% |
| 100 KB JSON body | **1,750** ±4% | 1,085 ±5% | 1,166 ±5% | **1,733** ±3% |
| Invalid body, 400 | **28,832** ±9% | 12,685 ±9% | **27,963** ±8% | **29,907** ±3% |
| A row by its key | **12,866** ±10% | **13,134** ±9% | – | **12,768** ±9% |
| A page with filters | **6,855** ±15% | **6,914** ±11% | – | **7,185** ±10% |
| An order with its lines | **6,680** ±13% | **6,738** ±11% | – | **6,773** ±12% |
| Five queries | **2,494** ±6% | **2,515** ±9% | – | **2,480** ±6% |
| An insert | **7,471** ±13% | 5,362 ±4% | – | **7,543** ±10% |
| A transaction | **2,273** ±3% | 2,043 ±4% | – | **2,242** ±4% |
| Mixed, 80% reads | **5,175** ±11% | **4,505** ±12% | – | **4,880** ±11% |
| 10 MB, in memory | **36.1** ±4% | 32.8 ±3% | – | **37.4** ±3% |

- **Hino** (Invalid body, 400): Its error format is Hino's own, so no code of the application makes it.
- **Hono** (Query, validated, Small JSON body, 100 KB JSON body, Invalid body, 400, 10 MB, in memory, A row by its key, A page with filters, An order with its lines, An insert, A transaction, Mixed, 80% reads): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.
- **Hono, body limit by Content-Length**: The size of a body is read from Content-Length and not by bodyLimit().
- **Hono, body limit by Content-Length and synchronous Zod**: The limit is the same, and Zod runs with safeParse(), as in all other variants: the fastest ordinary Hono.

<!-- /hono-variants -->

**Hino ties with the fast Hono in all twelve rows.** Its 123% lead over Hono as documented in the small body says something about `bodyLimit()`, and
nothing about Hino. If you use plain Hono on Node with small bodies, this table is worth more to you than the
rest of the page: a limit by `Content-Length` doubles that request. For the large body, the synchronous Zod is what counts.
A limit by `Content-Length` alone does not stop a body that comes without that header.

In processor time:

<!-- hino-adds -->

| Microseconds of CPU for a request | Hino | more than the fastest Hono | more than Hono as documented |
| --- | --: | --: | --: |
| Text | 15.9 | tie (0.25) | tie (0.25) |
| Small JSON | 15.3 | tie (-0.25) | tie (-0.25) |
| Path parameter | 17.1 | tie (0.97) | tie (0.97) |
| Last of 200 routes | 16.9 | tie (0.84) | tie (0.84) |
| Unknown route, 404 | 20.3 | tie (1.65) | tie (1.65) |
| Query, validated | 20.9 | tie (-0.37) | tie (-2.44) |
| Small JSON body | 25.1 | tie (-0.35) | -39.9 |
| 100 KB JSON body | 579 | tie (1.94) | -379 |
| Invalid body, 400 | 35.4 | tie (-0.24) | -56.2 |
| 1,000 rows as JSON | 116 | tie (-3.37) | tie (-3.37) |
| 1 MB as a stream | 700 | tie (-7.43) | tie (-7.43) |
| Five middleware | 19.7 | tie (1.09) | tie (1.09) |
| Guard with a JWT | 46.8 | tie (2.27) | tie (2.27) |
| Error thrown, 500 | 33.5 | +13.4 | +13.4 |
| A row by its key | 78.7 | tie (-6.56) | tie (5.30) |
| A page with filters | 173 | tie (8.10) | tie (8.64) |
| An order with its lines | 165 | tie (-2.84) | tie (1.04) |
| Five queries | 339 | tie (16.8) | tie (37.1) |
| An insert | 150 | tie (-5.44) | -57.3 |
| A transaction | 368 | tie (-25.1) | -95.8 |
| Mixed, 80% reads | 215 | tie (-4.25) | tie (-28.3) |
| 10 MB, in memory | 45,913 | tie (1,963) | tie (-4,580) |
| 10 MB, as it comes | 19,297 | – | – |
| Text, framework alone | 14.9 | tie (0.48) | tie (0.48) |
| Small JSON, framework alone | 15.2 | tie (0.41) | tie (0.41) |
| Path parameter, framework alone | 15.6 | +0.91 | +0.91 |
| Last of 200 routes, framework alone | 15.6 | tie (0.65) | tie (0.65) |
| Unknown route, 404, framework alone | 17.5 | +2.37 | +2.37 |
| Small JSON body, framework alone | 20.6 | tie (1.56) | tie (1.56) |
| 100 KB JSON body, framework alone | 228 | tie (-5.68) | tie (-5.68) |
| 1,000 rows as JSON, framework alone | 113 | tie (-6.58) | tie (-6.58) |
| 1 MB as a stream, framework alone | 671 | tie (18.7) | tie (18.7) |
| Five middleware, framework alone | 18.7 | tie (0.38) | tie (0.38) |

- **Hino** (Invalid body, 400, Unknown route, 404, Error thrown, 500): Its error format is Hino's own, so no code of the application makes it.
- **Hono** (Query, validated, Small JSON body, 100 KB JSON body, Invalid body, 400, 10 MB, in memory, A row by its key, A page with filters, An order with its lines, An insert, A transaction, Mixed, 80% reads): Its bodyLimit() makes the adapter for Node build a whole Request, and zValidator() runs Zod asynchronously. Both are as documented. The table of the ways to use Hono shows what each of them costs.

<!-- /hino-adds -->

- **A thrown error costs 13.4 microseconds more**, or 67%. The reason is [above](#around-the-handler).
- **An unknown route costs 2.37 microseconds more**, or 16%, with the framework alone. Hino answers with a problem document in JSON there, and Hono
  with a line of text. With equal work, where both send the document, it is a tie.
- **A path parameter costs 0.91 microseconds more**, or 6%, with the framework alone. We found no single reason in the profile.
- **An event to 1,000 clients costs 1.7 milliseconds more**, or 11%: see [below](#server-sent-events).
- **Every other request is a tie.** That does not mean that Hino is free. It means that the cost is too small to be seen here
  through a network connection. The measurement [inside one process](performance.md) does see it.

## What Express pays for its ETag

Express makes a hash of each answer that it sends as a whole, so that a client can ask whether the answer has changed. The others do not do
that by default. This is Express with and without it:

<!-- express-etag -->

|  | Express | Express, no ETag |
| --- | --: | --: |
| Text | 44,832 ±5% | **53,368** ±3% |
| Small JSON | 43,707 ±5% | **53,758** ±2% |
| Path parameter | 43,052 ±2% | **50,928** ±3% |
| Last of 200 routes | 28,595 ±6% | **33,642** ±5% |
| Unknown route, 404 | 30,208 ±2% | **35,317** ±3% |
| 1,000 rows as JSON | **5,502** ±7% | **6,868** ±13% |
| 1 MB as a stream | **1,732** ±3% | **1,729** ±2% |

- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **Express without ETag**: With the setting etag off. The difference is what Express takes for the hash of each answer.

<!-- /express-etag -->

Without it, Express answers 17% to 23% more of the small requests. That is 45% of its distance to Hino in the small
JSON, and 44% in the text. It is more than the hash: with an ETag, Express also turns the text of the
answer into a buffer, and Node then writes the head and the body as two pieces. For the 1,000 rows the table shows a tie, with a
wide spread, though the hash is a quarter of the profile.

If your clients do not use ETags, `app.set('etag', false)` is an easy gain.

## Each framework's usual way

In the main group everybody validates with Zod, so that the frameworks are compared and not the schema libraries. But
many people use Fastify with JSON Schema, for the input and for the answers, and Nest with classes and `class-validator`.
Zod is the usual way for Hino and Hono, so Hino is here with the same numbers as before.

<!-- usual -->

|  | Fastify, JSON Schema | Nest (Node), classes | Nest (Fastify), classes | Nest (Express), classes | Hino | Fastify | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Text | **66,842** ±4% | – | – | – | 64,344 ±2% | **65,037** ±10% | 55,381 ±5% | 53,930 ±4% | 37,237 ±4% |
| Small JSON | **65,963** ±2% | – | – | – | **66,190** ±5% | **66,294** ±9% | **57,562** ±5% | 52,629 ±2% | 35,908 ±7% |
| Path parameter | **65,469** ±4% | – | – | – | **60,181** ±4% | **63,886** ±11% | 53,701 ±2% | 48,183 ±3% | 34,392 ±5% |
| Last of 200 routes | **65,574** ±2% | – | – | – | 60,368 ±6% | **63,212** ±7% | 53,796 ±2% | 47,646 ±3% | 23,496 ±5% |
| Unknown route, 404 | **62,290** ±2% | – | – | – | 53,844 ±5% | **60,784** ±8% | 51,456 ±4% | 49,323 ±3% | 24,867 ±6% |
| Query, validated | **61,575** ±2% | 33,666 ±5% | 29,263 ±6% | 21,571 ±7% | 50,767 ±6% | **60,150** ±10% | 45,933 ±3% | 42,191 ±2% | 28,693 ±5% |
| Small JSON body | **48,528** ±3% | 25,524 ±3% | 21,723 ±12% | 16,159 ±8% | 42,185 ±7% | **49,625** ±9% | 38,500 ±3% | 34,127 ±3% | 23,190 ±5% |
| 100 KB JSON body | **3,039** ±5% | 163 ±3% | 186 ±3% | 162 ±3% | 1,750 ±4% | 1,616 ±9% | 1,153 ±4% | 1,164 ±4% | 1,118 ±4% |
| Invalid body, 400 | **42,032** ±3% | 18,215 ±6% | 15,838 ±11% | 11,891 ±7% | 28,832 ±9% | 31,983 ±3% | 28,563 ±2% | 26,947 ±3% | 19,294 ±7% |
| 1,000 rows as JSON | 4,530 ±5% | **8,355** ±3% | 7,778 ±2% | 4,754 ±8% | **8,719** ±7% | **8,861** ±5% | **8,267** ±2% | **8,045** ±3% | 5,141 ±6% |
| 1 MB as a stream | 1,338 ±4% | **1,469** ±5% | 1,391 ±3% | **1,444** ±2% | **1,486** ±2% | 1,362 ±3% | **1,471** ±2% | 1,426 ±2% | **1,447** ±3% |
| Five middleware | **66,782** ±4% | – | – | – | 53,108 ±6% | **64,887** ±8% | 49,388 ±5% | 41,683 ±4% | 31,949 ±7% |
| Guard with a JWT | **32,178** ±4% | – | – | – | **29,885** ±3% | **30,034** ±10% | 27,795 ±8% | 24,295 ±7% | 22,210 ±7% |
| Error thrown, 500 | **53,955** ±6% | – | – | – | 30,742 ±5% | **53,875** ±12% | 45,206 ±10% | 42,881 ±5% | 31,120 ±4% |
| A row by its key | **13,362** ±4% | – | – | – | **12,866** ±10% | **13,062** ±4% | **12,777** ±9% | **12,415** ±11% | 10,730 ±18% |
| A page with filters | **8,162** ±14% | – | – | – | **6,855** ±15% | **7,539** ±12% | **7,046** ±9% | **7,119** ±10% | **6,201** ±7% |
| An order with its lines | **6,842** ±11% | – | – | – | **6,680** ±13% | **6,796** ±10% | **6,744** ±12% | **6,652** ±12% | **6,213** ±14% |
| Five queries | **2,523** ±4% | – | – | – | **2,494** ±6% | **2,499** ±4% | **2,506** ±5% | **2,459** ±7% | **2,425** ±5% |
| An insert | **8,152** ±11% | – | – | – | **7,471** ±13% | **7,295** ±16% | **7,909** ±10% | **7,260** ±10% | 6,249 ±9% |
| A transaction | **2,253** ±4% | – | – | – | **2,273** ±3% | **2,281** ±3% | **2,278** ±3% | **2,236** ±4% | 2,181 ±3% |
| Mixed, 80% reads | – | – | – | – | **5,175** ±11% | **5,326** ±8% | **5,133** ±15% | **4,604** ±12% | **4,016** ±18% |
| 10 MB, in memory | – | – | – | – | 36.1 ±4% | **88.1** ±6% | 57.6 ±2% | **84.0** ±6% | 56.8 ±4% |
| 10 MB, as it comes | – | – | – | – | 70.5 ±7% | **106** ±5% | 65.0 ±3% | **102** ±3% | 64.7 ±2% |

- **Fastify, JSON Schema** (Invalid body, 400): Stops at the first mistake of an invalid body, where the others find both. Both are the defaults.
- **Fastify, JSON Schema**: Has a schema for each answer, and a serializer that Fastify makes of it.
- **NestJS on its Node adapter, class-validator**: class-validator. Answers are plain objects, as by default.
- **NestJS on Fastify, class-validator**: class-validator. Answers are plain objects, as by default.
- **NestJS on Express, class-validator**: class-validator. Answers are plain objects, as by default.
- **NestJS on Express, class-validator**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **Hino** (Invalid body, 400, Unknown route, 404, Error thrown, 500): Its error format is Hino's own, so no code of the application makes it.
- **Fastify** (1,000 rows as JSON, Small JSON, A row by its key, A page with filters, An order with its lines): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Fastify** (Five middleware): Five hooks in the place of middleware, as Fastify recommends.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /usual -->

- **Fastify with JSON Schema is also ahead of Hino in the text, the last of 200 routes and the unknown route**, where Fastify
  with Zod ties with Hino.
- **Fastify with JSON Schema is the fastest with input**, or ties with Fastify and Zod. With the body of 100 KB it takes 1.7 times as many requests as Hino, and with an invalid body
  1.5 times as many. Part of the second is that it stops at the first mistake.
- **A schema for the answers did not make Fastify faster here.** Small answers tie. The 1,000 rows
  are about half as fast with it: 4,530 against 8,861. The profile shows the time in the generated serializer and its
  handling of text, and `JSON.stringify()` of this version of Node is faster for these rows. The schema also keeps fields out of the answer
  that are not in it, which can be worth the price.
- **`class-validator` is slow with large bodies.** Nest takes 163 bodies of 100 KB per second with it, and 1,153 with Zod. With a small body it
  is 25,524 against 38,500. If you use Nest and speed counts, this is a larger gain than a change of the framework.

## The framework alone

The same requests with nothing added: no validation, no guard, no error format and no body limit of the application.

![Requests per second of the framework alone](benchmarks/bare.svg)

<!-- bare -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Text | **67,684** ±4% | **69,191** ±2% | **71,955** ±3% | 47,937 ±5% | 61,958 ±1% | 60,844 ±3% | 41,753 ±4% |
| Small JSON | 67,795 ±4% | **69,004** ±12% | **71,909** ±2% | 45,279 ±5% | 62,509 ±4% | 56,967 ±3% | 38,860 ±3% |
| Path parameter | 63,607 ±5% | 66,660 ±2% | **71,599** ±2% | 45,574 ±3% | 62,224 ±2% | 56,756 ±3% | 38,706 ±1% |
| Last of 200 routes | 64,036 ±4% | 65,810 ±3% | **71,031** ±2% | 31,552 ±4% | 62,558 ±3% | 56,267 ±4% | 27,382 ±6% |
| Unknown route, 404 | 56,806 ±5% | 65,572 ±3% | **70,231** ±3% | 36,386 ±4% | 60,361 ±2% | 54,704 ±4% | 26,130 ±7% |
| Small JSON body | 48,386 ±5% | 52,912 ±4% | **58,683** ±5% | 35,629 ±7% | 49,346 ±4% | 44,735 ±4% | 31,070 ±4% |
| 100 KB JSON body | **4,531** ±12% | **4,523** ±13% | **3,797** ±9% | **4,301** ±5% | **3,901** ±14% | **3,976** ±11% | **4,177** ±5% |
| 1,000 rows as JSON | **9,029** ±3% | **8,600** ±4% | **9,202** ±3% | 5,726 ±9% | **8,477** ±6% | 8,342 ±8% | 5,377 ±11% |
| 1 MB as a stream | 1,475 ±2% | 1,529 ±3% | 1,358 ±1% | **1,755** ±2% | 1,457 ±2% | 1,443 ±2% | 1,434 ±2% |
| Five middleware | 55,272 ±4% | 55,953 ±3% | **71,456** ±4% | 44,042 ±5% | 52,990 ±4% | 46,899 ±5% | 33,804 ±6% |

- **Fastify** (1,000 rows as JSON, Small JSON): Without a schema for its answers, since no variant of the main table checks them. Fastify recommends one for speed: see the second table.
- **Fastify** (Five middleware): Five hooks in the place of middleware, as Fastify recommends.
- **Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.
- **NestJS on its Node adapter**: The adapter that Nest recommends since 12.3.
- **NestJS on Express**: Nest's default adapter.
- **NestJS on Express**: Makes an ETag, a hash, of every answer that it sends as a whole. That is its default, and only a stream has none. The others make none.

<!-- /bare -->

Fastify has the best median in eight of the ten, and its rounds are even here. It is ahead of Hino in six: by 6% in the small JSON, 11% with 200
routes, 13% with a path parameter, 21% in the small body, 24% in the unknown route and 29% with five middleware. Hino is 9% ahead of Fastify in the
stream, where Express is the fastest, 19% ahead of Hino. In the other three, Hino and Fastify tie. Hono is ahead of Hino only in the unknown route.

## Start, memory and size

<!-- process -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Start to the first answer, ms | **337** ±6% | **275** ±11% | 509 ±12% | 410 ±47% | 897 ±16% | 997 ±5% | 894 ±3% |
| Start to the first answer, ms, framework alone | **162** ±79% | **122** ±17% | 294 ±8% | 223 ±3% | 771 ±7% | 835 ±64% | 749 ±156% |
| Memory at rest, MB | 101 ±1% | **95.3** ±2% | 104 ±1% | 102 ±1% | 128 ±3% | 133 ±2% | 124 ±1% |
| Memory at rest, MB, framework alone | 87.3 ±1% | **83.2** ±1% | 89.3 ±1% | 84.5 ±1% | 109 ±2% | 119 ±2% | 108 ±1% |
| Memory under load, MB | 105 ±2% | **101** ±1% | 121 ±1% | 119 ±5% | 133 ±2% | 140 ±10% | 135 ±2% |
| Memory under load, MB, framework alone | 95.7 ±1% | **89.3** ±2% | 97.0 ±1% | 95.5 ±1% | 125 ±1% | 131 ±2% | 128 ±1% |

<!-- /process -->

<!-- size -->

|  | node_modules, MB | Packages |
| --- | --: | --: |
| Hino | 7.09 | 5 |
| Hono | 0.84 | 3 |
| Fastify | 10.4 | 60 |
| Fastify, JSON Schema | 9.09 | 53 |
| Express | 2.73 | 73 |
| NestJS on its Node adapter | 10.1 | 91 |
| NestJS on Fastify | 16.7 | 79 |
| NestJS on Express | 9.56 | 95 |
| NestJS on its Node adapter, class-validator | 26.5 | 96 |
| NestJS on Fastify, class-validator | 33.2 | 84 |
| NestJS on Express, class-validator | 26.0 | 100 |

- **Fastify**: Its size has @fastify/swagger and openapi-types in it: fastify-type-provider-zod names them as peers that are not optional, so npm and pnpm install them. Only its types need them.

<!-- /size -->

Memory is the working set, read every 100 ms, so a short peak can be missed.

Hino and Hono start the fastest. Nest needs 897 ms to its first answer, against 337 ms for Hino. That counts when processes start often, and
hardly for a server that runs for days. Hino needs a little more memory than Hono. With equal work and under load it needs less than Fastify, Express and
Nest. Against Express that holds only there: at rest, and with the framework alone, Express takes as much or less. In `node_modules`, Hono is by far the smallest, and Express is smaller than Hino in size though not
in the number of packages.

## Server-sent events

One event is sent to 1,000 clients that are connected: less is better.

<!-- events -->

|  | Hino | Hono | Fastify | Express | Nest (Node) * | Nest (Fastify) | Nest (Express) |
| --- | --: | --: | --: | --: | --: | --: | --: |
| Until the last client has an event, ms | 15.1 ±5% | 13.6 ±3% | **10.7** ±3% | **10.5** ±5% | 14.0 ±6% | 13.7 ±7% | 14.0 ±7% |
| CPU for one event to all, ms | 17.0 ±11% | 15.3 ±4% | **11.6** ±7% | **11.4** ±7% | 15.5 ±8% | 15.5 ±6% | 15.5 ±5% |
| Memory for a client, KB | 35.9 ±2% | 38.3 ±3% | 26.3 ±11% | **14.1** ±22% | 35.3 ±18% | 35.6 ±6% | 41.8 ±6% |

<!-- /events -->

**Hino is behind Express, Fastify and Hono here**, and ties with Nest. It takes 17.0 ms of processor time for one event to all, Hono
15.3 ms and Express 11.4 ms. Express also needs less than half of the memory for each client; its events are written by
hand to Node's response.

A CPU profile of the server, taken on 2026-12-27 with Node 26.15.1, shows where the time goes: 90.7% in
Node's sockets and streams (writing to the sockets alone is 63.8%), 3.3% in Hono, 2.8% in Hino. The best
change found, writing each event's text in Hino and not through Hono's `writeSSE()`, saved about 3% of the
CPU time in 40 alternating pairs of runs. That is too little to keep a copy of Hono's framing in step with
Hono, so it was not made.

## Where Hino is behind

| | Hino | The fastest | Why | Can it be better? |
|---|---:|---:|---|---|
| A thrown error | 30,742 | Fastify, 53,875 | a copy for the log, also without a log | yes, without a log |
| Upload in memory | 36.1 | Fastify, 88.1 | `formData()` copies the body | perhaps; until then use `uploadParts()` |
| Upload as it comes | 70.5 | Fastify, 106 | from Node's stream to a web stream | done in 0.56.1, see below |
| Five middleware | 53,108 | Fastify, 64,887 | Hono's middleware, as we guess | not in Hino |
| Small JSON body | 42,185 | Fastify, 49,625 | the adapter for Node, as we guess | not in Hino |
| Invalid body | 28,832 | Fastify, 31,983 | not found | not known |
| 1 MB as a stream | 1,486 | Express, 1,732 | not found | not known |
| CPU for an event to 1,000 clients | 17.0 ms | Express, 11.4 ms | Node's sockets and streams, 91% of the profile | about 3%, not taken |

This table has only differences that the rule shows. The p99 of a row and of an order is a tie by it, and Hino has the highest median
in both: see [Latency](#latency).

### Since these were measured

Two rows changed in 0.56.1. Measured on 2026-12-27, 0.56.0 against 0.56.1, `hino` alone, ten rounds of
each, on a machine with other work going on (16% busy at the median), so compare the two columns with each
other and not with the tables above.

| | 0.56.0 | 0.56.1 | |
|---|---:|---:|---|
| `uploadParts()`, uploads a second | 68 | 97 | +41%, and no overlap between the rounds |
| `uploadParts()`, CPU time of one, ms | 20.1 | 14.6 | -28% |
| 404, a second | 50,657 | 52,448 | CPU time 4% less, within the spread |
| A thrown error, a second | 40,125 | 43,034 | CPU time 6% less, within the spread |
| Invalid body, a second | 26,543 | 26,930 | CPU time 7% less, within the spread |

The uploads are faster because `uploadParts()` now reads Node's own request where nothing else has touched
the body. The error answers give the server a plain object of headers. Two other ideas were measured and
left: not making the log's copy of an error where no log is written shows no difference now (42,495 a
second with the check, 42,814 without), and throwing a `ValidationException` without its stack trace would
save 1.6 µs of about 39 µs, 4%, and take the stack from `renderProblem`.

## What this means for a choice

- **Your requests read a database, as most do:** do not choose by speed. Choose by how you want to
  write the application: see [Hino and other frameworks](comparison.md).
- **Your service does little but HTTP**, such as a gateway or a small endpoint with very many requests: Fastify is the
  safest choice for speed on Node.
- **You take many large uploads:** Fastify again, or `uploadParts()` in Hino.
- **You have an application on Express:** its speed is seldom a reason to leave. Turn off the ETag if nobody uses it,
  and look at the order of the routes if there are hundreds.
- **You use Nest on Express, the default:** the Node adapter gives 60% more in the small JSON, with the same controllers. Look also at the
  validator.
- **You use Hono, and think about Hino:** speed on Node is no reason against it, unless you throw many unexpected errors. Nor is it a reason
  for it.

## What the numbers do not show

- **One machine and one system.** It is a desktop processor with Windows. The order can be another on Linux or on a small
  virtual server.
- **One process** for each server, on two fast cores, and a client on the same machine. There is no real network, no TLS and no proxy.
- **An artificial load.** The same request again and again is not what users send.
- **A few seconds for each measurement**, five times. A leak or a slow garbage collection after hours would not be seen.
- **These versions.** Each of the frameworks can be faster or slower in its next one.
- **Only Node.** Nothing here says how Hono and Hino do on Bun, Deno or Cloudflare Workers.

## Run it yourself

In a clone of the repository, with Docker for PostgreSQL:

```bash
pnpm install
pnpm bench:frameworks --check     # only the tests of every version
pnpm bench:frameworks             # everything; it took more than two hours here
pnpm bench:frameworks --profile   # the CPU profiles, after it
pnpm bench:frameworks --report    # the tables and charts of this page
```

The [description of the benchmark](https://github.com/pavlovt/hino/blob/main/bench/frameworks/README.md) says how each version is built
and what makes a measurement count.

## Versions

<!-- versions -->

|  | Packages |
| --- | --- |
| Hino | hinojs 0.48.0, @standard-schema/spec 1.1.0, hono 5.0.5, @hono/node-server 2.2.0, @fastify/busboy 3.2.7 |
| Hono | hono 5.0.5, @hono/node-server 2.2.0, @hono/zod-validator 0.9.2 |
| Hono, body limit by Content-Length | hono 5.0.5, @hono/node-server 2.2.0, @hono/zod-validator 0.9.2 |
| Hono, body limit by Content-Length and synchronous Zod | hono 5.0.5, @hono/node-server 2.2.0, @hono/zod-validator 0.9.2 |
| Fastify | fastify 5.12.10, fastify-type-provider-zod 7.0.0, @fastify/multipart 10.1.10, @fastify/sse 0.7.0 |
| Fastify, JSON Schema | fastify 5.12.10, @fastify/multipart 10.1.10, @fastify/sse 0.7.0 |
| Express | express 5.3.0, multer 2.5.0 |
| Express without ETag | express 5.3.0, multer 2.5.0 |
| NestJS on its Node adapter | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-node 12.7.6, reflect-metadata 0.2.2, rxjs 7.8.2 |
| NestJS on Fastify | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-fastify 12.7.6, @fastify/multipart 10.1.10, reflect-metadata 0.2.2, rxjs 7.8.2 |
| NestJS on Express | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-express 12.7.6, reflect-metadata 0.2.2, rxjs 7.8.2 |
| NestJS on its Node adapter, class-validator | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-node 12.7.6, reflect-metadata 0.2.2, rxjs 7.8.2, class-validator 0.15.1, class-transformer 0.5.1 |
| NestJS on Fastify, class-validator | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-fastify 12.7.6, @fastify/multipart 10.1.10, reflect-metadata 0.2.2, rxjs 7.8.2, class-validator 0.15.1, class-transformer 0.5.1 |
| NestJS on Express, class-validator | @nestjs/common 12.7.6, @nestjs/core 12.7.6, @nestjs/platform-express 12.7.6, reflect-metadata 0.2.2, rxjs 7.8.2, class-validator 0.15.1, class-transformer 0.5.1 |

<!-- /versions -->
