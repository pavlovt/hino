# Idempotency keys

A client that gets no answer to a payment does not know whether it was made. With an
idempotency key it can send the request again: the work is done once, and the second request
gets the answer of the first.

```ts
import { createApp, createContextKey, Post } from 'hinojs'
import { Idempotent, idempotency, redisStore } from 'hinojs/idempotency'
import { Redis } from 'ioredis'

const CurrentUser = createContextKey<{ id: string }>('user') // set by the guard

@Controller('payments')
class PaymentController {
  @Post('', createPayment)
  @Idempotent()
  create({ body }: Input<typeof createPayment>) {
    return { id: 1, amount: body.amount }
  }
}

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers: [PaymentController],
  guards: [AuthGuard],
  plugins: [
    { name: 'redis', stop: async () => void (await redis.quit()) },
    idempotency({
      caller: (c) => CurrentUser.find(c)?.id, // whose key it is
      store: redisStore(redis),
    }),
  ],
})
```

The client makes a key for each thing it wants done, a UUID, and sends the same key when it
tries again:

```
POST /payments
Idempotency-Key: "8e03978e-40d5-43e8-bc93-6894a57f9324"
```

This follows [the draft of the IETF](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/).
The key is a string in quotes there. A key without quotes, which most clients send, is taken too,
and is the same key.

## The answers

| The request | The answer |
|---|---|
| the first with its key | the handler's, which is kept |
| the same again | the kept one: status, headers and body. The handler does not run |
| the same, while the first still runs | `409`. After a minute it says since when the first runs |
| the same key with another request | `422` |
| no key | `400`, or as on any other route with `@Idempotent({ required: false })` |
| a malformed key: empty, over 255 characters, two of them | `400`, also where the key is optional |
| with a key, and nobody knows the caller | `500`, and the log says why |
| the store fails, or the app is closing | `503`, and the handler does not run |

"The same" is compared by method, route and version, path, query, type of the body, and the bytes
of the body. A form is compared by its fields and files, since each sending has another boundary.
Other headers are not compared.

The [OpenAPI document](openapi.md) has the header and these errors. An app with `@Idempotent()`
and no `idempotency()` in `plugins` does not start.

## Whose key it is

A key belongs to its caller, so two callers with one key never see each other's answers. `caller`
returns the caller's id, a string or a number. It is asked after the guards.

- **In an app with tenants**, make the tenant a part of the id: `` `${tenant.id}/${user.id}` ``.
- **When it returns nothing**, a request with a key is refused with `500` and an error in the log.
  All such callers would share one space, and one would get another's answer.
- **On an open route**, such as a checkout without an account, return what is the client's own and
  hard to guess: the id of the cart or of the session. An address is not: many clients share one.

A repeat passes the guards again before it gets the kept answer. One who may no longer do this
gets a `403`.

## What is kept

**Everything the handler answers, errors too.** A `402`, and also a `500`: Hino cannot know what the
handler did before it threw, and to run it again could pay twice. So a repeat of a request that
failed gets the same failure. For a new attempt the client needs a new key:

- **after a `4xx`** at once, with what was wrong put right. The handler has refused the request.
- **after a `5xx`** only when somebody has looked whether the work was done. The handler may have made
  the payment and failed afterwards, and a new key would make another one.

**Nothing, when the handler did not start.** What a guard, the body limit, a rate limit or the
validation refuses leaves the key free.

**When the handler knows better**, it says so. It has changed nothing, or has taken everything
back, and a repeat may run it again:

```ts
import { releaseIdempotencyKey } from 'hinojs/idempotency'

@Controller('payments')
class PaymentController {
  private payments = inject(PaymentService)

  @Post('', createPayment)
  @Idempotent()
  async create({ body }: Input<typeof createPayment>, c: Context) {
    try {
      return await this.payments.create(body) // one transaction: it is there, or nothing is
    } catch (error) {
      releaseIdempotencyKey(c)
      throw error
    }
  }
}
```

Do this only when all the work is in one transaction. With a call to another service in it, an
error does not say that nothing happened there.

**A [lock](locks.md) that another has** is a `409` of the handler, and is kept like any other error,
although the client would only have to try later. Two ways out:

- wait for the lock, `run(name, work, { wait: 5_000 })`, so that it is rarely refused;
- free the key, when nothing was written before `run`:

