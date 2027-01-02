# Outbox

The outbox stores a job or an event in the same database transaction as the data it is about,
and sends it after the commit. So there is no order without its receipt job, and no job for an
order that was rolled back.

With `this.afterCommit(() => this.queues.add(...))` one gap is left: when the process dies after
the commit and before the job has reached Redis, or when Redis is down at that moment, the order is
there and the job is lost. `hinojs/outbox` closes the gap. It works with the transactions of
[`hinojs/drizzle`](repositories.md), so it is for PostgreSQL and for [SQLite](#on-sqlite), and over
[Kysely, Prisma](#kysely-and-prisma) or [another client](#another-client) of PostgreSQL. It is
experimental, as `hinojs/drizzle` is.

What this part says up to [Kysely and Prisma](#kysely-and-prisma) is for Drizzle. The messages, the
sending, the failures and the table are the same everywhere.

## Setting it up

The table goes into the application's schema, and Drizzle Kit writes its migration like that of
any other table: `drizzle-kit generate`, then `drizzle-kit migrate`.

```ts
// schema.ts
import { outboxTable } from 'hinojs/outbox'

export const outboxMessages = outboxTable()
```

On SQLite the table is that of `sqliteOutboxTable()`, and everything else here is the same. A
table of the other database is refused, by the types and at the start: see [On SQLite](#on-sqlite).

The plugin gets the `Database` that `defineDatabase()` returned, and the table:

```ts
import { createApp } from 'hinojs'
import { events } from 'hinojs/events'
import { outbox } from 'hinojs/outbox'
import { queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'

const app = await createApp({
  controllers,
  plugins: [
    queues({ adapter: bullmq({ connection: { host: 'localhost', port: 6379 } }) }),
    events(),
    outbox({ database: Database, table: outboxMessages }),
  ],
})
```

`queues()` is needed for jobs and `events()` for events. With the queue in memory a job is safe
until it is sent, and lost with the process after that: use [BullMQ](queues.md#bullmq).

### Without Drizzle

An application on [Kysely or Prisma](#kysely-and-prisma) makes the table with a migration of its own,
with this SQL. It is what Drizzle Kit writes for `outboxTable()`:

```sql
create table outbox_messages (
  id bigint primary key generated always as identity,
  message_id text not null,
  kind text not null,
  name text not null,
  payload text,
  options text not null,
  attempts integer not null default 0,
  tried boolean not null default false,
  created_at timestamptz not null default now(),
  due_at timestamptz not null default now()
);
create index outbox_messages_kind_tried_due_at_id_index on outbox_messages (kind, tried, due_at, id);
```

## Writing a message

```ts
import { Injectable, inject } from 'hinojs'
import { createEvent } from 'hinojs/events'
import { Outbox } from 'hinojs/outbox'
import { createQueue } from 'hinojs/queue'

export const Welcome = createQueue<{ userId: number }>('welcome', undefined, { attempts: 5 })
export const UserRegistered = createEvent<{ userId: number }>('user.registered')

@Injectable()
export class UserService extends Repository('users') {
  private outbox = inject(Outbox)

  register(input: { email: string; name: string; passwordHash: string }) {
    return this.transaction(async () => {
      const user = await this.insert(input)
      await this.outbox.add(Welcome, { userId: user.id })
      await this.outbox.emit(UserRegistered, { userId: user.id })
      return user
    })
  }
}
```

| Method | It is | It resolves |
|---|---|---|
| `add(queue, payload, options)` | `queues.add()`, with the same options | with `{ id }`, the job's id, once the job is checked |
| `emit(event, payload)` | `bus.emit()` | once the event is checked, not when the listeners have run |
| `broadcast(event, payload)` | `bus.broadcast()` | the same |

- **Outside `transaction()` each of them rejects.** Without a transaction there is nothing to be a
  part of, and a direct send would look as safe as this and not be. Use `Queues` or `EventBus` there.
- **The rows are written right before the commit**, all of a transaction in one statement. So
  `messages()` and a query on the table show them after it, and not inside.
- **`queues.add()` inside a transaction is still a direct send**, at once, and is not taken back by a
  rollback. What a call does is in the line that makes it, and does not depend on who called the
  method. `this.outbox` is the one for a transaction.
- **A message that cannot be written fails the transaction**, also when you did not `await` the call
  or caught its error: the data is not stored without its message. To go on without it, put the
  call in a `transaction()` of its own inside the first, which is a savepoint, and catch that.
- **A rollback takes the messages back**, that of a savepoint those of the savepoint. A transaction
  that is [run again](concurrency.md) sends those of the run that committed. A savepoint is a
  `transaction()` inside another, or Drizzle's own `tx.transaction()`. One that you open in SQL
  (`savepoint a`) is unknown to the outbox, and its messages stay when it is rolled back.
- **Run savepoints one after the other.** They share one connection, and when one of several that run at
  once is rolled back, PostgreSQL may undo the work of another. Such a transaction fails, and so does
  one that ends while a `transaction()` in it still runs.
- **The payload is checked as the consumer will see it**, after JSON: `z.date()` for a `Date` fails
  here, and `z.coerce.date()` works. As in a [queue](queues.md#payloads), a payload is a JSON value.
- **`delay`** counts from the sending, not from the commit.
- **A job id of your own** has to be one that BullMQ takes: not a number (`'42'`), and without a colon.
  Write `'order-42'`. Another one fails the transaction, also with the queue in memory, and so does a
  queue name with a colon.
- **`emit` with no listener in the app** writes nothing, as `bus.emit()` does nothing then. When web and
  workers are different apps, the event of a web app is lost that way, so the log warns once for each
  event. Register the listener in the app that emits, or use a job or a `broadcast`.

## What happens then

On Cloudflare Workers nothing sends by itself; a `@Cron()` job does: see [Cloudflare Workers](cloudflare.md#outbox).

After the commit the message is sent at once, by this process. `transaction()` does not wait for it, so
a queue that is down makes no request slow. Every instance also looks into the table every five
seconds and sends what is left there: by a process that died, or while the queue was down.

A row is deleted once its message is sent. So the table holds what is waiting and nothing else, and
there is nothing to clean up. PostgreSQL's autovacuum takes the space back; a transaction that
stays open for hours keeps it from doing so, here as for every table.

Several instances share the work. One takes a message for 60 seconds with one statement
(`for update skip locked`), and no transaction is open while it talks to Redis. When it dies, the
message is free again after what is left of the 60 seconds. An event whose listener runs longer stays
taken while its process lives. A queue that has not answered in that time counts as failed. The times are the database's, so the clocks of the instances do not
matter.

### At least once

**A message is sent at least once, and sometimes twice.** A process can die after Redis has the job
and before the row is deleted, or stand still for longer than its 60 seconds. Or Redis is away for
longer than that: BullMQ keeps what it was given and adds it when Redis is back, beside the next try.
Nobody can know then, so the message is sent again. It never gets lost instead.

A repeat has the same id. The consumer gets it as `job.id`:

- With BullMQ it is the job's id there, so a repeat is dropped while the first one is waiting or
  running. A job that is done is deleted from Redis, and a repeat after that runs.
- So the consumer has to be safe to run twice. Often it is by itself: it sets a value, or a unique
  constraint refuses the second row. When it is not, store the id with the work, in one transaction:

```ts
import { Consume, createQueue, type JobContext } from 'hinojs/queue'
import { handledMessages } from './schema.js' // pgTable('handled_messages', { id: text().primaryKey() })

export const Bonus = createQueue<{ accountId: number; amount: number }>('bonus')

@Injectable()
export class Accounts extends Repository('accounts') {
  @Consume(Bonus)
  pay(bonus: { accountId: number; amount: number }, job: JobContext) {
    return this.transaction(async () => {
      const first = await this.db
        .insert(handledMessages)
        .values({ id: job.id })
        .onConflictDoNothing()
        .returning()
      if (first.length === 0) return // it was done before
      const account = await this.getById(bonus.accountId, { lock: 'update' })
      await this.update(account.id, { balance: account.balance + bonus.amount })
    })
  }
}
```

When the work fails, the id is rolled back with it, and the next attempt runs. Delete old ids with a
[scheduled job](jobs.md); a repeat comes within minutes, unless the outbox was stuck for longer.

What is done elsewhere, such as a mail or a payment, cannot be in that transaction. Give the id to the
other side when it takes an idempotency key: `job.id` is the same for each repeat and each attempt.

### Events

- **`emit`** runs the listeners of one instance: this one, or after a crash another. The event counts
  as sent when they have finished. A listener that throws is logged and the event is not repeated,
  as always with [events](events.md). Work that must succeed is a job.
- **A listener learns the id** from its second argument, `(payload, message)`, as `message.id`. It is
  there for events of the outbox alone, so its type is `message?: EventMessage`.
- **Slow listeners hold up other events.** An instance has at most 100 events of `emit` on their way, and
  each keeps its place until its listeners have finished. Work that takes long is a job.
- **`broadcast`** is published until the transport takes it. The listeners here run after that. An
  instance that is not connected at that moment does not hear it: Redis pub/sub keeps nothing.
- **Two different apps on one database** need a table each, `outboxTable('shop_outbox')`. Otherwise
  one may take the events of the other.

### Order

**None is promised.** The messages of one transaction are sent in the order they were written when all
goes well. A retry comes later, and a consumer with `concurrency` or on another instance does not wait
for the one before. Two transactions are sent as they commit, which is not the order of their ids.

When order matters, do not rely on the message. Let it carry the id, and let the consumer read the row
as it is now; or let it carry a version, and refuse an older one than the row has.

## Kysely and Prisma

Without Drizzle the application tells the outbox which transaction a message belongs to, for no
client of those says it by itself. The entries are `hinojs/outbox/kysely` and
`hinojs/outbox/prisma`, and they import no Drizzle. PostgreSQL 13 or later only. The table is made
with [the SQL above](#without-drizzle), and the start of the app fails when it is not there.

```ts
import { createApp } from 'hinojs'
import { events } from 'hinojs/events'
import { kyselyOutbox } from 'hinojs/outbox/kysely'
import { queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'

const app = await createApp({
  controllers,
  plugins: [
    queues({ adapter: bullmq({ connection: { host: 'localhost', port: 6379 } }) }),
    events(),
    kyselyOutbox({ db: (get) => get(Database).db }),
  ],
})
```

`prismaOutbox({ db: (get) => get(Database).db })` of `hinojs/outbox/prisma` is the same, with the
application's `PrismaClient`. Both take `table` (default `outbox_messages`) and `maxAttempts`.
`Outbox` and `testOutbox` come from the same entry, not from `hinojs/outbox`, which needs Drizzle.

### In your own transaction

`outbox.in(tx)` has `add`, `emit` and `broadcast`. `tx` is what the client hands to the code of its
transaction: the `trx` of Kysely's `db.transaction().execute()`, or the `tx` of Prisma's interactive
`$transaction()`.

```ts
import { inject, Injectable } from 'hinojs'
import { Outbox } from 'hinojs/outbox/kysely'
import type { Transaction } from 'kysely'
import { Database } from './database.js'
import type { Tables } from './schema.js'

@Injectable()
export class UserService {
  private db = inject(Database).db
  private outbox = inject(Outbox)

  register(input: { email: string; name: string }) {
    return this.db.transaction().execute(async (trx: Transaction<Tables>) => {
      const user = await trx.insertInto('users').values(input).returning('id').executeTakeFirstOrThrow()
      await this.outbox.in(trx).add(Welcome, { userId: user.id })
      return user
    })
  }
}
```

- **The message is written when you call it**, on the connection of `tx`, and it is there after the
  commit and not at all after a rollback. A call for a transaction that is over, or that is none,
  is refused, and writes nothing.
- **`await` each call.** A call that nobody awaits may come after the commit. It is then refused, so
  the data is stored without its message. [`transaction()`](#transaction) waits for it.
- **Savepoints count**, also those that you open in SQL: a rolled back one takes its messages with it.
  With Kysely's controlled transaction, and with a `$transaction()` inside one of Prisma's, pass the
  object that they give. Also within `transaction()`, `await` a call with such an object.
- **It is sent right after the commit**, though the outbox is not told of it: it looks after 5 ms,
  10 ms and so on. A transaction that runs on for seconds after the call is found at the next look
  of every five seconds.
- **It costs one query more for each message**, `select pg_current_xact_id()`, which makes sure that the
  message goes into the transaction that you are in. Measured with PostgreSQL 17 on the same machine: a
  transaction with one insert of its own takes 0.68 ms, with a message 1.24 ms, and 0.95 ms with the same
  row written by hand, so the question is about 0.3 ms, a round trip. `bench/database/outbox-in.ts`
  measures it on your server.

### `transaction()`

`outbox.transaction(work, options)` is the client's own transaction, with what Drizzle's outbox does:
it waits for every message, also one that was not awaited, it fails when one could not be written,
and it sends at the commit at once. The `tx` it gives is that of the client, for your queries and
for `outbox.in(tx)`.

```ts
import { inject, Injectable } from 'hinojs'
import { Outbox } from 'hinojs/outbox/kysely'
import type { Transaction } from 'kysely'
import type { Tables } from './schema.js'

@Injectable()
export class RegistrationService {
  private outbox = inject(Outbox)

  register(input: { email: string; name: string }) {
    return this.outbox.transaction(async (trx: Transaction<Tables>) => {
      const user = await trx.insertInto('users').values(input).returning('id').executeTakeFirstOrThrow()
      await this.outbox.in(trx).add(Welcome, { userId: user.id })
      return user
    })
  }
}
```

`options` are `{ isolationLevel }` for Kysely, and what `$transaction()` takes for Prisma
(`timeout`, `maxWait`, `isolationLevel`). A `transaction()` inside another is a transaction of its
own, and not a part of the first: it commits by itself.

`add()`, `emit()` and `broadcast()` without `in()` reject. `messages()` and `retry()` run by
themselves and not in your transaction, and `flush()` has to be called outside of one.

## Another client

For any other ORM or driver of PostgreSQL, `sqlOutbox()` of `hinojs/outbox/sql` takes three
functions:

```ts
import { sqlOutbox } from 'hinojs/outbox/sql'

sqlOutbox({
  connect: (get) => ({
    // One statement with `$1`, `$2`, on any connection of the pool, committed by itself.
    run: (text, values) => get(Database).query(text, values),
    // One statement in the transaction `tx`. It has to reject once `tx` is over.
    runIn: (tx: Tx, text, values) => tx.query(text, values),
    // A transaction: resolves after the commit, and rejects after a rollback.
    transaction: (work) => get(Database).transaction(work),
  }),
})
```

`tx` has to be an object of its own for each transaction (a nested one may give the same one again),
and `runIn` must not run a statement after the transaction is over. A connection that goes back to
the pool and serves the next transaction as the same object would let a late call join that one.

## On SQLite

The plugin, `inject(Outbox)` and the guarantees are those of PostgreSQL, also with several
processes on one file. The database is that of [`hinojs/drizzle/sqlite`](repositories.md#sqlite):

```ts
// schema.ts
import { sqliteOutboxTable } from 'hinojs/outbox'

export const outboxMessages = sqliteOutboxTable()
```

- **The id of the table has to be `autoincrement` in the database**, as Drizzle Kit writes it.
  Without it SQLite gives the id of a deleted row to the next one, and a message could be deleted
  that was never sent. The app does not start on such a table, and `flush()` rejects.
- There is one writer at a time, so a message is taken with one `update`, and needs no row locks.
- A relay's queries wait in the [queue](repositories.md#one-writer-one-queue) like all others. A
  claim lasts 60 seconds, and while a listener runs it is made longer every 5. While a
  transaction has the file, nobody can take or delete a message, for that is a write too. **A
  transaction that lasts for about 50 seconds or more can make another process send messages
  again**, with the same ids: the one that sent them could not make its claim longer or delete
  them. One process alone does not, for it knows what it has taken. After `wait` the relay's query
  is refused, which is a line in the log, and it tries again within 5 seconds.
- A consumer has to be safe to run twice here too: see [At least once](#at-least-once).
- `synchronous` is `full` on both drivers for a file. With `normal` a power cut could undo a
  commit whose message was sent, so do not set it on the connection.
- The times are those of the computer's clock. Processes on one file have the same one.
- On Workers, over HTTP, messages are written, and `flush()` in a `@Cron()` job sends them: see
  [Cloudflare Workers](cloudflare.md#outbox). It rejects when the table cannot be read, so that the job
  fails.

It works on libSQL over HTTP too, tried with `libsql-server` 0.24, with several processes on one
server. Two things differ from a file:

- **A power cut or a crash of the server's machine can undo a commit whose message was sent.** The
  server has `synchronous` at `normal` and refuses to change it. The message then tells of data
  that is not there. When that must not happen, use a file or PostgreSQL.
- The server ends a transaction that others wait for after about 5 seconds, so one cannot keep the
  relay from its messages for long. See [SQLite](repositories.md#sqlite) for its other limits.

## When a message cannot be sent

It stays, and is tried again: after about a second, then twice as long each time, up to a minute. It
is not given up unless you [say after how many attempts](#giving-up), because only you can know whether it
may be dropped. One that always fails does not
hold up the others: of the 100 that are on their way for each kind, messages that were tried before get
up to half of the free places, and new ones the rest.

Two warnings in the log say so, and an error when a message is given up. They have the error's name,
message, code and stack, and never the payload. Alert on the last two:

| Line | When |
|---|---|
| `Outbox: a message could not be sent and will be tried again` | a send failed. It has the error, the queue and the id. Once a minute for each kind; `notLogged` counts the others |
| `Outbox: messages are waiting to be sent` | there are messages older than a minute, whatever the reason: `waiting` and `oldestSeconds`. Once a minute, from each instance |
| `Outbox: a message was given up. Outbox.retry() sends it again` | it failed `maxAttempts` times. It has the error, the queue and the id. Once for each message |

With [`otel()`](opentelemetry.md#what-waits) there are two gauges: `hino.outbox.message.oldest_age`, the
one to alert on, and `hino.outbox.message.count`. They read the table by its index, so they stay cheap when many
messages wait. For a dashboard by queue and event, ask the table:

```sql
select kind, name, due_at = 'infinity' as given_up, count(*), min(created_at) as oldest, max(attempts) as attempts
from outbox_messages group by kind, name, given_up;
```

On SQLite a message that was given up has `8640000000000000` as its `due_at`, the last date of
JavaScript, and not `infinity`: write `due_at = 8640000000000000 as given_up`. The dates are
milliseconds since 1970.

A message that can never be sent, such as one for a queue that Redis has under another type, is deleted by hand:
`delete from outbox_messages where message_id = '...'`.

The [health endpoint](lifecycle.md) does not report any of this: to take an instance out of the load
balancer would not send a message sooner.

An `emit` that no running instance has a listener for waits too. That is so during a deployment, until
the instances with the listener are there, and when the listener was removed, for ever or until it is
given up.

### Giving up

```ts
outbox({ database: Database, table: outboxMessages, maxAttempts: 2000 })
```

A message that has failed `maxAttempts` times stays in the table and is not sent any more. **An outage
counts too**: while Redis is down every message fails about once in 45 seconds, 80 times in an hour and 2000
times in a day. So take a number that outlasts the longest outage you want to sit out. An instance that has
no listener for an `emit` counts an attempt as well.

`messages({ failed: true })` has what was given up, with `failed.at` and `failed.error`. When the cause is
gone, `retry()` sends it again with all its attempts: every message, or those with the ids you give. A
[command](tasks.md) is a good place for it:

```ts
import { inject } from 'hinojs'
import { Outbox } from 'hinojs/outbox'
import { command } from 'hinojs/tasks'

export const retryOutbox = command({
  description: 'Sends the messages again that were given up',
  options: { list: { type: 'boolean' } },
  async run({ list }) {
    const outbox = inject(Outbox)
    if (list) console.table(await outbox.messages({ failed: true }))
    else console.log(await outbox.retry())
  },
})
```

A task does not send by itself: a running instance finds the messages within five seconds. The table needs no
migration for this. A message that was given up has `infinity` as its `due_at`, and the error in its
`options`. Read `due_at` in SQL: Drizzle makes an `Invalid Date` of `infinity`.

`messages()` without an argument has the ones that were given up too, for they were not sent. To count what
waits, use `messages({ failed: false })`.

## Shutdown

`app.close()` first sends what was just committed, and waits up to five seconds for what is on its way,
before any plugin stops. Then nothing more is sent. What a consumer commits while the queue
stops is in the table, for another instance or for the next start.

## Traces

With [`otel()`](opentelemetry.md) a job goes on with the trace of the request that wrote it, also when
another process sends it: `POST /orders`, `send receipts` when `add()` is called, `process receipts`.
The listeners of an event are in that trace too.

## Testing

`testOutbox()` writes the messages and does not send them. `messages()` is what would be sent, and
`flush()` sends it:

```ts
import { memoryDatabase } from 'hinojs/drizzle'
import { Outbox, testOutbox } from 'hinojs/outbox'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('a new user gets a welcome', async () => {
  const app = await createTestApp({
    ...options,
    overrides: [await memoryDatabase(Database, { migrations }), testOutbox()],
  })
  await app.get(UserService).register(ada)

  expect(await app.get(Outbox).messages()).toMatchObject([
    { kind: 'job', name: 'welcome', payload: { userId: 1 } },
    { kind: 'emit', name: 'user.registered', payload: { userId: 1 } },
  ])
  await app.get(Outbox).flush() // now the consumers get them
  await app.close()
})
```

On SQLite `memoryDatabase()` is that of `hinojs/drizzle/node-sqlite`.

Without `testOutbox()` the app sends as in production, and `await app.get(Outbox).flush()` waits until
it has. Inside `transaction()` it rejects, for nothing is written yet. A rolled-back transaction is worth
a test: `messages()` is empty after it.

## Example

The [outbox example](../examples/outbox/README.md) stores an order with its job and its event, and has a
consumer that does a message once. The [SQLite example](../examples/sqlite/README.md) has a job in the
outbox of a database on SQLite.

All the examples are described in [Examples](examples.md).
