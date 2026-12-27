import type { App, Plugin } from '../app.js'
import { providedBy } from '../di/decorators.js'
import { forLog } from '../error-for-log.js'
import type { MethodDecorator } from '../http/decorators.js'
import { type HeldLock, LockAbortedError, LockHeldError, Locks } from '../lock/index.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'
import { memoryOnDemand, needsProcess, type Platform } from '../on-demand.js'
import type { AroundWork } from '../work.js'

export interface JobOptions {
  /** Name in logs and in `Scheduler`. Default `ClassName.method`. */
  name?: string
  /**
   * Let a run start while the previous one is still going. Default `false`: the new run is skipped.
   * Each instance of the app looks at its own runs alone, unless `lock` is `'exclusive'`.
   */
  overlap?: boolean
}

export interface CronOptions extends JobOptions {
  /** IANA time zone, for example `Europe/Sofia`. Default: the system's. */
  timezone?: string
  /**
   * For an app that runs as more than one instance: each tick of the schedule is run by one
   * of them, the one that takes the tick's lock first. Give `schedule({ lock })` a lock that
   * the instances share, such as `redisLock(redis)`. Default `false`: every instance runs it.
   *
   * `'exclusive'` does the same, and holds a lock of the job for as long as it runs: a tick that
   * comes while any instance still runs the job is skipped. It needs the `locks()` plugin of
   * `hinojs/lock` too, with a store that the instances share. The method gets a {@link HeldLock},
   * whose `signal` aborts when the lock is lost.
   */
  lock?: boolean | 'exclusive'
}

export interface IntervalOptions extends JobOptions {
  /**
   * `'exclusive'` holds a lock of the job for as long as it runs, as for `@Cron()`: no two instances
   * run it at the same time. Each still runs it at its own times, because their intervals begin
   * when they start. For one run in each period, over all instances, use `@Cron()`.
   */
  lock?: 'exclusive'
}

type JobDefinition =
  | { kind: 'cron'; expression: string; options: CronOptions }
  | { kind: 'interval'; ms: number; options: IntervalOptions }
  | { kind: 'timeout'; ms: number; options: JobOptions }

const JOBS = createMetaKey<JobDefinition[]>('schedule.jobs')

function job(definition: JobDefinition): MethodDecorator {
  return (_value, context) =>
    updateMemberMeta(context as MemberContext, JOBS, (current = []) => [definition, ...current])
}

const isExclusive = (definition: JobDefinition) =>
  definition.kind !== 'timeout' && definition.options.lock === 'exclusive'

function checkOverlap(decorator: string, options: CronOptions | IntervalOptions): void {
  if (options.overlap && options.lock === 'exclusive') {
    throw new Error(
      `hino: @${decorator}(): \`overlap: true\` lets two runs go on at once, and \`lock: 'exclusive'\` ` +
        'does not. Leave one of them out.',
    )
  }
}

/** Runs the method on a cron schedule. Five fields, or six with seconds first: `0 3 * * *`. */
export function Cron(expression: string, options: CronOptions = {}): MethodDecorator {
  checkOverlap('Cron', options)
  return job({ kind: 'cron', expression, options })
}

const checkDelay = (decorator: string, ms: number): void => {
  // A timer takes a 32-bit number of milliseconds. Node runs a longer one after 1 ms.
  if (!Number.isFinite(ms) || ms < 1 || ms > 2_147_483_647) {
    throw new Error(
      `hino: @${decorator}(${ms}): the time is a number of milliseconds from 1 to 2147483647, ` +
        'which is about 24 days. For a longer one, use @Cron().',
    )
  }
}

/** Runs the method every `ms` milliseconds, starting one interval after boot. */
export function Interval(ms: number, options: IntervalOptions = {}): MethodDecorator {
  checkDelay('Interval', ms)
  checkOverlap('Interval', options)
  // The types say it too. Ignored without a word, it would run on every instance.
  if ((options.lock as unknown) === true) {
    throw new Error(
      'hino: @Interval(): `lock: true` is for @Cron(), whose ticks the instances share. Write ' +
        "`lock: 'exclusive'`, or a cron expression such as '*/30 * * * * *'.",
    )
  }
  return job({ kind: 'interval', ms, options })
}

