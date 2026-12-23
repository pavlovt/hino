import type { App, Plugin } from '../app.js'
import type { MethodDecorator } from '../http/decorators.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'

export interface JobOptions {
  /** Name in logs and in `Scheduler`. Default `ClassName.method`. */
  name?: string
  /** Let a run start while the previous one is still going. Default `false`: the new run is skipped. */
  overlap?: boolean
}

export interface CronOptions extends JobOptions {
  /** IANA time zone, for example `Europe/Sofia`. Default: the system's. */
  timezone?: string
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

/** Runs the method every `ms` milliseconds, starting one interval after boot. */
export function Interval(ms: number, options: JobOptions = {}): MethodDecorator {
  return job({ kind: 'interval', ms, options })
}

/** Runs the method once, `ms` milliseconds after boot. */
export function Timeout(ms: number, options: JobOptions = {}): MethodDecorator {
  return job({ kind: 'timeout', ms, options })
}

/** Starts timers. Replace it to run schedules on another runtime, or to drive them by hand in tests. */
export interface ScheduleAdapter {
  /** Calls `tick` on the schedule until the returned function is called. */
  cron(expression: string, options: { timezone?: string }, tick: () => void): () => void
  interval(ms: number, tick: () => void): () => void
  timeout(ms: number, tick: () => void): () => void
}

/** The default adapter: croner for cron expressions, timers for the rest. */
export async function nodeScheduleAdapter(): Promise<ScheduleAdapter> {
  const { Cron: Croner } = await import('croner')
  return {
    cron(expression, options, tick) {
      const cron = new Croner(expression, { timezone: options.timezone }, tick)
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

export interface JobInfo {
  readonly name: string
  readonly kind: 'cron' | 'interval' | 'timeout'
  /** The cron expression, or the delay in milliseconds. */
  readonly schedule: string | number
  /** Completed runs, failed ones included. */
  readonly runs: number
  /** Runs skipped because the previous one was still going. */
  readonly skipped: number
  readonly running: boolean
  readonly lastError: unknown
}

interface JobState {
  definition: JobDefinition
  name: string
  invoke: () => unknown
  runs: number
  skipped: number
  active: Set<Promise<void>>
  lastError: unknown
}

/** The app's scheduled jobs. Inject it to list jobs or to run one now, for example in a test. */
export class Scheduler {
  readonly #jobs = new Map<string, JobState>()
  #stops: Array<() => void> = []
  #logger: Logger | undefined

  /** Every job with its counters. */
  jobs(): JobInfo[] {
    return [...this.#jobs.values()].map((state) => ({
      name: state.name,
      kind: state.definition.kind,
      schedule: state.definition.kind === 'cron' ? state.definition.expression : state.definition.ms,
      runs: state.runs,
      skipped: state.skipped,
      running: state.active.size > 0,
      lastError: state.lastError,
    }))
  }

  /** Runs a job now and waits for it. Errors are logged, as for a scheduled run. */
  run(name: string): Promise<void> {
    const state = this.#jobs.get(name)
    if (!state)
      throw new Error(
        `hino: no scheduled job named ${name}. Known jobs: ${[...this.#jobs.keys()].join(', ')}`,
      )
    return this.#execute(state, true)
  }

  /** @internal */
  _collect(app: App): void {
    this.#logger = app.logger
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
            active: new Set(),
            lastError: undefined,
          })
        }
      }
    }
  }

  /** @internal */
  _start(adapter: ScheduleAdapter): void {
    for (const state of this.#jobs.values()) {
      const tick = () => void this.#execute(state, false)
      const { definition } = state
      if (definition.kind === 'cron') {
        this.#stops.push(adapter.cron(definition.expression, { timezone: definition.options.timezone }, tick))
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

  #execute(state: JobState, manual: boolean): Promise<void> {
    if (!manual && !state.definition.options.overlap && state.active.size > 0) {
      state.skipped++
      this.#logger?.warn('Scheduled job skipped: the previous run is still going', { job: state.name })
      return Promise.resolve()
    }
    const run = (async () => {
      try {
        await state.invoke()
        state.lastError = undefined
      } catch (error) {
        state.lastError = error
        this.#logger?.error('Scheduled job failed', { job: state.name, error })
      } finally {
        state.runs++
      }
    })()
    state.active.add(run)
    return run.finally(() => state.active.delete(run))
  }
}

export interface ScheduleOptions {
  adapter?: ScheduleAdapter
}

/**
 * Enables `@Cron`, `@Interval` and `@Timeout` on providers and controllers:
 * `createApp({ plugins: [schedule()], providers: [CleanupJobs] })`.
 * Jobs start after bootstrap hooks. On close, timers stop and running jobs are awaited.
 */
export function schedule(options: ScheduleOptions = {}): Plugin {
  const scheduler = new Scheduler()
  return {
    name: 'schedule',
    providers: [{ provide: Scheduler, useValue: scheduler }],
    setup: (app) => scheduler._collect(app),
    start: async () => scheduler._start(options.adapter ?? (await nodeScheduleAdapter())),
    stop: () => scheduler._stop(),
  }
}
