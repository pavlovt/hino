# Locks

A lock lets one caller at a time do a piece of work, over all instances of the app. The
`locks()` plugin of `hinojs/lock` gives services one:

```ts
import { createApp, Injectable, inject } from 'hinojs'
import { Locks, locks, redisStore } from 'hinojs/lock'
import { Redis } from 'ioredis'

@Injectable()
export class InvoiceService {
  private locks = inject(Locks)

  send(id: string) {
    return this.locks.run(`invoice:${id}`, async ({ signal }) => {
      const pdf = await renderInvoice(id, signal)
      signal.throwIfAborted() // the lock was lost: stop before the next step
      await mailInvoice(id, pdf)
    })
  }
}

const redis = new Redis(process.env.REDIS_URL!)

const app = await createApp({
  controllers,
  plugins: [
    { name: 'redis', stop: async () => void (await redis.quit()) },
    locks({ store: redisStore(redis) }),
  ],
})
```

`run(name, work)` takes the lock, runs the work, gives the lock back and returns what the work
returned. There is no `lock()` and `unlock()` to call, so none can be forgotten.

For a cron job that one instance runs, `@Cron(..., { lock: true })` is enough, and `lock: 'exclusive'`
uses this plugin to keep a run from going on beside the next one: see
[More than one instance](instances.md#a-cron-job-that-one-instance-runs). Its `redisLock` of
`hinojs/schedule` is something else than `redisStore` here: it locks one tick of a job and is never
given back, so it cannot guard work of your own. The two do not share keys: `hino:lock:` there,
`hino:locks:` here.

**A lock saves work; it does not protect money.** Read
[what it does not promise](#what-a-lock-does-not-promise) before you rely on one.

## When another has the lock

By default `run` gives up at once, and the work does not run. With `wait` it tries again until
the time is over:

```ts
@Injectable()
export class ReportService {
  private locks = inject(Locks)

  build = () => this.locks.run('report', buildReport) // at once, or not at all
  buildInTurn = () => this.locks.run('report', buildReport, { wait: 5_000 }) // up to five seconds
}
```

| `run` rejects with | When | Did the work run | In a request |
|---|---|---|---|
| `LockHeldError` | another has the lock, and still had it when `wait` was over | no | `409` |
| `LockUnavailableError` | the store failed, or did not answer in a second, or not to the last three calls | no | `503` |
| `LockLostError` | the lock was lost while the work ran | yes, perhaps beside another | `500` |
| `LockAbortedError` | [your `signal`](#when-the-client-has-gone) aborted before the work began | no | `499`, which nobody gets and no log has; `503` while the client is there |
| the work's own error | the work threw it | yes | as [always](errors.md) |

The answers do not name the lock. `mapError` of the app is asked first, for an answer of your
own.

On a route with [`@Idempotent()`](idempotency.md#what-is-kept) the `409` and the `503` are kept for the
key, so a client that tries again later gets them again. Use `wait`, or call
`releaseIdempotencyKey(c)` when nothing was written before the lock.

- **Those who wait are not in a queue.** Each asks again after 25 to 250 milliseconds, and the
  first to ask when the lock is free gets it. For work in order, use a [queue](queues.md).
- **Do not take a lock inside itself.** `run('a')` within the work of `run('a')` is another
  caller, and finds the lock held.
- **The name is a key in the store**, so use an id and not a secret.

## When the client has gone

A request that waits for a lock goes on waiting when its client has left, and then does the work for
nobody. Pass the request's signal, and `run` gives up at once:

```ts
@Controller('exports')
export class ExportController {
  private locks = inject(Locks)

  @Post('')
  create({ signal }: Input) {
    return this.locks.run('export', (lock) => writeExport(lock.signal), { wait: 30_000, signal })
  }
}
```

- **Before the work begins**, an abort ends the wait at once, `run` rejects with a `LockAbortedError`
  whose `cause` is the signal's `reason`, and the work never runs. A lock that the store was just asked
  for is given back.
- **Once the work runs, `run` does not look at your `signal` any more.** Whether half-done work
  should stop for a client that has gone, only the work knows. The lock is kept until it ends.
- **The two signals are not the same.** `lock.signal`, which the work is given, says that the lock was
  lost, and nothing else. For work that should stop for either, use
  `AbortSignal.any([signal, lock.signal])`.
- **What the work itself throws is an error as always**, also when it stopped because the client has
  gone, as a `fetch` with `signal` does: it is logged.
- In an `@Sse()` route `signal` also aborts when the app closes. A client that still waits then gets a `503`.
- For a limit on the wait use `wait`, whose `LockHeldError` is a `409`, and not `AbortSignal.timeout()`.

## Long work, and a process that dies

The lock has a lifetime, 30 seconds by default. While the work runs, the lock is extended every
third of it, so the work may take hours. When the process dies nobody extends it, and it is free
after what is left of the lifetime. An extension that fails is tried again after a tenth of the
lifetime, a second at most, until the lifetime is over.

After three calls in a row that took longer than a second, the store is left alone for one second:
`run` then rejects at once with `LockUnavailableError`, and the work does not run.

```ts
@Injectable()
export class ImportService {
  private locks = inject(Locks)

  read = () => this.locks.run('import', readFile, { lifetime: 10_000 }) // free 10 s after a crash
}
```

A shorter lifetime frees the lock sooner after a crash, and loses it sooner when the process or
Redis stands still for a moment.

**When the lock is lost**, `signal` aborts. That happens when another has the lock, as after a
failover of Redis, and when no extension got through before the lifetime was over. Give `signal`
to `fetch` and to what else takes one, and call `signal.throwIfAborted()` between two steps. `run`
waits for the work to end and then rejects with `LockLostError`, also when the work went well:
another may have worked at the same time.

## What a lock does not promise

A lock with a lifetime makes it unlikely that two work at once. It does not make it impossible,
in Redis or in any other store:

- **A process that stands still** (a long garbage collection, a virtual machine that is moved, a
  laptop that sleeps) does not extend its lock. The lock ends, another takes it, and the first
  goes on where it was until its timers run again and `signal` aborts.
- **A failover of Redis** can lose a lock that was just taken, because a replica is told
  afterwards. Another gets the same lock at once.
- **What is on its way cannot be called back**: a statement that was sent before `signal` aborted
  is carried out.

So use a lock to save work that is done twice for nothing. Where twice is wrong, as with money,
the place that holds the data must refuse the second one:

- **A constraint in the database** is the best answer: a unique index on `payment.order_id`, or
  `UPDATE orders SET status = 'paid' WHERE id = $1 AND status = 'open'` that must change one row.
  See [Concurrency](concurrency.md). Then the lock may fail and nothing is paid twice.
- **The idempotency key of the other side**, for a payment provider that takes one.
- **A fencing token**, for a resource that many write in turn: see below.

### The fencing token

`fence` is a number that is higher each time a lock is taken. Store it with the data, and refuse
a write whose number is lower than the one that is there: that write is of an owner that has lost
the lock.

```ts
@Injectable()
export class StockService {
  private locks = inject(Locks)

  setAmount(sku: string, amount: number) {
    return this.locks.run(`stock:${sku}`, async ({ fence }) => {
      const changed = await sql`
        UPDATE stock SET amount = ${amount}, fence = ${fence}
        WHERE sku = ${sku} AND fence <= ${fence}`
      if (changed.count === 0) throw new Error('Another has written since')
    })
  }
}
```

The column is a `bigint`. The number never falls behind the clock of the Redis server, so it goes
on upwards when Redis has lost its data. It protects as long as that clock is not set back at the
same time.

## Stores

| Store | For |
|---|---|
| `memoryStore()` | one process, and tests. The default; the app logs a warning at boot unless you pass it yourself |
| `redisStore(redis, { prefix })` | several instances. Each step is one script, so only the owner extends or releases |

On Cloudflare Workers, take `durableStores(env.HINO).locks`: see [Cloudflare Workers](cloudflare.md#shared-state).

- **Two different apps on one Redis** need two prefixes. The default is `hino:locks:`.
- **On a [Redis Cluster](instances.md#redis-cluster)**, give it the `Cluster` of ioredis. Each lock then has
  its own counter for the fencing token, so compare the numbers of one lock and not those of two. With a hash
  tag in the prefix, `{shop}:locks:`, all locks are on one server and share one counter, as before.
- **Redis must not evict keys**, or a lock can disappear: `maxmemory-policy noeviction`, as
  [BullMQ](queues.md#bullmq) asks too.

Another store is three functions, `LockStore`. Each must be one step, and `acquire` must succeed
again for the token that has the lock, because a client sends a command again when its connection
breaks. Hino gives up on an `acquire` after a second, or when the caller's signal aborts, and releases while
it may still be on its way. When it settles later with a lock that this release did not find, as can
happen over a pool of connections, Hino releases again. So an `acquire` must settle once it has taken effect,
or nobody works under the lock and it is held for a whole lifetime.

## Testing

Two apps with one `memoryStore()` stand for two instances:

```ts
import { Locks, locks, memoryStore } from 'hinojs/lock'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('the second instance finds the lock held', async () => {
  const store = memoryStore()
  const one = await createTestApp({ plugins: [locks({ store })] })
  const two = await createTestApp({ plugins: [locks({ store })] })
  await one.get(Locks).run('report', async () => {
    await expect(two.get(Locks).run('report', () => {})).rejects.toThrow('is held by another')
  })
})
```

The [locks example](../examples/locks/app.ts) has a report that is built once at a time, and a
constraint that holds when the lock does not.
