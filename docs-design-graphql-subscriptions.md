# Design: M45 part 5, GraphQL subscriptions

For the builder (Opus). It replaces "Part 5: subscriptions" of `docs-design-graphql.md` (lines 526 to 576),
which was written before M44 and part 4 were built; where the two differ, this one counts, and section 11 says
why. Line numbers are of the worktree `m45-4` at `b437016`.

## 0. What was checked, and how

- **`graphql-sse` protocol**: `PROTOCOL.md` of `enisdenjo/graphql-sse`, `master`, fetched on 2026-12-27
  (https://raw.githubusercontent.com/enisdenjo/graphql-sse/master/PROTOCOL.md), and `src/client.ts` and
  `src/handler.ts` of the same tree (package version 2.6.4). Read, not from memory:
  - distinct connections mode: the request is GraphQL over HTTP; the answer is `text/event-stream`; "validation
    steps that run before execution MUST report errors through an accepted SSE connection by emitting `next`
    events"; events are `next` (data: an `ExecutionResult`) and `complete`; `complete` should carry an empty
    `data:` line; the client ends a stream by closing the connection.
  - the client sends `POST`, `accept: text/event-stream`, `content-type: application/json; charset=utf-8`
    (`client.ts:534`, `919`); an answer that is not `ok` is a `NetworkError` (926), and a `NetworkError` is tried
    again, 5 times by default (304, 570-576); **an event with another name than `next` or `complete` throws**
    `Unexpected message event` (the `switch` near 975); a stream that closes without `complete` while a result
    is awaited is a `NetworkError`, so the client connects again (near 990).
  - the reference handler chooses the mode with `accept === 'text/event-stream'` (741), writes `:\n\n` at once
    to flush the headers (516) and every 12 seconds (519).
- **`graphql-ws` protocol**: `PROTOCOL.md` of `enisdenjo/graphql-ws`, `master`, fetched the same day. Only its
  outline was read (`graphql-transport-ws`, `ConnectionInit` with a timeout, `Subscribe`/`Next`/`Error`/
  `Complete`, close codes 4400, 4403, 4409, 4429). It is not built, so nothing here depends on it.
- **`graphql` 16.15.0**, `node_modules/graphql/execution/subscribe.js` and `mapAsyncIterator.js`:
  - `subscribe(args)` (170) awaits `createSourceEventStream(args)`; a result that is not an async iterable is
    returned as it is (`{ errors }`, no `data`); else each event runs `execute({ ...args, rootValue: payload })`
    (183), so `fieldResolver` and `contextValue` are those of `args`.
  - the event source is `fieldDef.subscribe ?? exeContext.subscribeFieldResolver` (372-376), called with
    `(rootValue, args, contextValue, info)`. Whatever it throws is made a located `GraphQLError` with `path`
    and `originalError` (385) and comes back as `{ errors: [error] }` (301). A value that is no async iterable
    is a plain `Error` (291), so `subscribe()` **rejects**.
  - `mapAsyncIterator`: `next()` awaits the source and then the execution, one event at a time; when the source
    rejects, `next()` rejects (no result with `errors`); `return()` calls the source's `return()`.
  - `SingleFieldSubscriptionsRule` is in `specifiedRules`, so a subscription has one root field already.
- **GraphiQL 4.1.2**, the pinned file itself (`graphiql@4.1.2/graphiql.min.js` from jsDelivr, 1066442 bytes,
  the size `PLAN.md` has): the fetcher is called as `fetcher({ query, variables, operationName }, { headers,
  documentAST })`; its awaited result is taken as an observable (has `subscribe`), else as an async iterable
  (`Symbol.asyncIterator in value`), which it reads with `for await` and stops with
  `value[Symbol.asyncIterator]().return()`; else as one result.
- **Not run**: no test, build or type check. Not verified: that `readEvents` of `hinojs/client`
  (`src/client/index.ts:299`) reads an event with an empty `data:` (see section 10).

## 1. Decisions in one place

1. **Server-sent events, on the endpoint itself, in the distinct connections mode of `graphql-sse`.** One
   `POST` is one operation. No single connection mode, no `GET`, no `graphql-ws`.
2. `subscriptions?: boolean | SubscriptionOptions`, **off by default**.
3. A subscription method returns an async iterable, and **what it yields is the value of the field**.
4. Guards: the endpoint's with the request, the field's once at the start (`guardField`). None for each event.
5. Rights that are withdrawn: `maxAge` (an hour) cuts every stream, and `Subscriptions.disconnect(caller)` cuts
   a caller's streams on every instance. A cut stream gets **no `complete`**, so its client comes again and the
   guards see it again. A source that ends gets `complete`.
6. Limits: 1000 streams for an instance and endpoint (`503`), 10 for a caller or 100 for an address (`429`).
7. A comment line at once and every 15 seconds.
8. A client that takes only `text/event-stream` gets every refusal of GraphQL as one `next` event with status
   `200`; a client that also takes JSON gets them as JSON with their status, as today.
9. A failure never writes `event: error`: it is a `next` event with `errors`, then `complete`.
10. Depth, tokens, root fields, introspection, the application's rules, `cost` and the body limit apply to a
    subscription with no code of their own: they are decided before `subscribe()`.
11. Events between instances are the application's, through `EventBus.broadcast()` and `events({ transport })`.
    The entry adds `feed()`, which makes an async iterable of a listener.
12. The stream loop of `@Sse()` is not copied: it becomes one internal function that both use.

## 2. The public API

```ts
// hinojs/graphql, new exports
export interface SubscriptionOptions {
  /** Most open streams of this endpoint in this instance. Default 1000. Over it: 503. */
  max?: number
  /** Whose a stream is: the id of the caller that the guards found. For `maxPerCaller` and `disconnect()`. */
  caller?: (c: Context) => string | number | null | undefined | Promise<string | number | null | undefined>
  /** Most open streams of one caller in this instance. Default 10 for a caller that `caller` names, 100 for an address. Over it: 429. */
  maxPerCaller?: number
  /** Milliseconds after which a stream is cut, a little earlier for some, so that its client comes again and the guards see it again. Default 3600000; `false` for none. */
  maxAge?: number | false
  /** Milliseconds between comment lines on a quiet stream. Default 15000. */
  heartbeat?: number
  /** Carries `disconnect()` to the other instances: `redisTransport(redis, { channel: 'app:graphql' })`. A channel of its own. */
  transport?: EventTransport
}

// GraphqlOptions, one new option
subscriptions?: boolean | SubscriptionOptions

/** Injectable. `inject(Subscriptions).disconnect(user.id)` where a user is signed out or loses a right. */
export class Subscriptions {
  /** Cuts every stream of the caller, in every endpoint, on every instance. Needs `caller`. */
  disconnect(caller: string | number): Promise<void>
}

/**
 * An async iterable of what a listener hears. `listen` is called at once, with `push`, and returns what
 * removes the listener: `feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))`.
 * It ends, and removes the listener, when the stream does. `buffer` is how many events may wait for a client
 * that reads slowly, 100 by default; with more, the stream is cut.
 */
export function feed<T>(
  c: Context,
  listen: (push: (event: T) => void) => () => unknown,
  options?: { buffer?: number },
): AsyncIterableIterator<T>

/** Aborts when the stream of this request ends: the client left, the app closes, `maxAge`, `disconnect()`. */
export function signalOf(c: Context): AbortSignal

// GraphqlCode gains 'UNAVAILABLE' (503).
```

