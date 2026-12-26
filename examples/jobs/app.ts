/**
 * Scheduled jobs: methods that run on a clock, as cron or at an interval, with the same
 * injected services as a controller.
 *
 * Guide: docs/jobs.md
 *
 * Not like Nest: no `ScheduleModule.forRoot()` and no `SchedulerRegistry`. The decorators
 * have Nest's names but come from `hinojs/schedule`; `schedule()` is a plugin of `createApp`,
 * and `Scheduler` lists the jobs and runs one by name. Install `croner` for `@Cron`.
 */
import { type AppOptions, Controller, createApp, Get, Injectable, inject } from 'hinojs'
import { Cron, Interval, Scheduler, schedule, Timeout } from 'hinojs/schedule'

@Injectable()
export class Sessions {
  private expiry = new Map<string, number>([
    ['old', 0],
    ['fresh', Number.MAX_SAFE_INTEGER],
  ])

  count = () => this.expiry.size

  purge(now = Date.now()) {
    for (const [id, expires] of this.expiry) if (expires < now) this.expiry.delete(id)
  }
}

@Injectable()
export class Rates {
  refreshed = 0
  warmed = false
}

// Jobs live on any singleton provider or controller.
@Injectable()
export class Maintenance {
  private sessions = inject(Sessions)
  private rates = inject(Rates)

  // Five fields, or six with seconds first. A run that is still going when the next one is
  // due makes the next one skip; { overlap: true } allows both.
  // The name is what the lock and the logs call it: without one it is the class and the method.
  @Cron('0 3 * * *', { timezone: 'Europe/Sofia', name: 'nightly-report' })
  purgeExpiredSessions() {
    this.sessions.purge()
  }

  // Every 30 seconds, first one 30 seconds after boot.
  @Interval(30_000, { overlap: false })
  refreshRates() {
    this.rates.refreshed += 1
  }

  // Once, 5 seconds after boot. A job that throws is logged and keeps its schedule.
  @Timeout(5_000, { name: 'warm-cache' })
  warmCache() {
    this.rates.warmed = true
  }
}

@Controller('jobs')
export class JobController {
  private scheduler = inject(Scheduler)

  @Get()
  list() {
    return this.scheduler.jobs().map(({ name, kind, schedule, runs }) => ({ name, kind, schedule, runs }))
  }
}

export const options = {
  controllers: [JobController],
  plugins: [schedule()],
  // Nothing injects Maintenance, so it is listed, or its jobs would not exist.
  providers: [Maintenance],
} satisfies AppOptions

export const buildApp = () => createApp(options)
