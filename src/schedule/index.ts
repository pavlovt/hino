import type { App, Plugin } from '../app.js'
import { forLog } from '../error-for-log.js'
import type { MethodDecorator } from '../http/decorators.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'
import type { AroundWork } from '../work.js'

export interface JobOptions {
  /** Name in logs and in `Scheduler`. Default `ClassName.method`. */
  name?: string
  /**
   * Let a run start while the previous one is still going. Default `false`: the new run is skipped.
   * Each instance of the app looks at its own runs alone, also with `lock`.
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
   */
  lock?: boolean
}

type JobDefinition =
  | { kind: 'cron'; expression: string; options: CronOptions }
  | { kind: 'interval'; ms: number; options: JobOptions }
  | { kind: 'timeout'; ms: number; options: JobOptions }

const JOBS = createMetaKey<JobDefinition[]>('schedule.jobs')

function job(definition: JobDefinition): MethodDecorator {
  return (_value, context) =>
    updateMemberMeta(context as MemberContext, JOBS, (current = []) => [definition, ...current])
}

/** Runs the method on a cron schedule. Five fields, or six with seconds first: `0 3 * * *`. */
export function Cron(expression: string, options: CronOptions = {}): MethodDecorator {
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
export function Interval(ms: number, options: JobOptions = {}): MethodDecorator {
  checkDelay('Interval', ms)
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

/** The default adapter: croner for cron expressions, timers for the rest. */
export async function nodeScheduleAdapter(): Promise<ScheduleAdapter> {
  const { Cron: Croner } = await import('croner')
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
function lockTtl(expression: string): number {
  const fields = expression.trim().split(/\s+/)
  return fields.length > 5 && !/^\d+$/.test(fields[0]!) ? DAY : 7 * DAY
}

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
  /** Runs skipped because the previous one was still going. */
  readonly skipped: number
  /** Ticks of a job with `lock` that another instance ran. */
  readonly elsewhere: number
  readonly running: boolean
  readonly lastError: unknown
}

interface JobState {
  definition: JobDefinition
  name: string
  invoke: () => unknown
  runs: number
  skipped: number
  elsewhere: number
  active: Set<Promise<void>>
  lastError: unknown
}

/** The app's scheduled jobs. Inject it to list jobs or to run one now, for example in a test. */
export class Scheduler {
  readonly #jobs = new Map<string, JobState>()
  #stops: Array<() => void> = []
  #logger: Logger | undefined
  #lock: LockAdapter | undefined
  #around: AroundWork | undefined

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
   * `lock` runs here without asking for the lock.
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
          const method = (instance as Record<string | symbol, () => unknown>)[member]!
          this.#jobs.set(name, {
            definition,
            name,
            invoke: () => method.call(instance),
            runs: 0,
            skipped: 0,
            elsewhere: 0,
            active: new Set(),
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
    await Promise.all([...this.#jobs.values()].flatMap((state) => [...state.active]))
  }

  /** Whether this instance runs the tick: `true` when it took the tick's lock. */
  async #takes(state: JobState, scheduledFor: Date | undefined): Promise<boolean> {
    // The instances' timers fire for the same moment of the schedule, so the moment names the tick.
    const tick = scheduledFor ?? new Date(Math.round(Date.now() / 1000) * 1000)
    const late = Date.now() - tick.getTime()
    const { definition } = state
    const ttl = lockTtl(definition.kind === 'cron' ? definition.expression : '')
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
            () => reject(new Error(`The lock did not answer in ${LOCK_WAIT / 1000} seconds`)),
            LOCK_WAIT,
          )
        }),
      ])
      if (taken) return true
      state.elsewhere++
      this.#logger?.debug('Scheduled job left to another instance', { job: state.name })
    } catch (error) {
      // Not run: a second run is what the lock is there to prevent.
      state.lastError = error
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
    if (!manual && !state.definition.options.overlap && state.active.size > 0) {
      state.skipped++
      this.#logger?.warn('Scheduled job skipped: the previous run is still going', { job: state.name })
      return Promise.resolve()
    }
    const run = (async () => {
      if (!manual && wantsLock(state.definition) && !(await this.#takes(state, scheduledFor))) return
      const invoke = async () => {
        try {
          await state.invoke()
          state.lastError = undefined
        } catch (error) {
          state.lastError = error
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
    })()
    state.active.add(run)
    return run.finally(() => state.active.delete(run))
  }
}

const wantsLock = (definition: JobDefinition) =>
  definition.kind === 'cron' && definition.options.lock === true

export interface ScheduleOptions {
  adapter?: ScheduleAdapter
  /**
   * The lock for `@Cron(..., { lock: true })` jobs. Default: `memoryLock()`, which one process
   * sees. With more than one instance, pass a lock they share: `redisLock(redis)`.
   */
  lock?: LockAdapter
}

/**
 * Enables `@Cron`, `@Interval` and `@Timeout` on providers and controllers:
 * `createApp({ plugins: [schedule()], providers: [CleanupJobs] })`.
 * Jobs start after bootstrap hooks. On close, timers stop and running jobs are awaited.
 */
export function schedule(options: ScheduleOptions = {}): Plugin {
  // One scheduler for each app that gets this plugin, not one for the plugin.
  const schedulers = new WeakMap<App, Scheduler>()
  return {
    name: 'schedule',
    providers: [{ provide: Scheduler, useFactory: () => new Scheduler() }],
    setup(app) {
      const scheduler = app.get(Scheduler)
      schedulers.set(app, scheduler)
      scheduler._collect(app)
    },
    start: async (app) =>
      schedulers.get(app)?._start(options.adapter ?? (await nodeScheduleAdapter()), options.lock),
    stop: (app) => schedulers.get(app)?._stop(),
  }
}