/** Runs the method once, `ms` milliseconds after boot. */
export function Timeout(ms: number, options: JobOptions = {}): MethodDecorator {
  checkDelay('Timeout', ms)
  return job({ kind: 'timeout', ms, options })
}

/** Starts timers. Replace it to run schedules on another runtime, or to drive them by hand in tests. */
export interface ScheduleAdapter {
  /**
   * Calls `tick` on the schedule until the returned function is called. Pass `tick` the
   * moment the schedule named, when the adapter knows it: a job with `lock` uses it to tell
   * one tick from the next. Without it, the time of the call is rounded to a second.
   */
  cron(expression: string, options: { timezone?: string }, tick: (scheduledFor?: Date) => void): () => void
  interval(ms: number, tick: () => void): () => void
  timeout(ms: number, tick: () => void): () => void
}

// With the `catch`, a bundler lets a Worker pass that has no croner: Cloudflare calls the jobs there.
const croner = () =>
  import('croner').catch((cause: unknown) => {
    throw new Error('hino: schedule() needs the package `croner`. Install it: npm install croner', { cause })
  })

/** The default adapter: croner for cron expressions, timers for the rest. */
export async function nodeScheduleAdapter(): Promise<ScheduleAdapter> {
  const { Cron: Croner } = await croner()
  return {
    cron(expression, options, tick) {
      // The moment that is due next. When the timer fires, that is the tick it fires for,
      // however late the event loop lets it run.
      let due: Date | null = null
      const cron = new Croner(expression, { timezone: options.timezone }, () => {
        const scheduledFor = due
        due = cron.nextRun()
        tick(scheduledFor ?? undefined)
      })
      due = cron.nextRun()
      return () => cron.stop()
    },
    interval(ms, tick) {
      const timer = setInterval(tick, ms)
      return () => clearInterval(timer)
    },
    timeout(ms, tick) {
      const timer = setTimeout(tick, ms)
      return () => clearTimeout(timer)
    },
  }
}

/**
 * A lock that the instances of an app share, so that one of them runs a tick of a
 * `@Cron(..., { lock: true })` job. Write one for the store you have: it is one function.
 */
export interface LockAdapter {
  /**
   * Takes the lock `name` for `ttl` milliseconds. Resolves to `true` for the one caller that
   * got it, and to `false` for every other caller until the time is over. It is not given back. The
   * time is up to a week: a store that does not forget by itself has to delete what is over.
   */
  acquire(name: string, ttl: number): boolean | Promise<boolean>
}

/**
 * A lock in the memory of this process. It is the default, and it is what a test of two apps
 * shares. Two processes do not share it: for those, use `redisLock`.
 */
export function memoryLock(): LockAdapter {
  const until = new Map<string, number>()
  return {
    acquire(name, ttl) {
      const now = Date.now()
      for (const [key, end] of until) if (end <= now) until.delete(key)
      if (until.has(name)) return false
      until.set(name, now + ttl)
      return true
    },
  }
}

/** The one command of a Redis client that `redisLock` uses. An ioredis instance fits. */
export interface RedisLockClient {
  set(key: string, value: string, px: 'PX', milliseconds: number, nx: 'NX'): Promise<unknown>
}

/**
 * A lock in Redis, for instances on more than one machine:
 * `schedule({ lock: redisLock(redis) })`, with the ioredis instance the app already has.
 * `prefix` comes before each key; default `hino:lock:`. Two apps on one Redis need two prefixes.
 */
export function redisLock(redis: RedisLockClient, options: { prefix?: string } = {}): LockAdapter {
  const prefix = options.prefix ?? 'hino:lock:'
  return {
    // SET with NX answers OK to the one caller that created the key, and null to the others.
    acquire: async (name, ttl) => (await redis.set(prefix + name, '1', 'PX', ttl, 'NX')) === 'OK',
  }
}

/**
 * How long a tick's lock lasts. The lock is per tick, so it never stands in the way of the next one, and
 * it is there for the instance that asks late: a laptop that slept, a container that was frozen. A week
 * of a job that runs each minute is 10080 small keys; one that runs more often keeps a day.
 */
const DAY = 86_400_000
function tickTtl(expression: string): number {
  const fields = expression.trim().split(/\s+/)
  return fields.length > 5 && !/^\d+$/.test(fields[0]!) ? DAY : 7 * DAY
}