```ts
import { releaseIdempotencyKey } from 'hinojs/idempotency'
import { LockHeldError, Locks, LockUnavailableError } from 'hinojs/lock'

@Controller('payments')
class PaymentController {
  private locks = inject(Locks)
  private payments = inject(PaymentService)

  @Post('', createPayment)
  @Idempotent()
  async create({ body }: Input<typeof createPayment>, c: Context) {
    try {
      return await this.locks.run('payments', () => this.payments.create(body), { wait: 5_000 })
    } catch (error) {
      // In both cases the work did not run. A LockLostError is another matter: it did.
      if (error instanceof LockHeldError || error instanceof LockUnavailableError) releaseIdempotencyKey(c)
      throw error
    }
  }
}
```

The two errors may also come from a lock inside `payments.create`, after it has written something.
Then do not free the key.

| Part of the answer | Kept |
|---|---|
| status and body | yes, up to 1 MiB |
| headers the handler, `@Header()` or `@Redirect()` set | yes, but not `Set-Cookie`, `Date`, and those that name one request, such as `X-Request-Id` and `traceparent` |
| headers that middleware and guards set | no: they set them again for the repeat |
| a larger body, or a `text/event-stream` the handler makes itself | no. The first client gets it. A repeat is a `409` that says with which status the first was answered |

The answer is sent once it is kept. So the client does not see the first byte of a body the
handler streams until it is complete, or over 1 MiB. `@Sse()` with `@Idempotent()` stops the boot.

Answers are kept for 24 hours, or for `keep` milliseconds. After that the key is a new one, and
the request would run again: tell your clients how long they may try. The answers are in the store
as they were sent, so what is personal in them is there too.

## When the client does not wait

The client of a payment gives up, and the payment is made all the same. A repeat then gets the
answer that the first one missed:

- **`input.signal` does not abort** when the client of a request with a key goes away. On another
  route it would stop the handler in the middle, and here the error of that would be kept. The
  signal of the request itself, `c.req.raw.signal`, still aborts: do not give it to work that must be
  finished.
- **With a timeout in front**, such as `@Use(timeout(5_000))` of `hono/timeout`, the first client gets
  the `504` and the handler goes on. What is kept is the handler's answer and not the `504`. A repeat
  is a `409` until the handler has ended, and then gets that answer. Since the client has a `504`
  for a payment that may be made, tell it to repeat with the same key. Return a value, or build the
  response after an `await`: a response that is built in the callback of an event emitter may keep
  headers of the `504`.

## When the process dies

A key is taken before the handler starts, and stays taken until there is an answer. When the
process is killed in between, nobody knows how far it came. **The key is not freed**: a repeat
gets `409` for a day, or for `keep` if that is longer, and does not run. The same holds when the
store fails after the handler ran, and the answer could not be kept.

This is on purpose. A claim that ends after a few seconds would let a second payment run after a
crash, and also beside a first one that is only slow. The price is that somebody has to look.

When a repeat comes and the first request has had no answer for a minute, the `409` says since when,
and the log has a warning with `key` and `since`. A key is warned about every ten minutes at most, and
a hundred keys in that time. Then:

1. See whether the first request still runs, and what it has done.
2. If its work is done, tell the client so, and leave the key.
3. If nothing was done, the client may use a new key. Or free this one, with the `key` of the
   warning behind the store's prefix, in quotes:

```
redis-cli DEL 'hino:idempotency:7902699be42c8a8e46fbbb4501726517e86b22c56a189f7625a6da49081b2451:8e03978e-40d5-43e8-bc93-6894a57f9324'
```

The first part is the SHA-256 of the caller's id, here `7`, in hex. The id itself is neither in the store's keys
nor in the log, because that of a session is a secret. The second part is the key as the client
sent it, without its quotes. With the client's key alone, this finds it:

```
redis-cli --scan --pattern 'hino:idempotency:*:8e03978e-40d5-43e8-bc93-6894a57f9324'
```

`listen()` lets running requests finish when the app is told to stop, for `shutdownTimeout`, so an
ordinary deployment leaves no such key. Give it more than your slowest payment takes.

A handler whose client has gone, or has had the `504` of a timeout, has no connection to wait for. So
`app.close()` waits for it too, up to five seconds, and until its answer is kept. No plugin has
stopped by then, and Redis, the queues and the database are still open. In the meantime a request
with a key gets a `503`, and takes none. What still runs after five seconds is in the log, in one
error with its `keys`; if it does not come to an end, they stay taken. `closeTimeout`, 10 seconds by
default, has to be enough for this wait and for your queue consumers together.

After a day the key is forgotten all the same, and a repeat would run. No client should try for that
long.

## What a key costs

Each key with an answer is in the store for `keep`, a day by default, and it is the clients who
decide how many there are. In Redis one takes about:

| The answer's body | Memory |
|---|---|
| none, or a few fields | 700 bytes |
| 10 KB | 15 KB |
| 1 MiB, the most that is kept | 1.6 MiB |

