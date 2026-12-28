# Cache

Hono's `cache()` middleware does nothing on Node, and it keeps responses, not what a service
reads. `hinojs/cache` keeps what is costly to make: each entry has a lifetime, can have tags,
and is kept in memory or in Redis.

```ts
import { createApp, Injectable, inject } from 'hinojs'
import { Cache, cache } from 'hinojs/cache'

@Injectable()
class ProductService {
  private cache = inject(Cache)
  private db = inject(Database)

  find(id: number) {
    return this.cache.getOrSet(`product:${id}`, async () => (await this.db.findProduct(id)) ?? null, {
      ttl: 60_000, // milliseconds
      tags: ['products'],
    })
  }

  async rename(id: number, name: string) {
    await this.db.renameProduct(id, name)
    await this.cache.delete(`product:${id}`)
  }
}

const app = await createApp({ controllers, plugins: [cache()] })
```

## The calls

| Call | What it does |
| --- | --- |
| `get<T>(key)` | the value, or `undefined` when there is none |
| `set(key, value, { ttl, tags })` | stores the value in place of what is there |
| `delete(key)` | removes the entry |
| `deleteTags(...tags)` | removes every entry that has one of the tags |
| `getOrSet(key, load, { ttl, tags })` | the value; when there is none, what `load` returns, stored |

Every entry has a lifetime, `ttl`, in milliseconds from when it is stored. There is no entry
without an end. `getOrSet` has the type of what `load` returns; `get` has the type you name,
`cache.get<Product>(key)`, which nothing checks.

**Fill the cache with `getOrSet`, not with `get` and then `set`.** `set` says that a value has
changed: with a transport for events, the other instances drop what they have under the key.
Instances with memory stores that each `set` what they have just read keep dropping one
another's entries, and load again and again. `get` and then `set` also shares no load, and
can store what was deleted in between.

**The key must hold everything the value depends on.** The cache gives a value to whoever asks
for its key, so what is one user's needs the user in the key: `` `orders:${userId}` ``, not
`'orders'`. The same goes for the tenant, the language and the query.

## What can be stored

A value is stored as JSON, in memory too, so the app behaves the same with either store:

- **Every caller gets a copy.** Changing what you stored or what you got changes nothing in
  the cache.
- **What comes back is what `JSON.parse` gives**, also from the call that loaded it. A `Date`
  is a string, and the types say so: `user.createdAt.getTime()` does not compile. A class
  instance loses its class and methods, a `Map` or a `Set` comes back as `{}`, `NaN` and
  `Infinity` as `null`, and a property that is `undefined` is gone.
- **A function, a symbol or a `bigint` is refused** with an error.
- **`null` is a value** and is stored.
- **`undefined` is never stored**, so from `get` it always means "not there". A `load` that
  returns it runs again the next time: to remember that something does not exist, return
  `null`. `set(key, undefined)` deletes the key.

## One load for many callers

Callers that ask for a key while it is loading wait for that load, so a popular entry that
ends does not send them all to the database. This holds within one app: each instance of
yours loads for itself.

- When `load` throws, everyone who waits gets that error, nothing is stored, and the next call
  tries again.
- The `ttl` and `tags` are those of the caller that started the load. Give one key the same
  ones everywhere.
- `load` runs in the first caller's request, and its value is for all of them: it must not
  depend on anything that is not in the key.
- **Do not give `input.signal` to `load`.** It aborts when the first caller goes away, and the
  others would get that error.
- A `load` that never ends holds every caller of its key. Give a call that can hang a timeout.
- A `load` must not ask for its own key: it would wait for itself.

## Dropping what is old

`delete` removes one key. Tags are for a write that makes many entries old, such as every
search result and list of products:

```ts
const entries = app.get(Cache) // in a service: inject(Cache)

await entries.set('products:cheap', list, { ttl: 300_000, tags: ['products'] })
// later, after a product has changed
await entries.deleteTags('products')
```