/**
 * The longest run on a platform that calls the app: Cloudflare ends one after 15 minutes, and what it ends
 * never says so. Without this, `overlap: false` would skip the job for as long as the instance lives.
 */
const MOST_ON_DEMAND = 900_000

/** Of that time, what is left for clocks that differ: later than this nobody knows whether another ran it. */
const SPARE = 600_000

/**
 * How long a lock may take to answer. A client that waits for a store that is down would
 * otherwise run the job much later, and would keep the app from closing.
 */
const LOCK_WAIT = 10_000

export interface JobInfo {
  readonly name: string
  readonly kind: 'cron' | 'interval' | 'timeout'
  /** The cron expression, or the delay in milliseconds. */
  readonly schedule: string | number
  /** Completed runs, failed ones included. */
  readonly runs: number
  /** Runs skipped because the previous one was still going, with `lock: 'exclusive'` on any instance. */
  readonly skipped: number
  /** Ticks of a job with `lock` that another instance ran. */
  readonly elsewhere: number
  readonly running: boolean
  readonly lastError: unknown
}

interface JobState {
  definition: JobDefinition
  name: string
  invoke: (lock: HeldLock | undefined) => unknown
  runs: number
  skipped: number
  elsewhere: number
  /** The runs that go on, each with the time it began. */
  active: Map<Promise<void>, number>
  /** Runs that failed, and ticks that could not take their lock. */
  failures: number
  lastError: unknown
}

/** The app's scheduled jobs. Inject it to list jobs or to run one now, for example in a test. */
export class Scheduler {
  readonly #jobs = new Map<string, JobState>()
  #stops: Array<() => void> = []
  #logger: Logger | undefined
  #lock: LockAdapter | undefined
  #locks: Locks | undefined
  #around: AroundWork | undefined
  /** After this time a run is over, whether it has said so or not. */
  #mostTime = Number.POSITIVE_INFINITY

