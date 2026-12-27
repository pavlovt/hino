# Scheduled jobs

Hono handles requests. Most backends also run work on a clock: reports, clean-ups, syncs.
The schedule plugin runs methods of your providers on a schedule, with the same injected
services as your controllers.

```powershell
pnpm add croner
```

(Not on [Cloudflare Workers](cloudflare.md#schedules), where Cloudflare is the clock.)

```ts
import { createApp, Injectable, inject } from 'hinojs'
import { Cron, Interval, schedule, Timeout } from 'hinojs/schedule'

@Injectable()
class Maintenance {
  private sessions = inject(SessionStore)

  @Cron('0 3 * * *', { timezone: 'Europe/Sofia' })
  async purgeExpiredSessions() {
    await this.sessions.purge()
  }

  @Interval(30_000)
  refreshRates() {}

  @Timeout(5_000)
  warmCache() {}
}

const app = await createApp({
  controllers,
  plugins: [schedule()],
  providers: [Maintenance], // nothing injects it, so list it
})
```

| Decorator | Runs |
|---|---|
| `@Cron(expression, options)` | on a cron schedule: five fields, or six with seconds first |
| `@Interval(ms, options)` | every `ms` milliseconds, first one interval after boot |
| `@Timeout(ms, options)` | once, `ms` milliseconds after boot |

Jobs can live on any singleton provider or controller. They start after
`onApplicationBootstrap`, so everything they use is ready. A job on a request-scoped or
transient provider stops the boot: jobs are collected once, from the singletons. List the
provider in `providers`: one that is first created by a request is created too late, and
logs a warning that its jobs will not run.

## Overlap

If a run is still going when the next one is due, the next one is skipped and a warning is
logged. This is what you want for a job that occasionally takes longer than its interval.
Allow parallel runs with `{ overlap: true }`.

Each instance of the app counts its own runs alone, also with `{ lock: true }`. With
[`lock: 'exclusive'`](instances.md#a-job-that-never-runs-beside-itself) a run on any instance counts.

## More than one instance

Every instance of the app has the timers, so a job runs once in each. For a cron job that
one instance should run, ask for a lock, and give the plugin a lock that the instances
share:

```ts
import { Cron, redisLock, schedule } from 'hinojs/schedule'

@Injectable()
export class Reports {
  @Cron('0 7 * * *', { lock: true })
  async sendDaily() {}
}

const app = await createApp({
  plugins: [schedule({ lock: redisLock(redis) })],
  providers: [Reports],
})
```

`lockTtl` sets how long a tick's lock is held (at least 660000 ms; by default 7 days, or 1 day for a
schedule with seconds that runs more often than once a minute), and `lockWait` how long the lock may
take to answer (10000 ms).

A cron expression or time zone that croner cannot read stops the boot, before the bootstrap hooks.

Each tick is run by the instance that takes the tick's lock first.
[More than one instance](instances.md#a-cron-job-that-one-instance-runs) has the rules:
what happens without a shared lock, when Redis is down, and how to write a lock for another
store. A job that may take longer than its period has `lock: 'exclusive'`:
[A job that never runs beside itself](instances.md#a-job-that-never-runs-beside-itself).

## Errors

A job that throws is logged with its name and keeps its schedule. It never crashes the
process.

## Shutdown

On `app.close()`, and so on `SIGTERM` with `listen`, timers stop and runs that are still
going are awaited before shutdown hooks run. A job can therefore rely on its database
connection until it finishes. A job with `lock: 'exclusive'` keeps its lock until then, and gives it
back before the hooks.

## The scheduler

`Scheduler` lists jobs and runs one on demand:

```ts
import { Scheduler } from 'hinojs/schedule'

const scheduler = app.get(Scheduler)
scheduler.jobs() // [{ name: 'Maintenance.purgeExpiredSessions', kind: 'cron', schedule: '0 3 * * *', runs, skipped, elsewhere, running, lastError }]
await scheduler.run('Maintenance.purgeExpiredSessions')
```

A job's name is `ClassName.method` unless you pass `{ name }`. `run` does not ask for the lock of a job
with `lock: true`. With `lock: 'exclusive'` it does, and rejects with a `LockHeldError` when the job runs
already.

## Testing

Run the job directly instead of waiting for the clock:

```ts
const app = await createTestApp({
  plugins: [schedule()],
  providers: [Maintenance],
  overrides: [{ provide: SessionStore, useValue: fakeStore }],
})
await app.get(Scheduler).run('Maintenance.purgeExpiredSessions')
expect(fakeStore.purged).toBe(true)
```

Vitest's fake timers also work with cron expressions.

## Other runtimes

Timers are behind a small `ScheduleAdapter` interface (`cron`, `interval`, `timeout`).
`schedule({ adapter })` replaces the default, which uses croner and Node timers. An
adapter's `cron` can pass its `tick` the moment the schedule named; a job with `lock`
names the tick by it.

On Cloudflare Workers, `@Cron()` runs from Cron Triggers: see [Cloudflare Workers](cloudflare.md#schedules).

## Example

The [jobs example](../examples/jobs/app.ts) has a cron job and an interval with an injected service, and
a test that runs a job by name.

All the examples are described in [Examples](examples.md).