A method of a subscription: `(args, c, info)`, as every root field, with `@Subscription()` in a `@Resolver()`
class or by its name in a plain class. It returns an async iterable, or a promise of one.

### The example (goes into `examples/graphql` and the guide)

```ts
const ReviewAdded = createEvent<Review>('review.added')

const schema = buildSchema(`
  type Review { id: ID!  bookId: ID!  stars: Int!  text: String }
  type Query { reviews(bookId: ID!): [Review!] }
  type Mutation { addReview(bookId: ID!, stars: Int!, text: String): Review }
  type Subscription { reviewAdded(bookId: ID!): Review }
`)

@Resolver()
class ReviewResolvers {
  private reviews = inject(Reviews)
  private bus = inject(EventBus)

  @Query() reviews(args: { bookId: string }) { return this.reviews.of(args.bookId) }

  @Mutation() @Roles('reader')
  async addReview(args: { bookId: string; stars: number; text?: string }) {
    const review = await this.reviews.add(args)
    await this.bus.broadcast(ReviewAdded, review)      // every instance hears it
    return review
  }

  @Subscription() @Roles('reader')
  async *reviewAdded(args: { bookId: string }, c: Context) {
    for await (const review of feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))) {
      if (review.bookId === args.bookId) yield review  // the value of the field, not { reviewAdded: review }
    }
  }
}

const app = await createApp({
  plugins: [
    auth({ ... }),
    events({ transport: redisTransport(redis, { channel: 'app:events' }) }),
    graphql({
      schema,
      resolvers: [ReviewResolvers],
      guards: [SignedIn],
      fieldGuards: [RolesGuard],
      subscriptions: { caller: (c) => CurrentUser.get(c).id },
    }),
  ],
})

// where the session ends
await inject(Subscriptions).disconnect(user.id)
```