  /** Every job with its counters. */
  jobs(): JobInfo[] {
    return [...this.#jobs.values()].map((state) => ({
      name: state.name,
      kind: state.definition.kind,
      schedule: state.definition.kind === 'cron' ? state.definition.expression : state.definition.ms,
      runs: state.runs,
      skipped: state.skipped,
      elsewhere: state.elsewhere,
      running: state.active.size > 0,
      lastError: state.lastError,
    }))
  }

  /**
   * Runs a job now and waits for it. Errors are logged, as for a scheduled run. A job with
   * `lock: true` runs here without asking for the lock. One with `lock: 'exclusive'` takes the
   * job's lock, and this rejects with a `LockHeldError` when a run has it, on any instance.
   */
  run(name: string): Promise<void> {
    const state = this.#jobs.get(name)
    if (!state)
      throw new Error(
        `hino: no scheduled job named ${name}. Known jobs: ${[...this.#jobs.keys()].join(', ')}`,
      )
    return this.#execute(state, true, undefined)
  }

  /** @internal */
  _crons(): Array<{ name: string; expression: string; timezone: string | undefined }> {
    return [...this.#jobs.values()].flatMap(({ name, definition }) =>
      definition.kind === 'cron'
        ? [{ name, expression: definition.expression, timezone: definition.options.timezone }]
        : [],
    )
  }

  #lockTtl: number | undefined
  #lockWait = LOCK_WAIT

  /** @internal The times of the plugin's options. */
  _lockTimes({ lockTtl, lockWait }: ScheduleOptions): void {
    this.#lockTtl = lockTtl
    this.#lockWait = lockWait ?? LOCK_WAIT
  }

  /**
   * @internal Reads every cron expression with croner, which would do so only in `start`, after the
   * bootstrap hooks have run.
   */
  async _checkCrons(): Promise<void> {
    const crons = this._crons()
    if (crons.length === 0) return
    const { Cron: Croner } = await croner()
    for (const { name, expression, timezone } of crons) {
      try {
        // `nextRun` is what reads the time zone. Paused and without a function, nothing is started.
        new Croner(expression, { ...(timezone ? { timezone } : {}), paused: true }).nextRun()
      } catch (cause) {
        throw new Error(
          `hino: the scheduled job ${name} has the cron expression '${expression}'` +
            `${timezone ? ` in the time zone '${timezone}'` : ''}, which croner cannot read: ` +
            `${cause instanceof Error ? cause.message : String(cause)}. Write five fields, or six with ` +
            "seconds first, such as '0 3 * * *', and a time zone such as 'Europe/Sofia'.",
          { cause },
        )
      }
    }
  }

  /** @internal In the place of `_start`, where the platform calls the app at the times of its jobs. */
  _startOnDemand(platform: Platform | undefined, lock: LockAdapter | undefined): void {
    const refused = [...this.#jobs.values()].filter(
      ({ definition }) => !platform || definition.kind !== 'cron',
    )
    if (refused.length > 0) {
      throw needsProcess(
        `${platform ? 'jobs with @Interval or @Timeout' : 'scheduled jobs (@Cron, @Interval, @Timeout)'}: ` +
          refused.map((state) => state.name).join(', '),
        `They would never run. ${platform ? 'Use @Cron(), or run' : 'Run'} them in a process that serves ` +
          'with listen().',
      )
    }
    if (!platform || this.#jobs.size === 0) return
    for (const { name, expression, timezone } of this._crons()) {
      platform.checkCron(name, expression, timezone)
    }
    this.#lock = lock ?? memoryLock()
    this.#mostTime = MOST_ON_DEMAND
    const locked = [...this.#jobs.values()].filter((state) => wantsLock(state.definition))
    // The app with the sockets runs no job: the others do, and say so.
    if (!lock && locked.length > 0 && platform.sockets !== 'here') {
      this.#logger?.warn(memoryOnDemand('The lock of scheduled jobs is', 'schedule({ lock })'), {
        jobs: locked.map((state) => state.name),
      })
    }
    platform.scheduled = async (expression, scheduledFor) => {
      const asked = platform.normalCron(expression)
      const due = [...this.#jobs.values()].filter(
        ({ definition }) => platform.normalCron((definition as { expression: string }).expression) === asked,
      )
      if (due.length === 0) {
        throw new Error(
          `hino: no @Cron() has the expression '${expression}', which the platform is configured to call. The ` +
            `jobs have: ${[...new Set(this._crons().map((job) => `'${job.expression}'`))].join(', ')}`,
        )
      }
      const failed: string[] = []
      await Promise.all(
        due.map(async (state) => {
          const before = state.failures
          await this.#execute(state, false, scheduledFor)
          if (state.failures > before) failed.push(state.name)
        }),
      )
      // Each is in the log. Thrown so that the platform counts the event as failed too.
      if (failed.length > 0) throw new Error(`hino: scheduled jobs failed: ${failed.join(', ')}`)
    }
  }

  /** @internal */
  _collect(app: App): void {
    this.#logger = app.logger
    this.#around = app._aroundWork
    app.collects((cls) =>
      getMembersWith(cls, JOBS).length > 0 ? 'scheduled jobs (@Cron, @Interval, @Timeout)' : undefined,
    )
    for (const instance of app.instances()) {
      if (typeof instance !== 'object' || instance === null) continue
      const cls = instance.constructor as Class
      for (const [member, definitions] of getMembersWith(cls, JOBS)) {
        for (const definition of definitions) {
          const name = definition.options.name ?? `${cls.name}.${String(member)}`
          if (this.#jobs.has(name))
            throw new Error(`hino: two scheduled jobs are named ${name}. Give one a \`name\`.`)
          if (isExclusive(definition)) {
            if (!app.container.has(Locks))
              throw new Error(
                `hino: the scheduled job ${name} has \`lock: 'exclusive'\`, which needs the plugin of ` +
                  'hinojs/lock. Add locks({ store: redisStore(redis) }) to `plugins`.',
              )
            this.#locks = app.get(Locks)
          }
          const method = (instance as Record<string | symbol, (lock?: HeldLock) => unknown>)[member]!
          this.#jobs.set(name, {
            definition,
            name,
            invoke: (lock) => (lock ? method.call(instance, lock) : method.call(instance)),
            runs: 0,
            skipped: 0,
            elsewhere: 0,
            active: new Map(),
            failures: 0,
            lastError: undefined,
          })
        }
      }
    }
  }

  /** @internal */
  _start(adapter: ScheduleAdapter, lock: LockAdapter | undefined): void {
    this.#lock = lock ?? memoryLock()
    const locked = [...this.#jobs.values()].filter((state) => wantsLock(state.definition))
    if (!lock && locked.length > 0) {
      this.#logger?.warn(
        'Scheduled jobs with `lock` use the lock in memory, which this process alone sees. ' +
          'With more than one instance, pass schedule({ lock: redisLock(redis) }).',
        { jobs: locked.map((state) => state.name) },
      )
    }
    for (const state of this.#jobs.values()) {
      const tick = () => void this.#execute(state, false, undefined)
      const { definition } = state
      if (definition.kind === 'cron') {
        this.#stops.push(
          adapter.cron(
            definition.expression,
            { timezone: definition.options.timezone },
            (scheduledFor) => void this.#execute(state, false, scheduledFor),
          ),
        )
      } else if (definition.kind === 'interval') {
        this.#stops.push(adapter.interval(definition.ms, tick))
      } else {
        this.#stops.push(adapter.timeout(definition.ms, tick))
      }
    }
  }

  /** @internal Stops the timers and waits for running jobs. */
  async _stop(): Promise<void> {
    for (const stop of this.#stops) stop()
    this.#stops = []
    // A run that was asked for by hand may reject. That is for its caller.
    await Promise.allSettled([...this.#jobs.values()].flatMap((state) => [...state.active.keys()]))
  }

  /** Whether this instance runs the tick: `true` when it took the tick's lock. */
  async #takes(state: JobState, scheduledFor: Date | undefined): Promise<boolean> {
    // The instances' timers fire for the same moment of the schedule, so the moment names the tick.
    const tick = scheduledFor ?? new Date(Math.round(Date.now() / 1000) * 1000)
    const late = Date.now() - tick.getTime()
    const { definition } = state
    const ttl = this.#lockTtl ?? tickTtl(definition.kind === 'cron' ? definition.expression : '')
    if (late > ttl - SPARE) {
      this.#logger?.error('Scheduled job not run: this instance is too late to know whether another ran it', {
        job: state.name,
        scheduledFor: tick.toISOString(),
        lateSeconds: Math.round(late / 1000),
      })
      return false
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const taken = await Promise.race([
        this.#lock!.acquire(`${state.name}@${tick.toISOString()}`, ttl),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`The lock did not answer in ${this.#lockWait / 1000} seconds`)),
            this.#lockWait,
          )
        }),
      ])
      if (taken) return true
      state.elsewhere++
      this.#logger?.debug('Scheduled job left to another instance', { job: state.name })
    } catch (error) {
      // Not run: a second run is what the lock is there to prevent.
      state.lastError = error
      state.failures++
      this.#logger?.error('Scheduled job not run: the lock could not be taken', {
        job: state.name,
        error: forLog(error),
      })
    } finally {
      clearTimeout(timer)
    }
    return false
  }

  #execute(state: JobState, manual: boolean, scheduledFor: Date | undefined): Promise<void> {
    for (const [run, since] of state.active) {
      if (Date.now() - since > this.#mostTime) state.active.delete(run)
    }
    if (!manual && !state.definition.options.overlap && state.active.size > 0) {
      state.skipped++
      this.#logger?.warn('Scheduled job skipped: the previous run is still going', { job: state.name })
      return Promise.resolve()
    }
    const run = (async () => {
      if (!manual && wantsLock(state.definition) && !(await this.#takes(state, scheduledFor))) return
      if (isExclusive(state.definition)) await this.#alone(state, manual)
      else await this.#perform(state, manual, undefined)
    })()
    state.active.set(run, Date.now())
    return run.finally(() => state.active.delete(run))
  }

  /** Runs the job under its own lock, which the tick's lock is not: that one says who runs the tick. */
  async #alone(state: JobState, manual: boolean): Promise<void> {
    let began = false
    try {
      await this.#locks!.run(`schedule:${state.name}`, (lock) => {
        began = true
        return this.#perform(state, manual, lock)
      })
    } catch (error) {
      if (began) {
        // The job threw the signal's reason, or waited with the signal for another lock, and that
        // is in the log.
        const { lastError } = state
        state.lastError = error
        if (lastError === undefined) state.failures++
        if (lastError === error || (lastError instanceof LockAbortedError && lastError.cause === error))
          return
        this.#logger?.error('Scheduled job lost its lock: another run may have gone on beside it', {
          job: state.name,
          error: forLog(error),
        })
        return
      }
      if (manual) throw error
      if (error instanceof LockHeldError) {
        state.skipped++
        // The timers of an interval are not in step, so there it is no sign of a job that is slow.
        this.#logger?.[state.definition.kind === 'cron' ? 'warn' : 'debug'](
          'Scheduled job skipped: a run on another instance still holds its lock',
          { job: state.name },
        )
        return
      }
      state.lastError = error
      state.failures++
      this.#logger?.error('Scheduled job not run: the lock could not be taken', {
        job: state.name,
        error: forLog(error),
      })
    }
  }

  /** One run. What the job throws is logged, and does not reject. */
  async #perform(state: JobState, manual: boolean, lock: HeldLock | undefined): Promise<void> {
    const invoke = async () => {
      try {
        await state.invoke(lock)
        state.lastError = undefined
      } catch (error) {
        state.lastError = error
        state.failures++
        this.#logger?.error('Scheduled job failed', { job: state.name, error: forLog(error) })
        throw error
      }
    }
    const { kind } = state.definition
    try {
      await (this.#around
        ? this.#around(
            { kind: 'schedule.run', name: state.name, detached: !manual, details: { type: kind } },
            invoke,
          )
        : invoke())
    } catch {
      // Logged above. The error is thrown on for what runs around the job.
    } finally {
      state.runs++
    }
  }
}
providedBy(Scheduler, 'schedule', 'hinojs/schedule')

