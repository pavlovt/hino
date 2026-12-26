# Queues

A queue moves work out of the request: the handler stores a job and answers, and a
consumer runs the job afterwards, with retries. `hinojs/queue` gives queues typed payloads
and consumers the same injected services as controllers.

```ts
import { createApp, Controller, Injectable, inject, Post } from 'hinojs'
import { Consume, createQueue, type JobContext, Queues, queues } from 'hinojs/queue'
import { z } from 'zod'

export const Emails = createQueue('emails', z.object({ to: z.email(), template: z.string() }), {
  attempts: 3,
})

@Controller('invites')
class InviteController {
  private queues = inject(Queues)

  @Post()
  async invite() {
    await this.queues.add(Emails, { to: 'ada@example.com', template: 'invite' })
    return { queued: true }
  }
}

@Injectable()
class Mailer {
  private smtp = inject(Smtp)

  @Consume(Emails, { concurrency: 5 })
  async send(email: { to: string; template: string }, job: JobContext) {
    await this.smtp.send(email.to, email.template)
  }
}

const app = await createApp({
  controllers: [InviteController],
  plugins: [queues()],
  providers: [Mailer], // nothing injects a consumer, so list it
})
```

The second argument of a consumer, `JobContext`, is what the queue knows about the job: `id`, `queue`,
`attempt` (1 for the first try) and `attempts` (how many there are in all). There is no need to count
them yourself.

## Payloads

`createQueue(name, schema, defaults)` ties a payload type to the queue name.

- `queues.add` checks the payload before storing it. An invalid payload throws
  `QueuePayloadError` in the producer, where the bug is.
- The consumer's payload is checked again, because a job may have been stored by an older
  version of the app. An invalid stored job fails without retries. A schema that throws for
  another reason, such as a check that asks a database that is down, is an attempt that
  failed: the job is tried again.
- The compiler checks both sides. Producers pass the schema's input type and consumers
  receive its output type, so `z.coerce.date()` is a string when added and a `Date` when
  consumed.

Without a schema, give the type yourself: `createQueue<{ id: number }>('reports')`.

Payloads must be JSON values.

## A job and a transaction

`queues.add()` sends at once. Inside a database transaction the job is out before the data is
committed, and stays when the transaction is rolled back. After the commit it is lost when the process
dies in between, or when Redis is down. For a job that belongs to data, use `outbox.add()`, which
stores it in the same transaction: see [Outbox](outbox.md).

## Options

| Where | Option | Meaning |
|---|---|---|
| `createQueue`, `add` | `attempts` | tries before the job counts as failed; default `1` |
| `createQueue`, `add` | `backoff` | wait before the second try, in ms; doubles each time; default `1000` |
| `add` | `delay` | wait before the first try, in ms |
| `add` | `id` | your own job id; adding an id that is still queued does nothing. BullMQ refuses a number (`'42'`) and a colon, and names that it uses itself (`'active'`) break its queue, so `add` refuses them, also with the queue in memory: write `'order-42'` |
| `@Consume` | `concurrency` | jobs of this queue running at once in this process, a whole number from 1; default `1` |

## Failures

A consumer that throws fails the attempt. Hino logs it with the queue, the job id and the
attempt, as a warning while retries remain and as an error on the last one. A consumer that returns
has done its job, whatever it returns. When the job cannot be done and trying again cannot help,
throw `UnrecoverableJobError`: it has failed at once.

```ts
if (blocked(email.to)) throw new UnrecoverableJobError('address is blocked')
```

When a job has failed for the last time, and the app has the [`events()`](events.md)
plugin, the event `JobFailed` is emitted with the queue, the job's id and payload, the
attempt and the error. Listen to it to alert someone or to store the job for a retry by
hand:

```ts
import { OnEvent } from 'hinojs/events'
import { type FailedJobEvent, JobFailed } from 'hinojs/queue'

@Injectable()
class Alerts {
  @OnEvent(JobFailed)
  onFailed(job: FailedJobEvent) {
    console.error(`${job.queue} job ${job.id} failed after ${job.attempt} attempts`)
  }
}
```