The request and the answer:

```
POST /graphql
content-type: application/json
accept: text/event-stream
authorization: Bearer ...

{"query":"subscription ($id: ID!) { reviewAdded(bookId: $id) { stars text } }","variables":{"id":"7"}}

HTTP/1.1 200
content-type: text/event-stream
cache-control: no-cache

:

event: next
data: {"data":{"reviewAdded":{"stars":5,"text":"Good"}}}

:

event: complete
data:
```

A browser reads it with the `graphql-sse` client (`createClient({ url: '/graphql', headers })`), with any
client that posts with `fetch`, or in GraphiQL.

## 3. The request: which answer a client gets

`handle()` of `src/graphql/request.ts` stays one function. Two things are read from `Accept`:

- `streams`: it lists `text/event-stream` (by name; `*/*` does not count: a client that did not ask for a stream
  cannot read one that never ends).
- `only`: `streams`, and none of `ANSWERS` (`request.ts:19`) is listed. This is the `graphql-sse` client.

With `subscriptions` off nothing changes: `text/event-stream` alone is the `406` of today, a subscription is the
`400` of today (`request.ts:153`). With it on:

| | a query or a mutation | a subscription |
| --- | --- | --- |
| `only` | runs; the answer is one `next` and `complete` | a stream |
| `streams` and JSON | JSON, as today | a stream; a refusal is JSON with its status |
| JSON alone, `*/*`, no header | JSON, as today | `406`, "The answer to a subscription is text/event-stream" |

**Refusals for an `only` client.** `answer()` (`request.ts:68`) is the one place every answer goes through. For
an `only` client, an answer with status `200`, `400` or `422` is written as status `200`,
`content-type: text/event-stream`, `cache-control: no-cache`, and the fixed body
`event: next\ndata: <the same JSON>\n\nevent: complete\ndata:\n\n`. It is an ordinary response, not a stream:
nothing is held, counted or registered. Every other status stays what it is, with its JSON body: `401`/`403`
of the endpoint's guards (they answer before the router), `405`, `406`, `413`, `415`, `429`, `500`, `503`. The
log lines and `PROBING` warnings do not change.

**A subscription, after `runner.check` and `cost` have passed** (so after line 158):