const wantsLock = (definition: JobDefinition) =>
  definition.kind === 'cron' && (definition.options.lock === true || definition.options.lock === 'exclusive')

export interface ScheduleOptions {
  /** What starts the timers. Not used by `createWorker()`, where Cloudflare calls the app at the times. */
  adapter?: ScheduleAdapter
  /**
   * The lock of a tick, for `@Cron()` jobs with `lock`. Default: `memoryLock()`, which one process
   * sees. With more than one instance, pass a lock they share: `redisLock(redis)`.
   */
  lock?: LockAdapter
  /**
   * How long a tick's lock is held in `lock`, in milliseconds, from 660000 (11 minutes). An instance
   * that asks later than this less 10 minutes does not run the tick. Default: 7 days, and 1 day for a
   * schedule with seconds that runs more often than once a minute.
   */
  lockTtl?: number
  /** How long `lock` may take to answer before the run is given up, in milliseconds. Default 10000. */
  lockWait?: number
}

function checkLockTimes({ lockTtl, lockWait }: ScheduleOptions): void {
  if (lockTtl !== undefined && !(Number.isSafeInteger(lockTtl) && lockTtl >= SPARE + 60_000)) {
    throw new Error(
      `hino: schedule({ lockTtl }) is ${lockTtl}. It is a whole number of milliseconds, from ${SPARE + 60_000}.`,
    )
  }
  if (lockWait !== undefined && !(Number.isInteger(lockWait) && lockWait >= 1 && lockWait <= 2_147_483_647)) {
    throw new Error(
      `hino: schedule({ lockWait }) is ${lockWait}. It is a number of milliseconds, from 1 to 2147483647.`,
    )
  }
}

