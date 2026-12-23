# Scheduled jobs

Hono handles requests. Most backends also run work on a clock: reports, clean-ups, syncs.
The schedule plugin runs methods of your providers on a schedule, with the same injected
services as your controllers.

```powershell
pnpm add croner
```

```ts
import { createApp, Injectable, inject } from 'hino'
import { Cron, Interval, schedule, Timeout } from 'hino/schedule'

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
`onApplicationBootstrap`, so everything they use is ready.

## Overlap

If a run is still going when the next one is due, the next one is skipped and a warning is
logged. This is what you want for a job that occasionally takes longer than its interval.
Allow parallel runs with `{ overlap: true }`.

## Errors

A job that throws is logged with its name and keeps its schedule. It never crashes the
process.

## Shutdown

On `app.close()`, and so on `SIGTERM` with `listen`, timers stop and runs that are still
going are awaited before shutdown hooks run. A job can therefore rely on its database
connection until it finishes.

## The scheduler

`Scheduler` lists jobs and runs one on demand:

```ts
import { Scheduler } from 'hino/schedule'

const scheduler = app.get(Scheduler)
scheduler.jobs() // [{ name: 'Maintenance.purgeExpiredSessions', kind: 'cron', schedule: '0 3 * * *', runs, skipped, running, lastError }]
await scheduler.run('Maintenance.purgeExpiredSessions')
```

A job's name is `ClassName.method` unless you pass `{ name }`.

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
`schedule({ adapter })` replaces the default, which uses croner and Node timers.