So a client that sends ten requests a second, each with a key of its own, fills about 600 MB in a day
with small answers. Therefore:

- **Give these routes a [rate limit](rate-limiting.md#whom-to-count) by caller.** It counts before the
  key is taken, so a request over the limit takes no memory.
- **Answer with little**: the id of what was made, not all of it.
- **Choose `keep`** as long as your clients try again, and not longer. A key without an answer stays
  for a day in any case.

The Redis may be a [Redis Cluster](instances.md#redis-cluster), with the `Cluster` of ioredis.

**When Redis is full**, with `noeviction`, a request with a new key gets a `503` and its handler does
not run. Known keys still get their answers. An answer that no longer fits is sent and not kept: the log
has an error, and a repeat is a `409`. What else uses this Redis, such as queues and locks, cannot
write either, so give it an alarm on its memory. **When the memory store is full**, at 64 MiB, it is the
same: `503` for new keys, until old ones are over. An answer that does not fit into what is left is
sent and not kept; its repeats are a `409` that says so, and the answers that are kept stay.

**When the store hangs**, a request with a key gets its `503` after a second. After three in a row the
store is not asked for a second, and the `503` comes at once; then one request at a time tries it.

## What it does not promise

The key is in one place and your data in another, so the store can lose what the database has:

- **A failover of Redis** can lose a key that was just taken, and a repeat then runs beside the
  first. When Hino notices, the log has an error.
- **Redis must not evict keys.** Set `maxmemory-policy noeviction`: any other policy lets a full Redis
  forget keys, and their requests run again.
- **`memoryStore()`**, the default, ends with the process. It is for one process and for
  tests, and the app logs a warning at boot. It holds 64 MiB, or `maxSize` bytes.

So for money, let the last word be with the data:

- write the key into the payment's row with a unique index on caller and key, in the same transaction:
  `c.req.header('idempotency-key')`;
- give a payment provider a key of its own, made from the id of that row, so that it refuses the
  second one.

## The order in a request

1. the app's middleware
2. a rate limit by address, and the body limit
3. the route's `@Use()` middleware
4. guards, then a rate limit by caller
5. **the key**: a kept answer is given here
6. validation, the handler and the response schema
7. **the answer is kept**, an error as `mapError` and `renderProblem` made it
8. the way back through the middleware

A repeat counts for a [rate limit](rate-limiting.md) like any request, and a `429` is not kept.
What middleware does, it does again for a repeat: do not write data there.

The whole body is read before the handler runs, and the handler can still read it any way it likes.
So `@Idempotent()` needs a [body limit](validation.md#body-size): with `@BodyLimit(false)` the app
does not start. It is not for [streamed uploads](uploads.md#large-files).

`@Idempotent()` is for `@Post()`, `@Put()`, `@Patch()` and `@Delete()`. An [MCP](mcp.md) tool on such a
route needs the header too: give the tool a route without `@Idempotent()`, or make the key optional.

An instance that finds a record of another version of Hino, whose form it does not know, answers
`409`, and the log says so. It does not run the handler. That can happen during a deployment.

## Options

| `idempotency({ ... })` | What it is |
|---|---|
| `caller` | whose key it is. Required |
| `store` | `memoryStore()` (default), `redisStore(redis, { prefix })`, or your own |
| `keep` | how long an answer is kept, in milliseconds. Default 24 hours |

| `@Idempotent({ ... })` | What it is |
|---|---|
| `required` | `false` lets a request without a key through. Default `true` |

Another store is three functions, `IdempotencyStore`. Each must be one step, and each must do the
same when it is called twice with one owner. A `claim` by the owner that has the key starts its
lifetime anew while there is no response: [`once` of a webhook](webhooks.md#repeats) holds a delivery
so while its handler runs. Once there is one, `claim` returns it and changes nothing.

A `release` that is sent after a `claim` must take effect after it, also when nobody waits for the
claim any more: Hino gives up after a second and releases. Otherwise the late claim keeps the key for
a day, for a request that never ran.

## Testing

```ts
import { idempotency } from 'hinojs/idempotency'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('a payment that is sent twice is made once', async () => {
  const app = await createTestApp({
    controllers: [PaymentController],
    plugins: [idempotency({ caller: () => 'ada' })],
  })
  const pay = () =>
    app.request('/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'key-1' },
      body: JSON.stringify({ amount: 5 }),
    })
  const first = await (await pay()).json()
  expect(await (await pay()).json()).toEqual(first)
})
```

The [idempotency example](../examples/idempotency/app.ts) has a payment, an error that frees its key,
and a `main.ts` that keeps the answers in Redis.
