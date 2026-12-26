# More than one instance

In production an app usually runs as two or more copies of the same process behind a load
balancer. Each copy is a whole app: it has its own singletons, its own timers and its own
event bus. A request needs nothing for that, because one instance answers it. This page
lists what each instance has for itself, and what to do when that is not what you want.
[Deployment](deployment.md) has the image, the manifests for Kubernetes and a checklist of the stores.

| What | With two instances | What to do |
|---|---|---|
| a request | one of them answers it | nothing |
| a field of a singleton: a counter, a map | each has its own | keep what must be shared in the database or in Redis; drop what each keeps with [`broadcast`](#an-event-for-every-instance) |
| an entry of the [cache](cache.md), which is what to use instead of a field as a cache | the default store is per instance: each has its own entries, and a `delete` reaches one of them | [`redisStore(redis)`, or `events({ transport })`](cache.md#more-than-one-instance) |
| `@Cron()` | runs on both | [`{ lock: true }`](#a-cron-job-that-one-instance-runs) and a lock they share |
| `@Interval()`, `@Timeout()` | run on both | right for work on the process itself; for the rest, a cron expression with a lock |
| a job that takes longer than its period | the other instance starts the next run beside it | [`{ lock: 'exclusive' }`](#a-job-that-never-runs-beside-itself) |
| `emit` | reaches the listeners of the instance that emitted | [`broadcast`](#an-event-for-every-instance) and a transport |
| the count of a rate limit | each counts for itself, so two allow twice the limit | [`redisStore(redis)`](rate-limiting.md#more-than-one-instance) |
| a lock around work: `inject(Locks).run()` | each has its own, so it holds for one instance | [`redisStore(redis)`](locks.md) of `hinojs/lock` |
| an idempotency key | each knows its own, so a repeat may run on the other | [`redisStore(redis)`](idempotency.md) of `hinojs/idempotency` |
| the queue in memory | each has its own, and loses it when it stops | [`bullmq()`](queues.md#bullmq) |
| the [outbox](outbox.md) | both send from one table, and each message is taken by one of them | nothing |
| the [gauges of what waits](opentelemetry.md#what-waits) in a queue or the outbox | both report the same number | take the `max` over the instances, not the sum |
| an `@Sse()` stream | open on the instance that got the request | `broadcast` the event, and let each instance write to its own streams |
| a [WebSocket](websockets.md) | open on the instance that got the request; a send to a room reaches the sockets of that instance | [`sockets({ transport })`](websockets.md#more-than-one-instance): then a send and `disconnect()` reach all of them |
| the count of a caller's sockets, `maxPerCaller` | each counts for itself | right for what it protects, the memory of the instance |
| a health endpoint | each answers for itself | nothing |

## One Redis connection

The lock and the transport below, and the stores of a
[rate limit](rate-limiting.md#more-than-one-instance), of the [cache](cache.md#stores), of
[locks](locks.md) and of [idempotency keys](idempotency.md), take the Redis client the app
already has. They use [ioredis](https://github.com/redis/ioredis), the client BullMQ uses:

```powershell
pnpm add ioredis
```

```ts
import { createApp } from 'hinojs'
import { events, redisTransport } from 'hinojs/events'
import { rateLimit, redisStore } from 'hinojs/rate-limit'
import { redisLock, schedule } from 'hinojs/schedule'
import { Redis } from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers,
  plugins: [
    // First in the list, so it stops last: the plugins after it use the connection until then.
    { name: 'redis', stop: async () => void (await redis.quit()) },
    schedule({ lock: redisLock(redis) }),
    events({ transport: redisTransport(redis) }),
    rateLimit({ limit: 100, window: 60_000, store: redisStore(redis) }),
  ],
})
```

The app made the connection, so the app closes it: that is the first plugin. With
[BullMQ](queues.md#bullmq) the same instance is its `connection`; make it with
`{ maxRetriesPerRequest: null }` then, which BullMQ asks for.

Two different apps on one Redis must not share keys or a channel:
`redisLock(redis, { prefix: 'shop:lock:' })`,
`redisTransport(redis, { channel: 'shop:events' })` (and a third name, `shop:sockets`, for [`sockets()`](websockets.md#more-than-one-instance)) and
`redisStore(redis, { prefix: 'shop:rate-limit:' })`. The defaults are `hino:lock:`,
`hino:events` and `hino:rate-limit:`; the one of `hinojs/lock` has `hino:locks:` and
the one of `hinojs/idempotency` has `hino:idempotency:`, with the same option. The client may be one of a
[Redis Cluster](#redis-cluster).

Each module calls its store `redisStore`. An app that uses several names them as it imports them, and
all of them share the connection:

```ts
import { cache, redisStore as cacheStore } from 'hinojs/cache'
import { idempotency, redisStore as idempotencyStore } from 'hinojs/idempotency'
import { locks, redisStore as lockStore } from 'hinojs/lock'
import { rateLimit, redisStore as rateLimitStore } from 'hinojs/rate-limit'

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers,
  plugins: [
    { name: 'redis', stop: async () => void (await redis.quit()) },
    cache({ store: cacheStore(redis) }),
    idempotency({ caller: (c) => CurrentUser.find(c)?.id, store: idempotencyStore(redis) }),
    locks({ store: lockStore(redis) }),
    rateLimit({ limit: 100, window: 60_000, store: rateLimitStore(redis) }),
  ],
})
```

Locks and idempotency keys must not be evicted, and a cache wants to be. On one Redis the policy is
`noeviction`; the entries of the cache then go when their time is over.

## Redis Cluster

A Redis Cluster is several Redis servers that share the keys among them. "Cluster mode enabled" on AWS
ElastiCache is one, and so is Azure Managed Redis with the clustering policy "OSS". Give the plugins the
`Cluster` of ioredis in the place of `Redis`:

```ts
import { Cluster } from 'ioredis'

const redis = new Cluster([
  // Any of its servers. With more than one, the app also starts while one of them is down.
  { host: 'redis-1.internal', port: 6379 },
  { host: 'redis-2.internal', port: 6379 },
])
```

| What | On a cluster |
|---|---|
| `redisStore` of [rate limits](rate-limiting.md#more-than-one-instance) | works |
| `redisStore` of [idempotency keys](idempotency.md), also for [`once`](webhooks.md) of a webhook | works |
| `redisLock` of `@Cron({ lock: true })` | works |
| `redisStore` of [locks](locks.md#stores), also for `{ lock: 'exclusive' }` | works. Each lock has a counter of its own for the fencing token |
| `redisStore` of the [cache](cache.md#stores) | works. A read of an entry with tags asks Redis twice |
| `redisTransport` for [events](events.md) and [sockets](websockets.md#more-than-one-instance) | works. Redis sends each message to all servers of the cluster |
| [`bullmq()`](queues.md#bullmq) | works with `new Cluster(nodes, { redisOptions: { maxRetriesPerRequest: null } })` as `connection`. Each queue has its own prefix, `{bull:mail}` for the queue `mail` |

A cluster places a key by its name, and one step can only use keys that are in one place. The stores see to
that, and spread the rest over the servers. A prefix with a **hash tag**, a part in braces such as
`{shop}:cache:`, puts all keys of a store on one server: do that only if you want it.

- **`new Redis()` is the wrong client for a cluster.** Most calls then fail with `MOVED`, and locks and the
  cache with `CROSSSLOT`. A rate limit lets requests through when its store fails, and the cache loads each
  time, so look at the log after the change.
- **A service that shows a cluster as one server**, behind one address, such as Azure Managed Redis with
  the policy "Enterprise", should take `new Redis()`. That was not tried. Tell the two stores that use
  several keys: `redisStore(redis, { cluster: true })` of `hinojs/lock` and of `hinojs/cache`. For
  `bullmq()` set a `prefix` with a hash tag, `{shop}`.
- **From one Redis to a cluster**, locks, cache entries and queues have other keys. Stop the instances that
  use the old Redis before those with the cluster start, and let the queues run empty first. On one Redis
  the keys are what they were.

**When a server of the cluster dies**, a replica takes its place after some seconds:
`cluster-node-timeout` and a little more. Until then every call for a key of that server fails, about a
third of the keys with three of them. In a test with a timeout of 2 seconds it took 5. The rest goes on.

- A lock with the usual `lifetime` of 30 seconds was still held after that; one with 6 seconds was lost,
  and its `signal` aborted. Choose a lifetime well above the time a replacement takes.
- A `delete` or a `deleteTags` of the cache rejects. It may have dropped some of its tags and not others:
  call it again.
- **The last writes may be missing on the replica**, since Redis answers before it has them. So a lock that was
  just taken can be taken again, which is what the [fencing token](locks.md) is for, a rate limit can
  count too few, and an entry of the cache that was just dropped can come back, until its lifetime ends.
  That holds for every Redis with a replica, cluster or not.
- A broadcast that is on its way can be lost. Subscribers connect again by themselves.

**While a slot moves to another server** (a reshard), what uses one key goes on: a count, the extension of a
lock. Taking a lock and storing an entry use two, and may fail for as long as the keys of that slot
are on their way.

Hino's tests run on a cluster of three servers and three replicas on one machine, with Redis 7, and move a
slot and replace a server there. The server that dies was tried by hand. Nothing was tried in a cloud: what
is said here about AWS and Azure is from their documentation. ElastiCache with encryption needs two more options of ioredis, `dnsLookup` and
`redisOptions: { tls: {} }`: see [its guide](https://github.com/redis/ioredis#special-note-aws-elasticache-clusters-with-tls).

## A cron job that one instance runs

```ts
import { Injectable } from 'hinojs'
import { Cron } from 'hinojs/schedule'

@Injectable()
export class Reports {
  @Cron('0 7 * * *', { lock: true })
  async sendDaily() {
    // one instance sends it
  }
}
```

Every instance has the timer. When it fires, each asks for the lock of that tick, which is
named by the job and the moment the schedule gave: `Reports.sendDaily@2026-01-01T07:00:00.000Z`.
The one that gets it runs the job, and the others leave the tick alone. So it does not
matter how long the job takes or how far apart the clocks of the instances are, up to ten minutes.

- **Without `schedule({ lock })`** the lock is in memory, which one process sees. The app
  logs a warning at boot, because with two instances that lock stops nothing. Pass
  `memoryLock()` yourself for an app that runs as one process on purpose.
- **A lock that cannot be asked:** when Redis is down or does not answer in ten seconds,
  the tick is not run, and the error is logged. A second run is what the lock is there to
  prevent.
- **An instance that stood still**, such as a laptop that slept or a frozen container, runs the tick it
  missed when it goes on, unless another instance has. The lock of a tick is kept for a week for that, and
  for a day when the job runs more than once a minute. A tick that is later than that is not run, and the log
  has the error `Scheduled job not run: this instance is too late to know whether another ran it`. Of several
  ticks that it slept through, the timer makes up for the first alone.
- **A Redis that forgets** the locks, after a restart without its data or because its memory is full, cannot
  tell a late instance that the tick was run.
- **The lock is for one tick, not for the run.** `overlap: false`, the default, looks at the runs of its
  own instance. When a run takes longer than the schedule's period, another instance starts the next
  one beside it. For such a job there is [`lock: 'exclusive'`](#a-job-that-never-runs-beside-itself).
- **Only `@Cron()`** takes `lock: true`. The instances start at different moments, so their
  `@Interval()` timers do not fire together and there is no tick to share. Write
  `@Cron('*/30 * * * * *', { lock: true })` for "every 30 seconds, on one instance".
- **`Scheduler.jobs()`** counts the ticks this instance left to another in `elsewhere`.
  `Scheduler.run(name)` runs the job here without asking for the lock.

A lock is one function, so another store is a few lines:

```ts
import type { LockAdapter } from 'hinojs/schedule'

// Resolves to true for the one caller that got `name`, and to false for the others,
// until `ttl` milliseconds have passed.
export const databaseLock: LockAdapter = {
  acquire: (name, ttl) => insertUnlessThere('locks', { name, until: Date.now() + ttl }),
}
```

## A job that never runs beside itself

`lock: true` says who runs a tick. It does not say that the run before it is over: a job that is due
every five minutes and takes seven runs on two instances for two of them. `lock: 'exclusive'` also
holds one lock for the job, for as long as it runs, and a tick that comes meanwhile is skipped on every
instance:

```ts
import { createApp, Injectable } from 'hinojs'
import { type HeldLock, locks, redisStore } from 'hinojs/lock'
import { Cron, redisLock, schedule } from 'hinojs/schedule'

@Injectable()
export class StockImport {
  @Cron('*/5 * * * *', { lock: 'exclusive' })
  async run({ signal }: HeldLock) {
    for (const page of await stockPages(signal)) {
      signal.throwIfAborted() // the lock was lost: another instance may have begun
      await importPage(page, signal)
    }
  }
}

const app = await createApp({
  plugins: [
    { name: 'redis', stop: async () => void (await redis.quit()) },
    schedule({ lock: redisLock(redis) }), // who runs a tick
    locks({ store: redisStore(redis) }), // whether the job still runs
  ],
  providers: [StockImport],
})
```

The lock is one of [`Locks`](locks.md), named `schedule:` and the job's name. An app without the
`locks()` plugin does not start.

- **It keeps what `lock: true` gives.** A cron tick is run once, also by instances whose clocks differ,
  up to ten minutes: the lock of the tick is asked first, by the same rules as above.
- **It is extended while the job runs**, every ten seconds, so the job may take hours.
- **When the instance dies** in the middle, nobody extends the lock, and it is free within 30 seconds. The
  ticks until then are skipped. The run that died is not made up for: the next tick runs the job anew.
- **When the lock is lost**, because Redis did not answer for 30 seconds or lost its data, another
  instance may begin. The `signal` that the method is given aborts, and the log has an error. Pass it on,
  and call `signal.throwIfAborted()` between two steps. The method also gets `fence`, a
  [number](locks.md#the-fencing-token) with which the data can refuse a run that was overtaken.
- **When Redis is down** at a tick, the job does not run, and the error is logged.
- **A skipped tick** counts in `skipped` of `Scheduler.jobs()`, with a warning in the log. For an
  `@Interval()` the line is at the level `debug`, because it says nothing about the job.
- **`app.close()`** waits for the run and keeps the lock until the run is over. It does not abort `signal`.
- **`Scheduler.run(name)`** takes the job's lock too, and rejects with a `LockHeldError` when a run has it.
- **`@Interval()` takes it as well.** Two instances then never run the job at the same time, but each
  runs it at its own times, so it runs more often than once in each interval. For once in each, use a cron
  expression.
- `overlap: true` contradicts it, and is refused.
- **A run that hangs stops the job everywhere.** Its lock is extended for as long as it hangs, so every
  tick on every instance is skipped, and `app.close()` waits for it. Give the work a time limit of its own:
  `AbortSignal.any([signal, AbortSignal.timeout(600_000)])` for each `fetch` and query that takes a signal.
- **Two apps on one Redis** with a job of the same name hold up each other's. Give each a prefix of its own
  for both: `redisLock(redis, { prefix: 'shop:lock:' })` and `redisStore(redis, { prefix: 'shop:locks:' })`.

It is a lock, with [what a lock does not promise](locks.md#what-a-lock-does-not-promise): an instance that
stands still for longer than 30 seconds goes on where it was, for a moment beside another.

## An event for every instance

`emit` calls the listeners of this process. `broadcast` calls them too, and publishes the
event, so that the same listeners run in every other instance:

```ts
import { Injectable, inject } from 'hinojs'
import { createEvent, EventBus, OnEvent } from 'hinojs/events'

export const PriceChanged = createEvent<{ sku: string }>('price.changed')

@Injectable()
export class PriceCache {
  private prices = new Map<string, number>()

  // Runs in every instance, so each one drops its own copy.
  @OnEvent(PriceChanged)
  forget(change: { sku: string }) {
    this.prices.delete(change.sku)
  }
}

@Injectable()
export class PriceService {
  private bus = inject(EventBus)

  async change(sku: string, price: number) {
    await savePrice(sku, price)
    await this.bus.broadcast(PriceChanged, { sku })
  }
}
```

- **A listener does not know the difference.** `@OnEvent(PriceChanged)` is called for an
  `emit` here, a `broadcast` here and a `broadcast` from another instance.
- **Every instance runs every listener.** That is right for what each instance does for
  itself: dropping a cached value, writing to the `@Sse()` streams it has open. It is wrong
  for work that must happen once, such as sending a mail: see below.
- **The payload travels as JSON.** The other instances get what `JSON.parse` gives: a
  `Date` arrives as a string. Send ids and plain values.
- **What `broadcast` waits for:** the listeners of this instance, and the publishing. Not
  the listeners of the others. When the event cannot be published it rejects, after the
  listeners here have run.
- **Nothing is stored.** An instance that is down, or that starts later, does not get the
  event. A cache that must not be stale needs an expiry time as well.
- **Without `events({ transport })`** `broadcast` is `emit`, so the same code runs as one
  process and in a test.
- **When Redis cannot be reached** in ten seconds the boot fails with the reason:
  `redisTransport(redis, { readyTimeout })`.
- **Who can publish in your Redis can emit any event in every instance**, with any payload, as they can
  add jobs to its queues. The messages are not signed: keep Redis closed to others, give an application
  that shares it an ACL user of its own, and do not take a payload for checked input.

A transport is two functions. `memoryTransport()` is the one for tests, and this is all of
it:

```ts
import type { EventTransport } from 'hinojs/events'

export function memoryTransport(): EventTransport {
  const receivers = new Set<(message: string) => void>()
  return {
    publish(message) {
      for (const receive of [...receivers]) receive(message)
    },
    subscribe(receive) {
      receivers.add(receive)
      return () => receivers.delete(receive)
    },
  }
}
```

## Work that must happen once

A `broadcast` runs a listener in every instance, and an `emit` runs it in one instance but
is lost when that process stops. For work that must happen once, and must not be lost, add
a job to a [queue](queues.md) on BullMQ: one worker takes it, whichever instance that is,
and it is tried again when it fails.

| I want | Use |
|---|---|
| every instance to react | `broadcast` |
| this instance to react | `emit` |
| one instance to do it, once, also after a restart | a queue with `bullmq()` |
| the same, for data that is written in a transaction | [`outbox.add()`](outbox.md), and a queue with `bullmq()` |
| one instance to do it on a schedule | `@Cron(..., { lock: true })` |
| the same, and never two runs at once | `@Cron(..., { lock: 'exclusive' })` |
| one caller at a time to do it, and the others to wait or give up | [`inject(Locks).run(name, work)`](locks.md) |
| a request that is sent twice to be done once | [`@Idempotent()`](idempotency.md) |

## Testing

Two apps in one test stand for two instances. Give them one `memoryLock()` and one
`memoryTransport()`:

```ts
import { EventBus, events, memoryTransport } from 'hinojs/events'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('a price change reaches every instance', async () => {
  const transport = memoryTransport()
  const options = { plugins: [events({ transport })], providers: [PriceCache] }
  const a = await createTestApp(options)
  const b = await createTestApp(options)

  await a.get(EventBus).broadcast(PriceChanged, { sku: 'tea' })

  expect(b.get(PriceCache).has('tea')).toBe(false)
})
```

The [instances example](../examples/instances/app.ts) has both tests, and a `main.ts` that
runs as two processes on one Redis.
