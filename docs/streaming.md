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

## The response schema

A `response` schema describes one event. Every event's data is passed through it, as a
JSON route's result is, so fields that are not in the schema are not sent.

```ts
const summary = { ...byId, response: z.object({ text: z.string() }) }
```

## Errors

- **Before the first event**, an error is an ordinary HTTP error. So look things up and
  throw `NotFoundException` before the first `yield`, and the client gets a `404` problem
  document. For this, Hino reads the first event before it sends the status.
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
stream is refused with a `503`.

```ts
const app = await createApp({ controllers, streamGrace: 5_000 })
```

Read the signal before you wait for it: a handler that starts to listen after the signal
has aborted is never told.

```ts
if (!signal.aborted) await once(signal, 'abort') // once() is from node:events
```

## Request-scoped providers

On a stream, `onRequestEnd` is called when the stream ends, not when the handler returns.
See [Dependency injection](dependency-injection.md#the-end-of-a-request).

## Reading a stream

The [typed client](client.md#streams) returns an async iterable of the events' data. In a
browser without it, `EventSource` reads a `GET` stream, and `fetch` reads any.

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

- No heartbeat. A proxy that closes idle connections needs an event now and then; yield
  one from the handler.
- No replay. `Last-Event-ID` is a request header like any other: read it from
  `input.headers` and decide what to send.

## Example

The [streaming example](../examples/streaming/app.ts) has a route that sends server-sent events from an async
generator, with a test that reads the stream.

All the examples are described in [Examples](examples.md).
