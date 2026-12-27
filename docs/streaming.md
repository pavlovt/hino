# Streaming

A route with `@Sse()` answers with a stream of
[server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html): the
text of a language model as it is written, progress of a long job, a feed of changes. For a
connection on which the client sends too, see [WebSockets](websockets.md).

```ts
import { Controller, type Input, inject, Post, Sse } from 'hinojs'

const byId = { params: z.object({ id: z.coerce.number() }) }

@Controller('posts')
class PostController {
  private posts = inject(PostService)

  @Sse()
  @Post(':id/summary', byId)
  async *summary({ params, signal }: Input<typeof byId>) {
    for await (const text of this.posts.summarise(params.id, signal)) {
      yield { text }
    }
  }
}
```

The handler is an async generator. Each value it yields is one event, with the value as
JSON:

```
data: {"text":"Hino is"}

data: {"text":" an application layer"}
```

`@Sse()` goes with any route decorator. Middleware, guards and validation run as on every
route, before the stream starts. The status is `200`, also for `@Post`, and `@HttpCode()`
does not change it: the stream has begun by the time a status is sent.

**The client waits until the first `yield`.** The status and the headers go out with the first event,
so a handler that has nothing to say for a while looks like a connection that hangs. See
[A stream that begins quietly](#a-stream-that-begins-quietly).

In Nest, `@Sse()` returns an Observable. In Hino it returns an async iterable, and any
object with `Symbol.asyncIterator` will do, so a handler can also return the stream of an
SDK as it is.

## Named events

`sse()` gives an event a name, an id or a retry time:

```ts
import { Controller, Get, Sse, sse } from 'hinojs'

@Controller('chat')
class ChatController {
  @Get('answer')
  @Sse()
  async *answer() {
    yield { text: 'Hello' } // data: {"text":"Hello"}
    yield sse({ event: 'done', id: 42, data: { total: 1 } }) // event: done, id: 42
  }
}
```

## A stream that begins quietly

Hino reads the first event before it sends the status, so that [an error before it](#errors) is still
an ordinary HTTP error. Until then `fetch` does not return, an `EventSource` stays in `CONNECTING`,
and a proxy may give up. A handler that waits for its first event says that it is there with
`ssePing`, once it has looked up what it might refuse:

```ts
import { Controller, Get, type Input, inject, NotFoundException, Sse, ssePing } from 'hinojs'

const oneJob = { params: z.object({ id: z.coerce.number() }) }

@Controller('jobs')
class JobController {
  private jobs = inject(JobService)

  @Get(':id/progress', oneJob)
  @Sse()
  async *progress({ params, signal }: Input<typeof oneJob>) {
    const job = await this.jobs.find(params.id)
    if (!job) throw new NotFoundException() // still a 404
    yield ssePing // now the status and the headers go out
    for await (const step of this.jobs.follow(job, signal)) yield { step }
  }
}
```

It is sent as a comment, `:`. A client gets no event for it, the typed client has it neither in its
events nor in their type, and no `response` schema applies. Yield it now and then to keep a proxy from
closing a quiet stream. `EventLog` needs none: it sends an id at once, and one every `heartbeat`.

## Resuming after a lost connection

A client that reconnects sends the id of the last thing it got as `Last-Event-ID`;
`EventSource` does that by itself. An `EventLog` keeps the last events of a feed and gives
each one an id, so a route can send what was missed and then carry on:

```ts
import { Controller, EventLog, Get, type Input, Sse } from 'hinojs'
import { z } from 'zod'

const orders = new EventLog<{ orderId: number; userId: string }>({ size: 500 })
// Where an order changes: orders.add({ orderId: 7, userId: 'ana' })

const resume = {
  headers: z.object({ 'last-event-id': z.string().optional() }),
  // For the first connection of an EventSource, which cannot set a header.
  query: z.object({ lastEventId: z.string().optional() }),
}

@Controller('orders')
class OrderFeed {
  private list = inject(OrderList)

  /** The current state, and where the stream goes on from it. */
  @Get('')
  async state() {
    // Taken before the state is read: a change in between comes twice, never not at all.
    const lastId = orders.lastId
    return { lastId, list: await this.list.all() }
  }

  @Get('events', resume)
  @Sse()
  async *events({ headers, query, signal }: Input<typeof resume>) {
    // The header wins: it is what a reconnecting EventSource knows, the URL is from the start.
    yield* orders.read(headers['last-event-id'] || query.lastEventId, signal, {
      filter: (order) => order.userId === 'ana',
    })
  }
}
```

- **Nothing is lost or sent twice** between the replay and the live events: both are read
  from the same list, in order. Without an id the stream starts with the next event.
- **Say what a caller may not see with `filter`**, not with an `if` around the events. The log
  then knows that a reader is past an event that was left out.
- **Ids without data.** `read()` sends an id at once when a client connects, and one every
  `heartbeat` milliseconds (15000 by default) with the id of the newest event it has dealt
  with. A client takes such an id and gets no event for it. So a client that has seen
  nothing can still resume, a quiet one is not left behind by events for others, the
  response headers go out at once on a quiet feed, and a proxy does not close the idle
  connection. They are `SseId` objects among the events: yield them as they are. A handler
  that changes the events does that for the `SseMessage` ones only.
- **What cannot be resumed is a `410 Gone`**: an id older than the log keeps, an id that the
  log never gave, or one from before a restart or from another instance. A reader so slow
  that the log drops what it was to get next gets the same, as the `error` event. The client
  has then missed events: it loads the state again and connects with the `lastId` of that.
  A burst of more than `size` events within one heartbeat can do this to a client that was
  to get none of them.
- **Guards run on every connection.** The log knows nothing of callers. The ids say how many
  events the log has had, so a shared log tells a caller how busy the others are. `size` is shared
  as well: a busy tenant pushes the events of the others out, and they get the `410`. Where that
  matters, keep [a log for each](#a-log-for-each-tenant-or-user).
- `event.data` is kept as it was given. Do not change it after `add()`.

### A log for each tenant or user

`EventLogs` is an `EventLog` for each key. Its methods are those of a log, with the key first:

```ts
import { Controller, EventLogs, Get, type Input, Sse } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'

const orders = new EventLogs<{ orderId: number }>({ size: 500 })
// Where an order changes: orders.add(order.tenantId, { orderId: order.id })

const resume = { headers: z.object({ 'last-event-id': z.string().optional() }) }

@Controller('orders')
class OrderFeed {
  private list = inject(OrderList)

  @Get('')
  async state(_input: Input, c: Context) {
    const { tenantId } = CurrentUser.get(c)
    const lastId = orders.lastId(tenantId) // before the state is read
    return { lastId, list: await this.list.of(tenantId) }
  }

  @Get('events', resume)
  @Sse()
  async *events({ headers, signal }: Input<typeof resume>, c: Context) {
    yield* orders.read(CurrentUser.get(c).tenantId, headers['last-event-id'], signal)
  }
}
```

| Option | Default | |
|---|---|---|
| `size` | 1000 | how many events each log keeps |
| `maxLogs` | 1000 | how many logs without an open stream are kept. For one more, the one of them that was not used for the longest time goes |
| `maxEvents` | 100000 | how many events all of them keep together. For one more, the longest log loses its oldest |

- **The key must come from who is signed in**, as `CurrentUser.get(c)` does here, and never from the
  client: a key from the URL, the query, a header or `last-event-id` lets a caller read the events of
  others, and make logs until those of others are dropped. An empty key is an error, so that a missing
  tenant is not a feed that all of them share.
- **The ids of one key say nothing about another**, and an id of one is refused by the others.
- **A log is made when its key is first used**, by `add`, `read` or `lastId`. A client whose log was
  dropped gets the `410` of an id that is too old, and does the same: it loads the state again.
- **A log with an open stream is never dropped**, and does not count for `maxLogs`.
- **Over `maxEvents` the longest log pays, whoever adds.** So a busy key cannot push out the events of one
  that keeps few. A quiet key that has gathered the most events is the longest too, and loses its oldest
  to the others until it is as short as they are. Each log keeps its newest event, so a client that keeps
  up loses nothing. With `maxEvents` at `size` times the number of keys, no log pays for another.
- **`maxEvents` counts events, not bytes.** What an event weighs in memory is not known without writing
  it out for each `add`. Put an id and what changed in an event, and not a document: 100000 events of 200
  bytes take about 40 MB.

### Clients

In a browser with `EventSource`, which reconnects by itself and gives up after a refusal
such as the `410`:

```ts
async function follow() {
  try {
    const answer = await fetch('/orders')
    const { lastId, list } = (await answer.json()) as { lastId: string; list: string[] }
    show(list)
    const source = new EventSource(`/orders/events?lastEventId=${encodeURIComponent(lastId)}`)
    source.onmessage = (message) => apply(JSON.parse(message.data))
    source.onerror = () => {
      // While it is CONNECTING the browser retries by itself, with the last id as a header.
      // CLOSED is a refusal: load the state again and start over.
      if (source.readyState === EventSource.CLOSED) setTimeout(follow, 1000)
    }
  } catch {
    setTimeout(follow, 1000)
  }
}
```

With the [typed client](client.md#streams), which does not reconnect by itself:

```ts
import { ClientError, type ClientManifest, createClient } from 'hinojs/client'

// The controller's type, which an application takes with `import type` from its server.
declare class OrderFeed {
  state(): Promise<{ lastId: string; list: string[] }>
  events(): AsyncGenerator<{ orderId: number }>
}
declare const manifest: ClientManifest

const client = createClient<{ orders: typeof OrderFeed }>(manifest, { baseUrl: '/' })

async function follow() {
  let last: string | undefined
  while (true) {
    try {
      if (last === undefined) {
        const state = await client.orders.state()
        show(state.list)
        last = state.lastId
      }
      const events = await client.orders.events(
        {},
        { headers: { 'last-event-id': last }, onEventId: (id) => (last = id) },
      )
      for await (const order of events) apply(order.orderId)
    } catch (error) {
      // Events were missed: forget the id, and the state is loaded again.
      if (error instanceof ClientError && error.status === 410) last = undefined
      else if (error instanceof ClientError && error.status < 500) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
```

**With several instances** a client may reconnect to another process, and every `410` would
send it to load again. Keep the events in your database with an ascending number as their
id, and read them with "greater than the last one sent" in a loop, for the replay and the
live events alike. Subscribe to the wake-up (Redis, `LISTEN`) before the first query, and
refuse an id that is older than the oldest row you keep. Numbers that a database gives out
can be committed out of order, so give them out under a lock for each feed, or a reader
may step over an event.

## The response schema

A `response` schema describes one event. Every event's data is passed through it, as a
JSON route's result is, so fields that are not in the schema are not sent.

```ts
const summary = { ...byId, response: z.object({ text: z.string() }) }
```

## Errors

- **Before the first event**, an error is an ordinary HTTP error. So look things up and
  throw `NotFoundException` before the first `yield`, and the client gets a `404` problem
  document. For this, Hino reads the first event before it sends the status; `ssePing` counts
  as one.
- **After the first event** the status is already sent. The stream ends with an event
  named `error` whose data is the problem document, built the same way as for any other
  route: an `HttpException` as it is, `mapError` for your own errors, and a `500` without
  detail for anything else, which is logged.

```
event: error
data: {"type":"about:blank","title":"Internal Server Error","status":500}
```

## When the client goes away, and shutdown

`input.signal` is an `AbortSignal` that aborts when the work should stop:

- when the client disconnects, and
- when the app starts to close.

Pass it to whatever the handler waits for: `fetch`, a model SDK, a database driver.

When the client disconnects, Hino stops reading from the generator and calls its
`return()`, so a `finally` block in the handler runs. A generator can only stop where it
is waiting, so the `finally` runs as soon as what it waits for settles; the signal is what
makes that happen at once.

When the app closes (`app.close()`, or `SIGTERM` under `listen()`), the signal aborts
first. A handler that then finishes by itself can still send its last events. A stream
that is still open after `streamGrace` milliseconds (2000 by default) is ended, and a new
stream is refused with a `503`. A handler that still waits for its first event has the same time,
and a stream that begins after it is ended at once. So is the stream of a handler that had not
returned its iterable yet when the app closed, if nothing else kept the close waiting.
The grace is one for the whole close: a `finally` gets what is left of it, and nothing once it is over, as with
a client that does not read.

```ts
const app = await createApp({ controllers, streamGrace: 5_000 })
```

Read the signal before you wait for it: a handler that starts to listen after the signal
has aborted is never told.

```ts
if (!signal.aborted) await once(signal, 'abort') // once() is from node:events
```

## HEAD

A `HEAD` on the route of a `@Get()` stream has the status and the headers of the `GET`. The handler
runs up to its first event, because it may still refuse. Then `input.signal` aborts and the generator
is ended, so nothing after the first `yield` runs, apart from a `finally`. The answer to a `HEAD`, and to a first
event that the schema refuses, waits for that `finally`, at most `streamGrace` milliseconds; `streamGrace: 0` does
not wait.

## Guards

The guards run once, before the stream begins. What changes later, such as a role that is taken away,
does not end an open stream. In a stream that lasts, ask again before an event that matters:
`(await this.access.of(c)).can('order', 'read', order)` asks [the application's rule](permissions.md#the-rule)
anew with every call, once the first event is sent.

## Request-scoped providers

On an `@Sse()` stream, `onRequestEnd` is called when the stream ends, not when the handler returns. For a
`Response` that streams (see [Other streams](#other-streams)) it is called when the `Response` is returned.
See [Dependency injection](dependency-injection.md#the-end-of-a-request).

It is called after the generator has finished, `finally` included, so what the handler uses there is not given
back yet, also when the client has left. A handler that does not hear the signal is waited for up to
`streamGrace` milliseconds after it was told to end. Then the request ends without it, and `onRequestEnd` gives back
what the handler may still use. What `return()` throws, from a `finally` for example, is logged.

## Reading a stream

The [typed client](client.md#streams) returns an async iterable of the events' data, and
reports the ids with `onEventId`. In a browser without it, `EventSource` reads a `GET`
stream, and `fetch` reads any. [Resuming](#resuming-after-a-lost-connection) shows both.

In a test, read the body:

```ts
const response = await app.request('/posts/1/summary', { method: 'POST' })
expect(await response.text()).toBe('data: {"text":"Hino is"}\n\n')
```

## Other streams

`@Sse()` is for events. For a file, a download, or another format, return a `Response`
from the handler, for example one made with `stream()` from `hono/streaming`. An `@Sse()`
handler may return a `Response` too, and it is sent as it is.

## What it does not do

- No heartbeat of its own, except with `EventLog`. A proxy that closes idle connections
  needs something now and then: `yield ssePing` from the handler.
- No replay across instances or restarts: `EventLog` is in memory, as said above. The
  typed client does not reconnect by itself.

## Example

The [streaming example](../examples/streaming/app.ts) has a route that sends server-sent events from an async
generator, with a test that reads the stream.

All the examples are described in [Examples](examples.md).