1. The place: `max`, else `503` with `retry-after: 5` and `UNAVAILABLE`; the caller's key
   (`key:<id>`, else `address:<network>`, else `unknown`, the hub's rule, `src/ws/hub.ts:337`) and
   `maxPerCaller`, else `429` with `TOO_MANY_REQUESTS`. The place is taken now and given back when the stream
   is done or refused.
2. `streams.prepare(c)` (`src/http/sse.ts:107`): it sets the signal that `signalOf(c)` returns, and throws while
   the app closes, which is answered `503`, `UNAVAILABLE`. `streams.starting()` until the stream is open or
   refused, as `compileSse` does (344).
3. `subscribe({ schema: running, document, contextValue: c, variableValues, operationName, fieldResolver,
   subscribeFieldResolver, hideSuggestions })`.
4. A result without `next`: no stream. Errors with a `path` came from the field (a guard, the method): they go
   through `describeErrors` (the rule of M44 for hidden and shown errors, **not** `refusalOf`, which would show
   the message of any error) and are answered `200` with `{ data: null, errors }`. Errors without a `path` are
   GraphQL's own (variables, no such operation): `refuseAll(c, 422, ...)` as for `execute` today (163).
5. A rejection (the method returned no async iterable) goes to the `catch` of the route: logged, `500`.
6. An async iterable: the stream of section 4.

`subscribeFieldResolver` is made in `createRunner` beside `fieldResolver` (`run.ts:68`), from the rows of the
`Subscription` fields: `guardField(row, c)`, then `methods[member](args, c, info)` by its name at each call,
inside the same `noteValue`/`noted` as `fieldResolver`. `runnable()` (`purpose.ts:126`) also counts a field's
`subscribe` as a function of the schema and wraps it with `noting`.

**The value of the field.** `collectFields` (`table.ts:166-168`) no longer skips a `Subscription` method: its
entry in the table is `(source) => source`. GraphQL runs each event with what was yielded as the root value, and
asks the table for the field, which gives that value back. A field that has `resolve` in the schema gets what
was yielded as its `source`, which is GraphQL's own rule and M44's sentence. A field with `subscribe` in the
schema is not touched: there GraphQL's convention holds (the event is the root, and the field is read from it).

## 4. The stream

What the entry gives to the shared loop is an iterator of **finished strings**. It:

1. yields `:\n\n` at once, so the status and headers go out before the first event;
2. waits for the first of: the next result, `heartbeat` milliseconds since the last thing sent (then `:\n\n`),
   the signal of the stream;
3. for a result: its `errors` through `describeErrors(errors, c, document, name)`, then
   `event: next\ndata: ${JSON.stringify(result)}\n\n`;
4. before it asks for the next result: `renewRequest(c)` (section 6);
5. when the source is done: `event: complete\ndata:\n\n`, and ends;
6. when the source rejects: the error through `describeErrors([error], ...)` (so `mapError` and Hino's
   exceptions below 500 keep their code, anything else is logged once and is "Internal error"), one `next` with
   `{ data: null, errors }`, then `complete`, and ends. The client is not asked to come again for a fault that
   would repeat;
7. when the signal aborts, or `feed()` overflowed: ends **without `complete`**. An overflow is a `warn`,
   "A GraphQL subscription was cut: its client reads too slowly", with the operation's name.

In every one of these ends, and when the loop calls `return()`: the timers are cleared, the place is given back,
and `return()` of the source is called once (a rejection is swallowed). The request ends after it has settled, or
after `streamGrace` (0.55.0 did not wait, see section 13). A `next()` of the source
that is still pending is left with a `catch`.

**Cutting a stream** is `controller.abort()` and the loop's `stop()`: the first ends the iterator and tells the
method (`signalOf(c)`), the second wakes a write that a client does not read. It is used by `maxAge` and
`disconnect()`. `maxAge` is one timer for each stream, `unref`ed, at `maxAge * (0.9 + 0.1 * random)`, so that
streams opened together do not all return together.

**Shutdown.** The stream is one of the app's `Streams`: `close()` aborts the signal, the iterator ends without
`complete`, and the client connects to another instance. `streamGrace` and the `503` for a new stream hold as
for `@Sse()`.

**The client leaves.** As for `@Sse()`: the request's signal and `stream.onAbort` stop the loop.

**Headers.** Those of `@Sse()` (`streamSSE`), nothing more.

## 5. Guards, and rights that are withdrawn

- The endpoint's guards (the app's and `guards`) run with the request, before the body is read. A refusal is
  their `401` or `403`, whatever `Accept` says.
