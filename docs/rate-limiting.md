# Rate limiting

Hono has no rate limiter. The `rateLimit()` plugin of `hinojs/rate-limit` limits how many
requests one client may send, and `clientAddress(c)` says which client that is, also behind
a proxy.

```ts
import { createApp, Post, Public } from 'hinojs'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'

@Controller('session')
class SessionController {
  @Post('', login)
  @Public()
  @RateLimit({ limit: 5, window: 60_000 }) // five attempts a minute
  login({ body }: Input<typeof login>) {}
}

const app = await createApp({
  controllers: [SessionController, NoteController],
  trustProxy: 1, // one proxy in front of the app: see "The client's address"
  plugins: [rateLimit({ limit: 100, window: 60_000 })], // for the rest: 100 a minute
})
```

`window` is in milliseconds. It starts with a client's first request, and when it ends the
count starts again.

## Which limit a route has

`@RateLimit()` on a route wins over one on its controller, and that over the plugin's
default. `@RateLimit(false)` is no limit. A route has one limit, not several.

| Where the limit is written | What is counted together |
|---|---|
| `rateLimit()` | every route without a `@RateLimit()`, the mounted routers and better-auth's routes |
| `@RateLimit()` on a controller | the routes of the controller that have none of their own |
| `@RateLimit()` on a route | that route, with all its versions |
| `@RateLimit({ name: 'sign-in', ... })` in several places | all of them. They must have the same limit, window, key and `refusals`, or the app does not start |

An app that has `@RateLimit()` on a controller or a route and no `rateLimit()` in `plugins`
does not start, so a limit is never missing without a word. `@RateLimit(false)` needs no
plugin. In a test, give `createTestApp` the app's `plugins` too. What is looked for is a plugin
with the name `rate-limit`.

## The answer

A request over the limit is a `429` [problem document](errors.md), in your own shape when
the app has `renderProblem`:

```
HTTP/1.1 429 Too Many Requests
Content-Type: application/problem+json
Retry-After: 42
RateLimit-Policy: "limit-3f9a1c2b";q=5;w=60
RateLimit: "limit-3f9a1c2b";a=0;w=42

{ "type": "about:blank", "title": "Too Many Requests", "status": 429, "detail": "Try again in 42 seconds" }
```

The two `RateLimit` headers are on the other responses of a limited route too, except
redirects. They follow
[draft 12 of the IETF](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-12):
`q` is the limit, `a` what is left, and `w` the window, or the time left in it, in seconds.
The name tells a client one limit from another and says nothing about your code; `name` in
`@RateLimit()` gives one that does, and the app's own limit is `default`. `headers: false`
sends neither header, for an API that does not tell its limits; `Retry-After` stays. For a
browser on another origin, list the headers in `exposeHeaders` of `cors()`.

The [OpenAPI document](openapi.md) has the `429` for the routes that have a limit.

## The client's address

`clientAddress(c)` is the address of the client, for the limiter and for your own code: in a
handler, a guard, middleware, the access log or a mounted router.

```ts
import { clientAddress, createApp } from 'hinojs'

const app = await createApp({
  controllers,
  trustProxy: ['10.0.0.0/8', 'fd00::/8'],
  middleware: [
    async (c, next) => {
      console.log(clientAddress(c))
      await next()
    },
  ],
})
```

Without `trustProxy` it is the other end of the connection, and `X-Forwarded-For` is
ignored, because anyone can send that header. **Behind a proxy or a load balancer that is
the proxy's address, for every client**, and they would all share one limit. So say which
proxies to believe:

| `trustProxy` | Use it when |
|---|---|
| a number: `1` | that many proxies are always in front, and the app cannot be reached past them |
| a list: `['10.0.0.0/8', '::1']` | you know the proxies' addresses or ranges. A request from any other address is taken as the client's own |

- **The header is read from the right**, past the trusted proxies and no further. A proxy
  adds the address it was called from at the end, so what a client wrote in front of that is
  never believed. The proxy must add to the header or replace it, and not pass it on as it
  came.
- **A number that is too high** makes the app believe an entry the client wrote. Count the
  proxies, or use a list.