/**
 * Enables `@Cron`, `@Interval` and `@Timeout` on providers and controllers:
 * `createApp({ plugins: [schedule()], providers: [CleanupJobs] })`.
 * Jobs start after bootstrap hooks. On close, timers stop and running jobs are awaited.
 */
export function schedule(options: ScheduleOptions = {}): Plugin {
  checkLockTimes(options)
  // One scheduler for each app that gets this plugin, not one for the plugin.
  const schedulers = new WeakMap<App, Scheduler>()
  return {
    name: 'schedule',
    providers: [{ provide: Scheduler, useFactory: () => new Scheduler() }],
    async setup(app) {
      const scheduler = app.get(Scheduler)
      schedulers.set(app, scheduler)
      scheduler._lockTimes(options)
      scheduler._collect(app)
      app._crons = () => scheduler._crons()
      // Another adapter reads expressions its own way, and a platform checks them itself.
      if (!options.adapter && app.serving && !app.onDemand) await scheduler._checkCrons()
    },
    start: async (app) =>
      schedulers.get(app)?._start(options.adapter ?? (await nodeScheduleAdapter()), options.lock),
    startOnDemand(app) {
      schedulers.get(app)!._startOnDemand(app._platform, options.lock)
    },
    stop: (app) => schedulers.get(app)?._stop(),
  }
}