- The field's guards (`fieldGuards`, the class's, the method's) run once, in `subscribeFieldResolver`, with
  `ExecutionContext.field = { type: 'Subscription', name }`. A refusal is step 4 of section 3: `200` with
  `UNAUTHENTICATED` or `FORBIDDEN`, and no stream was opened.
- No guard runs for an event. A `@ResolveField()` guard inside the events runs once for the stream (the memo is
  by `c`), as once for a request. Reason: a guard reads what the endpoint's guard put on `c` at the start, so
  asking again would give the same answer and cost a run for each event.
- What bounds a decision in time is `maxAge`, and `disconnect(caller)` for the moment a right is withdrawn. Both
  cut without `complete`; the client connects again, and the guards answer for the caller as it is now.
- `disconnect()` throws without `caller` in the options of any endpoint, and for an empty caller, as
  `Sockets.disconnect()` does (`src/ws/hub.ts:488`). With `transport` it publishes
  `{ hino: 'graphql', v: 1, from: <id of this instance>, caller }`; every instance cuts its own. A message of
  another kind is ignored with one warning, as the hub does. With `caller` and without `transport` the boot
  writes the hub's warning (`hub.ts:535`), reworded, and `transport: memoryTransport()` silences it.
- State is for an app, not for an endpoint: a module `WeakMap<App, ...>` in `src/graphql/subscriptions.ts`
  holds the open streams by caller and the subscription to the transport, so two `graphql()` in one app share
  one `Subscriptions` and one subscription. The builder provides the class the way `sockets()` provides
  `Sockets`, without providing it twice; the unsubscribe runs at shutdown.

## 6. Request scope, loaders, cost

- The request scope is held for the stream (`holdRequest`) and `onRequestEnd` runs when it ends, as for
  `@Sse()`. The guide says: a request-scoped provider that holds a connection holds it as long as the stream.
- **A `Loader` forgets its rows between events.** A loader keeps a row for its request, and a stream is one
  request, so the second event would read the rows of the first, for up to an hour. New, internal, in
  `src/http/request-scope.ts`: `onRenew(c, run)` and `renewRequest(c)`; `Loader`'s constructor adds
  `onRenew(c, () => this.clear())` (`clear()` keeps what still waits, `src/loader/index.ts:118`). Events run
  one after another, so nothing is cleared under a running one.
- `cost` and `maxDepth` are for one event. `cost.ts:358` already takes the root type of the operation. The
  number of events is the application's: the entry has no rate of events.
- The rate limit counts the request that opens the stream. `OPERATION` is set as today, so the span has the
  name and `subscription` as its type, and ends with the stream (`whenRequestEnds`).

## 7. The core: three small internal changes