A `delete`, a `deleteTags` or a `set` while a value is loading wins over that load: what it
returns goes to the callers who were already waiting, and is not stored. Who asks after the
change loads anew, with [one exception](#more-than-one-instance) for Redis without `events()`.

**Drop after the write is committed.** A `delete` inside a transaction can be followed, before
the commit, by a load that still reads the old row and stores it. For the same reason, do not
fill the cache from inside a transaction: what it reads may be rolled back.

## When the store fails

A Redis that is down must not take the app with it, and must not leave you believing that
something was dropped:

| Call | When the store fails |
| --- | --- |
| `getOrSet` | runs `load` and answers; nothing is stored |
| `get` | `undefined` |
| `set`, `delete`, `deleteTags` | rejects: the old value may still be there |

A store that does not answer in a second has failed, and is then not read from for two
seconds, so that not every caller waits. Then one caller at a time tries it. Failed reads are logged, at most once a minute; what
rejects is yours to handle. A change that timed out may still happen when the connection is
back. An entry whose `delete` failed stays until its lifetime ends.

## Stores

**Memory** is the default. It holds 10000 entries; when it is full, the one that was not used
for the longest goes. `cache({ store: memoryStore({ max: 1000 }) })` sets another limit. The
limit counts entries and not their size. Each instance has its own memory, and a restart
empties it. `deleteTags` looks at every entry. A load that takes more than ten minutes may not be stored.

On Cloudflare Workers, take `durableStores(env.HINO).cache`: see [Cloudflare Workers](cloudflare.md#shared-state).

**Redis**, with the ioredis instance the app already has:

```ts
import { cache, redisStore } from 'hinojs/cache'
import { Redis } from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers,
  plugins: [
    cache({ store: redisStore(redis) }),
    { name: 'redis', stop: async () => void (await redis.quit()) },
  ],
})
```

- Keys begin with `hino:cache:`; two apps on one Redis need two prefixes:
  `redisStore(redis, { prefix: 'shop:cache:' })`.
- A tag is one key, and dropping it removes that key: nothing is listed or searched, and it
  costs the same for one entry as for a million. Entries that were dropped by a tag take
  memory until their lifetime ends.
- Every key expires. What Redis removes for lack of memory costs a miss, never an old value.
- A load that takes more than ten minutes is not stored.
- A replica that is promoted after a failure may lack the last writes, a `delete` among them: that
  entry then stays until its lifetime ends.
- On a [Redis Cluster](instances.md#redis-cluster), give it the `Cluster` of ioredis. An entry and its tags
  are on different servers there, so a read asks for the entry and then for its tags. What this page
  promises about a `delete`, a `deleteTags` and a `set` holds, with one difference: a `deleteTags`
  that rejects may have dropped some of its tags.

A store of your own has five functions: see the type `CacheStore`. Its `claim` is what keeps a
value that was old before it was stored out.

## More than one instance

With `redisStore` the instances share the entries, and a `delete` or a dropped tag counts for
all of them at once, loads that are running included. One case is left: a caller that joins a
load which is already running on its own instance gets that load's value, even if another
instance has just changed it. With `events({ transport })` the instances also tell each other,
which leaves only the moment the message is on its way.

With memory stores, give the app a transport for [events](events.md), and a `set`, `delete` or
`deleteTags` drops the entries in the other instances too:

```ts
import { cache } from 'hinojs/cache'
import { events, redisTransport } from 'hinojs/events'

const app = await createApp({
  controllers,
  plugins: [events({ transport: redisTransport(redis) }), cache()],
})
```

The others have the old value until the message arrives, and an instance that was not
connected does not get it at all: the lifetime is what bounds that. A change that cannot be
published within a second rejects. Without a transport each instance knows only its own changes, which is
right for one process and no more. See [More than one instance](instances.md).

## Caching a route's response

There is no decorator that keeps the response of a route. A response often depends on who
asks: a guard, a cookie, a header, a `response` schema for a role. A cache that keys it by the
path would sooner or later give one caller's data to another, and nothing in a route says
which of those it depends on. Cache in the service instead, where the key names everything the
value depends on, and let the guards run on every request. For what browsers and proxies may
keep, set `Cache-Control` on the response.

## Testing

Each app has a memory store of its own, so tests do not see one another's entries. Give the
test app the plugin, and reach the cache with `app.get(Cache)`:

```ts
import { Cache, cache } from 'hinojs/cache'
import { createTestApp } from 'hinojs/testing'

const app = await createTestApp({ controllers, plugins: [cache()] })
await app.get(Cache).set('product:1', { id: 1, name: 'tea' }, { ttl: 1000 })
```

For an app on Redis, leave the store out in tests, as the `options()` of
[the example](../examples/cache/app.ts) does.