List `Alerts` in `providers`. Without `events()` the failure is only logged.

## Shutdown

On `app.close()`, consumers stop taking jobs and the running ones are awaited before
shutdown hooks run. Jobs that have not started stay in the queue.

## Adapters

On Cloudflare Workers, `cloudflareQueues()` keeps jobs in Cloudflare Queues: see [Cloudflare Workers](cloudflare.md#queues).

### Memory

The default. Jobs live in the process's memory: right for development and tests, and
acceptable for a single process that can lose queued work on a restart. As with Redis, a job is
not a part of the code that added it: not of its transaction, and not of its `AsyncLocalStorage`.

```ts
import { memoryQueue, queues } from 'hinojs/queue'

const adapter = memoryQueue()
const app = await createTestApp({ plugins: [queues({ adapter })], providers: [Mailer] })

await app.get(Queues).add(Emails, { to: 'ada@example.com', template: 'invite' })
await adapter.idle() // every job has run
expect(adapter.failed).toEqual([])
```

### BullMQ

Jobs live in Redis, survive restarts and can be consumed by other processes.

```powershell
pnpm add bullmq ioredis
```

```ts
import { queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'

queues({ adapter: bullmq({ connection: { host: 'localhost', port: 6379 } }) })
```

Options: `connection`, `prefix`, `keepFailed` (failed jobs kept in Redis, default 1000),
`readyTimeout` and `queue` and `worker` for BullMQ's own options. When a consumer cannot
reach Redis in `readyTimeout` milliseconds (default 10000) the boot fails with the reason;
BullMQ itself would keep trying for ever. `Queues.add()` waits as long and then rejects, so a request
does not hang while Redis is gone. The job may still be added when Redis is back: give it an
`id` when the caller tries again, or write it to the [outbox](outbox.md). A connection that is lost later is logged as
`Queue worker error` and BullMQ connects again by itself.

On a [Redis Cluster](instances.md#redis-cluster) the `connection` is a `Cluster` of ioredis. BullMQ wants all
keys of a queue on one server, so the queue `mail` then has the prefix `{bull:mail}`; a tool that
shows the queues needs that prefix too. A `prefix` with a hash tag of your own, `{shop}`, stays as it is.

A web process and a worker process are two apps that share the queue definitions: the web
app lists no consumers and only adds jobs; the worker app lists the consumer providers.

### Your own

An adapter implements `add`, `consume` and optionally `close`; see `QueueAdapter`. With `check` it refuses
a job id before the transaction of an [outbox](outbox.md) commits.

`add` may get `headers` in its options: a few strings that belong to the job and not to its
payload, such as its trace. Store them beside the payload and give them back as `headers` of
the `AdapterJob`. An adapter that leaves them out still works, and each of its jobs starts a
trace of its own.

With `counts` it says how many jobs a queue has: `{ waiting, delayed }`, and `active` and `failed` when it
knows them. Only [`otel()`](opentelemetry.md#what-waits) asks, about once a minute from every process that consumes
the queue, so it must be cheap also when many wait. Without `counts` the queue has no such gauge.

## Traces and metrics

With [`otel()`](opentelemetry.md) in the app's plugins, adding a job and running it are spans of
one trace, across processes too. The payload stays as it is, and jobs that were in the queue
before still run. `messaging.process.duration` measures the consumers.

`hino.queue.job.count` says how many jobs wait, run and have failed, for each queue that the app
consumes: see [What waits](opentelemetry.md#what-waits), also for
[scaling the workers](opentelemetry.md#scaling-the-workers) by it. For this `bullmq()` opens one more
connection for each queue that the process consumes and does not add to, unless you give it a client.
It only reads. BullMQ before 5.21 writes `streams.events.maxLen` to Redis with each such connection, though:
with one of those, give the workers the same `queue` options as the producers.

## One consumer per queue

A queue has one consumer per app; a second `@Consume` for the same queue stops the boot.
To react to one thing in several places, use [events](events.md).

## Example

The [queues example](../examples/queues/app.ts) has a queue, a route that adds a job and a consumer with
retries, with a test.

All the examples are described in [Examples](examples.md).