- **What is not an address** ends the reading: the answer is then the last hop that was one.
- An IPv4 address in IPv6 form (`::ffff:203.0.113.7`) is given as IPv4.
- **The Hono instance in `createApp({ hono })`** must not have routes or middleware yet when
  `trustProxy` is set: they would run before the app and see the proxy. The app does not
  start then. Add them to `app.hono` afterwards, or give them in `middleware` and `mount`.
- **It is `undefined`** when nothing says it: for `app.request()` in a test, on a runtime
  that names no peer, and inside [another framework](web-frameworks.md#the-address-of-the-visitor), which calls
  `app.fetch(request)`. A number of proxies works there too, since the header is then all
  there is.

## Whom to count

The default `key` is `'address'`. An IPv6 address is counted by its `/64`: that is what one
client usually gets, and it could use another address of it for each request. One case where
that is too coarse: a network that translates IPv4 clients into one IPv6 `/96` (NAT64, such
as `64:ff9b::/96`, or a proxy that writes them so) puts all of them in one `/64`, so they
share a count. Let the proxy pass on the IPv4 address, or count by something else. The plain
form `::ffff:203.0.113.7` is not affected.

To count signed-in callers, give a function of the context:

```ts
import { createApp, createContextKey } from 'hinojs'
import { rateLimit } from 'hinojs/rate-limit'

const CurrentUser = createContextKey<{ id: string }>('user') // set by the guard

const app = await createApp({
  controllers,
  guards: [AuthGuard],
  plugins: [rateLimit({ limit: 1000, window: 60_000, key: (c) => CurrentUser.find(c)?.id })],
})
```

| `key` | When it is counted | A request that a guard refuses |
|---|---|---|
| `'address'` | before the route's middleware, body limit and guards | counts |
| a function | after the guards, before validation | is counted apart, by address: see below |

A sign-in route is public, so no guard refuses there, and its handler is what says no. With
a function as the app's `key`, write `@RateLimit({ limit: 5, window: 60_000, key: 'address' })`
on it.

### Guessing tokens and API keys

With a function as the `key`, a request that a guard refuses has no caller to count. When the
guards answer `401`, it is counted by its address, in a count of its own. When that is used up,
the address gets a `429` in front of the guards until the window ends, so a right guess looks
like a wrong one.

**This has a price.** One client can use up the refusals of its address, and then everyone
behind that address, signed in or not, gets `429` on the guarded routes under that limit until
the window ends. Before the guards have run, nothing tells a caller from a guess. If you have
many users behind one address, an office or a mobile network, raise `refusals` or turn it off:

```ts
import { RateLimit, rateLimit } from 'hinojs/rate-limit'

rateLimit({
  limit: 1000,
  window: 60_000,
  key: (c) => CurrentUser.find(c)?.id,
  refusals: { limit: 5000, window: 600_000 },
})

@Controller('internal')
@RateLimit({ limit: 100, window: 60_000, refusals: false })
class InternalController {}
```

| `refusals` | What it is |
|---|---|
| `limit`, `window` | how many refusals an address may have. Default: those of the limit itself |
| `statuses` | which answers of the guards count. Default `[401]` |
| `false` | refusals are not counted, and guesses not limited |

- **A `403` does not count** by default: it is mostly a caller without a permission. If a guard
  of yours answers a wrong credential with it, or hides things behind a `404`, write
  `statuses: [401, 403]` or `[401, 404]`.
- **Only the guards' answers count**, and those of `@Use()` middleware in front of them. A `401`
  from the handler does not.
- **Many guesses sent at the same moment** do not all reach the guards. Of one address, no more
  requests than the `limit` of the refusals are at the guards at a time; the others wait until those
  are decided, and get the `429` when the refusals are used up. So in one window at most
  `2 × limit − 1` guesses are tried.
- **A request has its turn at the guards for ten seconds**, and then the next one gets it, so guards
  that hang do not block their address for good. For guards that take longer, up to `limit` more
  guesses are tried for each further ten seconds that they take.
- **Honest requests wait too**, when more than `limit` of one address are at the guards: with a limit
  of 5 and guards of a second, ten at once take two seconds. After ten seconds, or behind a thousand
  others, a request gets a `429` with `Retry-After: 1`. With many users behind one address and slow
  guards, raise the `limit` of the refusals.
- **Somebody who keeps sending requests that make your guards hang** can keep others of the same
  address waiting, or refused, for as long as they go on: such a request is never decided, so it is
  not counted. Give what a guard waits for a timeout, also a body that it reads.
- **A guard that calls the app itself** through `app.request()` does not wait for its own request. One
  that does it over the network, and arrives from the same address, may wait up to ten seconds for a
  turn when `limit` such requests are at the guards: give that route `refusals: false`. `@Use()`
  middleware in front of the guards does not wait either: do not let a caller choose how many
  requests it makes.
- **With several instances** the count is in the shared store. Each instance learns that an
  address has used it up from the next refusal of its own: it lets one more guess through, or, when
  they come at the same moment, as many as the limit. Asking the store before the guards would cost
  every request a round trip.

**When there is nothing to count by**, the limit still holds. A function that returns
nothing, as on a `@Public()` route without a caller, is counted by the address. Requests
without an address share one count, and the app logs a warning once: too strict a limit is
noticed, and one that is silently off is not.

The key is part of the name in the store, so return an id and not a token.

## Counting in a service

A limit counts requests. Where one request holds several tries, as a [GraphQL operation](graphql.md#many-operations-in-one-request)
does, count each try with the store:

```ts
import { TooManyRequestsException } from 'hinojs'
import { memoryStore, type RateLimitStore } from 'hinojs/rate-limit'

@Injectable()
class SignInTries {
  private store: RateLimitStore = memoryStore() // `redisStore(redis)` for more than one instance

  /** Call it before the password is checked. */
  async count(address: string | undefined) {
    const { count } = await this.store.hit(`sign-in:${address ?? 'unknown'}`, 60_000, 5)
    if (count > 5) throw new TooManyRequestsException('Too many tries. Wait a minute')
  }
}
```

The caller gives it `clientAddress(c)`. A count for each email address as well stops guesses from many addresses, but then
anybody can use up the tries of somebody else. When the store fails, `hit()` throws, and the sign-in with it.

## More than one instance

On Cloudflare Workers the store is `durableStores(env.HINO).rateLimit`: see [Cloudflare Workers](cloudflare.md#shared-state).

By default each process counts in its own memory, so two instances allow twice the limit,
and the app logs a warning at boot. Give them a store they share:

```ts
import { createApp } from 'hinojs'
import { rateLimit, redisStore } from 'hinojs/rate-limit'
import { Redis } from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers,
  plugins: [
    { name: 'redis', stop: async () => void (await redis.quit()) },
    rateLimit({ limit: 100, window: 60_000, store: redisStore(redis) }),
  ],
})
```

- **Two different apps on one Redis** need two prefixes:
  `redisStore(redis, { prefix: 'shop:rate-limit:' })`. The default is `hino:rate-limit:`.
- **A [Redis Cluster](instances.md#redis-cluster)** works, with the `Cluster` of ioredis.
- **For one process on purpose**, pass `memoryStore()`, and there is no warning.
- **When the store fails**, or does not answer in a second, the request passes uncounted. With
  `onStoreError: 'refuse'` it is answered with `503`. Choose that where a request that is not
  counted is worse than one that is not served. After one timeout, or three errors in a row,
  the store is left alone for two seconds, and then one request at a time tries it, so an
  outage does not hold every request for a second. The log has an error, at most one a minute, with the number of
  requests since the last.
- **A limit that you change** takes effect at once. The window is part of the key, so a new
  window starts a new count.
- **A limit without a `name`** is known in the store by its first route in the alphabet. The
  order of the controllers does not matter, but when you add a route that sorts before it,
  or change its path, the count starts again. Give it a `name` to keep it.

### What a client costs in memory

`memoryStore()` holds one key for each client and each limit it meets: a client that uses
routes under the default limit and one route with its own is two keys. With a function as the
`key` that is one for each caller, and one more for an address with refused requests. A key
takes about 160 bytes and is dropped within ten seconds of the end of its window, when
requests come in, or within one when the store is full.

It holds 100000 keys at most, about 16 MB; `memoryStore({ max: 20_000 })` sets another number.
When it is full, a new key takes the place of the oldest one that is not over its limit. So a
flood from many addresses can make it forget a count that is still running, but not let a
client back in that is refused, unless all the keys are over their limits.

### A store of your own

A store is one function, so another one is a few lines. It must count in one step, so that
two requests at the same time get two different counts:

```ts
import type { RateLimitStore } from 'hinojs/rate-limit'

export const databaseStore: RateLimitStore = {
  // Adds one to the count of `key`. The first call starts a window of `window` milliseconds.
  // The third argument is the limit, for a store that has to choose what to forget.
  async hit(key, window) {
    const row = await upsertCount(key, window)
    return { count: row.count, resetIn: row.endsAt - Date.now() }
  },
}
```

## What is limited, and what is not

| Request | Limited |
|---|---|
| a route of a controller | yes |
| a health endpoint | never |
| a [mounted router](controllers.md#a-router-behind-guards) | yes, by the default limit, also when it is `public`. Leave it out with `skip` when it has a limiter of its own. A controller below the router's path passes this limit too, as it passes the router's guards. A request is counted once; with a `key` that reads the user, one that the router counted by address, as a `public` one does, is counted for the user too once the controller's guards know them |
| the routes of [better-auth](better-auth.md) | yes, by the default limit. The `429` has the shape of better-auth's own errors. Leave them out with `skip` when its own limiter is enough |
| a path with no route | no. With `guardUnknownPaths` yes, because guards are asked there, and credentials could be tried |
| the [OpenAPI document](openapi.md) and its page | yes, by the default limit, as a mounted router. The files that the page loads are not counted |
| a plain route on `app.hono` | no |
| a CORS preflight | not when `cors()` is in the app's `middleware`, which answers it first. An `OPTIONS` request that reaches a route counts like any other |
| an `@Sse()` stream | once, when it is opened. How long it stays open is not limited |
| a [WebSocket](websockets.md) | once, when it is opened. Its messages have a limit of their own, `sockets({ rate })` |
| two versions of one route | counted together |
| the [MCP](mcp.md) endpoint | yes, by the default limit, as any mounted router: a client that connects, a list, a call. Over the limit the client gets the `429` itself. A request with a wrong origin or a body that is too large is refused before it is counted. With `mcp({ public: true })` no guard has run there, so a `key` that reads the user finds none and the endpoint counts by address. Leave it out with `skip` when many users share an address |
| a tool call over MCP | by the default limit once, at the endpoint, when the tool's route counts it for the same client. When the endpoint has counted the address and the route knows the user, or the other way round, each counts for its own. When the tool's route has a `@RateLimit()` of its own, by that one too, for the client that called the endpoint. Over that limit the `429` is a result for the model |

```ts
import { rateLimit } from 'hinojs/rate-limit'

rateLimit({ limit: 100, window: 60_000, skip: (c) => c.req.path.startsWith('/api/auth/') })
```

App `middleware` runs before the limiter. So a refusal has the headers of `cors()` and the
request id, and expensive work there is done for refused requests too: put such middleware
on a controller with `@Use()`.

A limiter in the app protects routes from one eager client. It does not stop a flood from
many addresses: that is the work of the proxy or the network in front.

## Options

| Option | What it is |
|---|---|
| `limit`, `window` | the default limit: requests, and milliseconds |
| `key` | whom to count: `'address'` (default), or a function of the context |
| `refusals` | with a function as `key`: how many requests of an address the guards may [refuse](#guessing-tokens-and-api-keys), or `false` |
| `headers` | `false` leaves out the `RateLimit` headers |
| `store` | where to count: `memoryStore()` (default), `redisStore(redis)`, or your own |
| `onStoreError` | `'allow'` (default) or `'refuse'` |
| `skip` | a function that returns `true` for a request to leave out |

## Testing

`app.request()` has no connection, so without `trustProxy` all requests of a test share one
count. To test two clients, set `trustProxy: 1` and send the header:

```ts
import { rateLimit } from 'hinojs/rate-limit'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('each client has a count', async () => {
  const app = await createTestApp({
    controllers: [NoteController],
    trustProxy: 1,
    plugins: [rateLimit({ limit: 1, window: 1000 })],
  })
  const from = (address: string) => app.request('/notes', { headers: { 'x-forwarded-for': address } })
  expect((await from('203.0.113.1')).status).toBe(200)
  expect((await from('203.0.113.1')).status).toBe(429)
  expect((await from('203.0.113.2')).status).toBe(200)
})
```

Two apps with one `memoryStore()` stand for two instances.

The [rate-limiting example](../examples/rate-limiting/app.ts) has a strict limit for signing
in, a count for each user, and a `main.ts` that counts in Redis.