1. `src/http/sse.ts`: the part of `respond` from line 259 to 341 becomes
   `openEventStream(c, { iterator, first, opening, streams, logger, send, failed, opened })`. `compileSse` keeps
   what is its own (the first `next()`, `encode`, the schema, `HEAD`, the route's headers, `problemOf`) and
   calls it. `failed(error, c)` gives the message to write for an error, or nothing (the entry gives nothing:
   its iterator does not throw). `opened(stop)` hands the entry the loop's `stop`. **No test of `@Sse()`
   changes.** Stop and report if the cut cannot be made without changing one.
2. `App._streams`: the `Streams` of the app, internal (`app.ts:346` has it private).
3. `onRenew`/`renewRequest` of section 6, and the line in `Loader`.

## 8. GraphiQL

`page.ts` gets the fetcher below only when `subscriptions` is on; else the page is byte for byte today's.

- A subscription is recognised from `request.query`, parsed with `GraphiQL.GraphQL.parse` (not from `options.documentAST`,
  which can be of the text before the last keys: seen in a browser): the definition with `kind === 'OperationDefinition'`
  and `operation === 'subscription'` that `request.operationName` names, or the only operation.
- For it the fetcher returns an object `{ [Symbol.asyncIterator]() { return this }, next(), return() }`, **not
  an async generator**: GraphiQL's stop button calls `return()`, and a generator that waits in `read()` would
  only hear it with the next chunk. `return()` aborts the `fetch` and resolves `{ done: true }`; `next()`
  resolves `{ done: true }` after an abort.
- The request: as today, with `accept: 'text/event-stream, application/json'`. A JSON answer is yielded once.
  A stream is read from `response.body` with a `TextDecoder`: blocks end with an empty line, a line that begins
  with `:` is skipped, `next` yields `JSON.parse(data)`, `complete` ends. A stream that ends without
  `complete` yields `{ errors: [{ message: 'The stream ended. Run the subscription again.' }] }`. The page does
  not reconnect.
- If `page.ts` keeps a hash of its inline script for a `Content-Security-Policy`, it follows the script.

## 9. Build steps, in order

1. **Core.** Section 7. The existing tests of `test/http` for `@Sse()` pass unchanged; add the tests of
   `renewRequest` and the loader.
2. **One-event answers.** `streams`/`only` in `request.ts`, the fixed body in `answer()`, the `406` for a
   subscription without `text/event-stream`, the option and its checks in `index.ts` (numbers with `checkLimit`;
   `subscriptions` on and no `Subscription` type stops the boot). Subscriptions still refused.
3. **The stream.** `subscribeFieldResolver`, the `(source) => source` entry, `runnable()` for `subscribe`, the
   iterator of section 4, heartbeat, `complete`, the errors. New file `src/graphql/subscriptions.ts`.
4. **Limits and cuts.** `max`, `caller`, `maxPerCaller`, `maxAge`, `Subscriptions.disconnect()`, `transport`.
5. **`feed()` and `signalOf()`.**
6. **GraphiQL.** Section 8, then look at it in a browser on the example: a subscription shows two events, the
   stop button ends the request on the server.
7. **Example, guide, runtimes.** `examples/graphql` gets `reviewAdded` and its test. `docs/graphql.md`: a
   section "Subscriptions", and lines 160, 300 and 567 corrected. Another session is changing the structure of
   the documentation: look at it first, and leave `docs/coming-from-nest.md`, `docs/comparison.md`,
   `docs/streaming.md` and `docs/for-agents.md` as notes in `PLAN.md` if they are in its way.
   `test/runtimes/features.ts`: one subscription with two events, for Bun and Deno.
8. **Release.** 0.55.0 (new functionality, nothing breaks: the option is off by default), the changelog, and
   the "done" note of part 5 in `PLAN.md` with what differed from this design.

## 10. Tests that must exist

`test/graphql/subscriptions.test.ts`, with `app.request()` and a reader of the body:

- two events and `complete`, byte for byte, with the comment first; `content-type` and status; variables and
  `operationName`; an alias of the field; a plain class without `@Resolver()`; a field with `subscribe` in the
  schema; a field with `resolve` in the schema gets the yielded value as `source`;
- yielding the value gives the field; a nested `@ResolveField()` runs for each event;
- the table of section 3, each cell; with `subscriptions` off, the `400` and `406` of today;
- an `only` client: a syntax error, a validation error, a query over `maxDepth`, over `cost`, a body that is no
  JSON, each `200` with one `next` and `complete` and the code of today; `401` of the endpoint stays `401`; a
  query and a mutation as one `next` and `complete`;
- guards: the field's run once and not for each event; a refusal is `200`, `data: null`, `UNAUTHENTICATED` or
  `FORBIDDEN`, the method was not called, no place is taken; `fieldGuards` and `@Public()` on a subscription;
  a `@ResolveField()` guard runs once for a stream of three events;
- errors: a field that fails in one event is `null` with `errors` in that event, and the next event comes; a
  source that throws an `Error` is one log line, a `next` with `INTERNAL`, then `complete`; one that throws a
  `NotFoundException` keeps its code; a `GraphQLError` of the application keeps its message; a method that
  returns no async iterable is `500` and one log line; **no stream ever contains `event: error`**;
- the end: the client aborts and the source's `finally` runs; `app.close()` ends the stream without `complete`
  within `streamGrace` and a new one is `503`; `maxAge` (fake timers) ends without `complete`; in each case
  `onRequestEnd` ran once and the place is free;
- heartbeat: a comment after `heartbeat` of silence, none while events come faster;
- limits: `max` gives `503` with `retry-after`, `maxPerCaller` gives `429`, both free again after a stream
  ends; an address is counted when `caller` returns nothing;
- `disconnect()`: cuts the caller's streams and not another's; two apps with one `memoryTransport()`; throws
  without `caller`; a foreign message is ignored;
- `feed()`: the listener is added at the call and removed at the end, on abort and on `return()`; events that
  arrive before the first `next()` are kept; more than `buffer` cuts the stream with a `warn`;
- a `Loader` used in the events reads again for the second event; `renewRequest` without a loader does nothing;
- a subscription over the token, depth or root field limits never calls the method.

`test/graphql/page.test.ts`: the page with `subscriptions` has the stream fetcher, without it the page of today.
`test/types`: a `@Subscription()` method with a wrong second parameter does not compile.
`examples/graphql/app.test.ts`: a review added by a mutation arrives on an open subscription.

## 11. What was settled, and why

| Question | Settled | Reason |
| --- | --- | --- |
| Transport | SSE, distinct connections | One request is one operation, so the endpoint's guards, the body limit, depth, cost and the rate limit apply unchanged, with the cookie or token of a query. |
| `graphql-ws` | Not built | Its own handshake, authentication inside the socket, many operations on one context, a second set of limits. `guardField` already takes a key for that day. |
| Single connection mode | Not built | It is for HTTP/1 and `EventSource`: a reservation with a token, `PUT` and `DELETE`, operations by id. The guide says to serve HTTP/2, where the limit of six connections is gone. |
| `GET`, and so the browser's `EventSource` | Not taken | M44: a query in the URL is in every log, and a link of another site could ask for it. `EventSource` sends no headers and no body. |
| Default | Off | A stream holds a place and a request scope; an app of 0.54 with a `Subscription` type keeps its `400`. |
| Refusals for a stream-only client | `200` and a `next` event | The protocol says MUST, and its client tries a `4xx` again five times (read in `client.ts`). The sketch had them as ordinary answers. |
| Refusals for a client that takes JSON too | JSON with the status | It can read both, and the status says more. `hinojs/client` sends both types. |
| What stays a status | `401`, `403`, `413`, `415`, `429`, `500`, `503` | They are not GraphQL's validation; the reference handler answers its `authenticate` the same way, and a retry is right for `503`. |
| A stream needs `text/event-stream` by name | Yes, else `406` | A JSON client would wait for ever on an answer that does not end. |
| What a method yields | The value of the field | The method has the field's name and one type. With GraphQL's `{ field: value }`, yielding the value gives `null` without a word. The sketch had the root value; `docs/coming-from-nest.md` says the difference. |
| First bytes | `:\n\n` at once | A subscription may be quiet for minutes, and the client waits for the headers. `@Sse()` waits for the first event; here the entry gives it. |
| An error in the stream | `next` with `errors`, then `complete` | The client throws on any event but `next` and `complete`, so `@Sse()`'s `event: error` cannot be used. |
| A cut and an end | A cut has no `complete` | The client connects again after a close without `complete` and stops after one (read in `client.ts`). That is what `maxAge`, `disconnect()` and shutdown need. |
| Guards for each event | No | Section 5. |
| Withdrawn rights | `maxAge` and `disconnect(caller)` | What M33 settled for sockets, with its names: `caller`, `maxPerCaller`, `maxAge`, `transport`. The sketch had `most`, `perCaller` and `endSubscriptions(app, predicate)`, which could not reach another instance. |
| How `disconnect()` travels | A `transport` option | As `sockets()`. Through `EventBus` the entry would import `hinojs/events`, which needs Node's modules; the type alone costs nothing. |
| Limits | 1000, and 10 or 100 | The hub's numbers for a caller and an address; `max` is new, since a stream is cheaper to open than a socket. For an instance, as sockets are counted. |
| Heartbeat | 15 seconds, always | `EventLog`'s default, under the idle time of the usual proxies. The reference uses 12. |
| Events from other instances | `EventBus.broadcast()` | It exists, and the payload already travels as JSON. The entry carries no events itself. |
| `feed()` | Added | `EventBus` has `on()` and no iterator. The bridge is 30 lines that leak a listener or grow without bound when written by hand. |
| `signalOf()` | Added | A resolver has no `input.signal`, and `EventLog.read()` and a method that polls need it. |
| Replay, ids, `Last-Event-ID` | Not done | `EventLog` is of one process, and `fetch` sends no `Last-Event-ID`. The guide shows an argument `since`: call `feed()` first, read the store from `since`, then yield the feed without what was read. |
| Loaders | Cleared between events | Section 6. |
| The loop | One function for `@Sse()` and this | Its 80 lines hold the fixes of many reviews (a client that does not read, `close()`, the scope). |
| `@defer`, `@stream` | Not done | `graphql` 16 has neither. |

## 12. What is not done, said in the guide

`graphql-ws` and WebSockets; the single connection mode and `EventSource`; replay; a limit on the rate of
events; counts over all instances; a filter or `resolve` option on `@Subscription()` (filter in the method);
types of subscriptions for the front end (part 7). A sign-out between the endpoint's guard and the moment the
stream is registered is not seen by `disconnect()`; `maxAge` bounds it. `readEvents` of `hinojs/client` is not
changed here: whoever builds part 7 checks that it reads `complete` with its empty `data:`.

## 13. What the build changed

- **`caller` is asked after the guards of the field, and before the method** (section 3 had it before
  `subscribe()`). With `public: true` and `fieldGuards`, as in `examples/graphql`, nobody has found the user before
  that, so `caller` would throw or name nobody, and `disconnect()` would miss the stream. `max` is still counted
  first. A field with `subscribe` in the schema has no guard of its own and is counted right after `subscribe()`.
  What `caller` throws is then the error of the field.
- **`@skip` and `@include` on the root field of a subscription are refused with `422`.** Found by a test: without
  its one field `subscribe()` of `graphql` 16.15 throws a `TypeError`, and a client could cause a `500` and an
  error in the log. It is a validation rule in `limits.ts`, there only with `subscriptions` on.
- **`Subscriptions` is an `@Injectable()` class and no provider of the plugin**, since two plugins may not provide
  one token. The transports of several endpoints are all used, each object once.
- **The first comment is `open` of `openEventStream`**, not a value of the iterator. The function takes `send` and
  `open` in place of `first` and `opening`; the headers of the route and `HEAD` stay in `compileSse`.
- **The signal of the stream aborts at every end**, also after `complete` and after a refusal, so a `feed()` that the
  method has left open removes its listener.
- `feed()` throws outside of a subscription. A number over 2147483647 is refused, since a timer would end at once.
- On Workers `transport` stops the boot, as for `sockets()` and `events()`, and `caller` alone gives a warning.
- `maxPerCaller` counts for each endpoint, as `max` does; `disconnect()` is for all of them.
- `null` in a variable for an argument that is not nullable is `BAD_REQUEST` and not logged, for a query too.
- A listener that `feed()` cannot remove is an error in the log.
- A result that `JSON.stringify` cannot write ends the stream as an error of the source does.
- **0.56.0: `onRequestEnd` waits for the source.** In 0.55.0 it could run before the `finally` of the source, since
  `return()` was not awaited. It is now, for `streamGrace` at most (`Streams.release`), for `@Sse()` too.
- Not done: the look at GraphiQL in a browser, and the runs on Bun, Deno and `workerd`. No version was set.
