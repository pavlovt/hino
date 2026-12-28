import { AsyncResource } from 'node:async_hooks'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { App, Plugin } from '../app.js'
import type { Backlog } from '../backlog.js'
import { providedBy } from '../di/decorators.js'
import { forLog } from '../error-for-log.js'
import { createEvent, EventBus } from '../events/index.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'
import { needsProcess, type Platform } from '../on-demand.js'
import { doubled } from '../resilience/repeat.js'
import type { AroundWork } from '../work.js'
import { checkJobId } from './ids.js'

export interface QueueDefaults {
  /** How many times a job is tried before it counts as failed. Default 1. */
  attempts?: number
  /** Wait before the second attempt, in milliseconds; it doubles for each attempt after that. Default 1000. */
  backoff?: number
}

export interface AddOptions extends QueueDefaults {
  /** Wait this long before the job can run, in milliseconds. */
  delay?: number
  /**
   * A job id of your own. Adding a job whose id is still waiting or running does nothing. Not a
   * number (`'42'`) and without a colon, which BullMQ refuses: `'order-42'`.
   */
  id?: string
}

export interface ConsumeOptions {
  /** How many jobs of this queue run at once in this process: a whole number from 1. Default 1. */
  concurrency?: number
}

/** A named queue with a typed payload. `In` is what producers add, `Out` what the consumer receives. */
export class QueueDefinition<In = unknown, Out = In> {
  declare readonly __types?: [In, Out]

  constructor(
    readonly name: string,
    readonly schema: StandardSchemaV1 | undefined,
    readonly defaults: QueueDefaults,
  ) {}
}

/**
 * Declares a queue. With a schema, payloads are validated when added and again when consumed:
 * `const Emails = createQueue('emails', z.object({ to: z.email() }), { attempts: 3 })`.
 */
export function createQueue<S extends StandardSchemaV1>(
  name: string,
  schema: S,
  defaults?: QueueDefaults,
): QueueDefinition<StandardSchemaV1.InferInput<S>, StandardSchemaV1.InferOutput<S>>
export function createQueue<T>(
  name: string,
  schema?: undefined,
  defaults?: QueueDefaults,
): QueueDefinition<T, T>
export function createQueue(name: string, schema?: StandardSchemaV1, defaults: QueueDefaults = {}) {
  checkNumbers(`createQueue('${name}')`, defaults)
  return new QueueDefinition(name, schema, defaults)
}

/** `NaN` would make the queue in memory spin, and an adapter's own error names no option. */
function checkNumbers(where: string, { attempts, backoff, delay }: AddOptions): void {
  if (attempts !== undefined && !(Number.isInteger(attempts) && attempts >= 1)) {
    throw new Error(`hino: ${where}: \`attempts\` is a whole number from 1, not ${attempts}.`)
  }
  if (backoff !== undefined && !(Number.isFinite(backoff) && backoff >= 0)) {
    throw new Error(`hino: ${where}: \`backoff\` is a number of milliseconds, 0 or more, not ${backoff}.`)
  }
  // Below 0 is a time that has passed, and the job runs at once.
  if (delay !== undefined && !Number.isFinite(delay)) {
    throw new Error(`hino: ${where}: \`delay\` is a number of milliseconds, not ${delay}.`)
  }
}

/** What a consumer learns about the job besides its payload. */
export interface JobContext {
  readonly id: string
  readonly queue: string
  /** 1 for the first try. */
  readonly attempt: number
  readonly attempts: number
}

/** Throw this from a consumer when trying again cannot help. The job fails at once. */
export class UnrecoverableJobError extends Error {
  override name = 'UnrecoverableJobError'
}

export class QueuePayloadError extends Error {
  override name = 'QueuePayloadError'

  constructor(
    queue: string,
    readonly issues: ReadonlyArray<{ path: string; message: string }>,
  ) {
    super(
      `hino: invalid payload for queue ${queue}:\n${issues.map((issue) => `  ${issue.path || '(payload)'}: ${issue.message}`).join('\n')}`,
    )
  }
}

/** A job as an adapter hands it to Hino. */
export interface AdapterJob {
  id: string
  payload: unknown
  attempt: number
  attempts: number
  /** The `headers` that `add` was given for the job, if any. */
  headers?: Record<string, string> | undefined
}

/** What `QueueAdapter.add` gets besides the payload. */
export type StoreOptions = Required<QueueDefaults> &
  Pick<AddOptions, 'delay' | 'id'> & { headers?: Record<string, string> | undefined }

/** How many jobs a queue has, for the metrics. */
export interface QueueCounts {
  /** Jobs that could run now and that no consumer has taken. */
  waiting: number
  /** Jobs that wait for a time: for their `delay`, or for the next try. */
  delayed: number
  /** Jobs that run. */
  active?: number
  /** Jobs that failed for the last time, as far as the store keeps them. */
  failed?: number
}

/** Where jobs are stored and how they reach consumers. See `memoryQueue()` and `hinojs/queue/bullmq`. */
export interface QueueAdapter {
  /** What the jobs are in, for traces: `bullmq`. Default `hino`. */
  readonly name?: string
  /**
   * Stores a job. `headers` are strings that belong to the job and not to its payload, such as
   * the trace it is a part of: keep them beside it, and give them back in `AdapterJob.headers`.
   */
  add(queue: string, payload: unknown, options: StoreOptions): Promise<{ id: string }>
  /**
   * Throws for a queue name or a job id that `add` would always refuse. The outbox asks before the
   * commit, for after it nobody can choose another id. `Queues` refuses an empty one itself.
   */
  check?(queue: string, id: string | undefined): void
  /**
   * Starts giving jobs of `queue` to `handler`. A rejected handler means the attempt failed;
   * `UnrecoverableJobError` means do not retry. Resolves to a function that stops taking jobs
   * and waits for the running ones. `defaults` are those of `createQueue()`.
   */
  consume(
    queue: string,
    options: Required<ConsumeOptions> & { defaults?: QueueDefaults },
    handler: (job: AdapterJob) => Promise<void>,
  ): Promise<() => Promise<void>>
  /**
   * How many jobs the queue has. Asked by `otel()` alone, each time the metrics are collected, for
   * the queues that the app consumes. It must be cheap, whatever the number of jobs. It may fail or
   * take long: the gauge is then out of date. Without it there is no gauge for the queue.
   */
  counts?(queue: string): Promise<QueueCounts>
  /**
   * For a service that calls the app with its jobs, in an app with `serve: 'on-demand'`: gets what the
   * platform's event has. `consume` then opens nothing and only notes the handler. An adapter without it
   * cannot have consumers there. What it returns goes to the platform, such as the messages that failed.
   */
  receive?(batch: unknown): Promise<unknown>
  /** Releases connections. Called after every consumer has stopped, also when one failed to. */
  close?(): Promise<void>
  /**
   * Called once, before any consumer starts, with the app's logger: for what the adapter
   * cannot report through a job, such as a lost connection.
   */
  bind?(context: { logger: Logger }): void
}

interface Consumer {
  queue: QueueDefinition<any, any>
  options: ConsumeOptions
}

const CONSUMERS = createMetaKey<Consumer[]>('queue.consumers')

/** Makes the method the consumer of a queue. It receives the payload and a `JobContext`. */
export function Consume<In, Out>(queue: QueueDefinition<In, Out>, options: ConsumeOptions = {}) {
  const { concurrency = 1 } = options
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(
      `hino: @Consume(${queue.name}): \`concurrency\` is a whole number from 1, not ${concurrency}.`,
    )
  }
  return <This, V extends (this: This, payload: Out, job: JobContext) => unknown>(
    _value: V,
    context: ClassMethodDecoratorContext<This, V>,
  ): void =>
    updateMemberMeta(context as MemberContext, CONSUMERS, (current = []) => [{ queue, options }, ...current])
}

async function validate(queue: QueueDefinition<any, any>, payload: unknown): Promise<unknown> {
  if (!queue.schema) return payload
  const result = await queue.schema['~standard'].validate(payload)
  if (!result.issues) return result.value
  throw new QueuePayloadError(
    queue.name,
    result.issues.map((issue) => ({
      path: (issue.path ?? []).map((part) => String(typeof part === 'object' ? part.key : part)).join('.'),
      message: issue.message,
    })),
  )
}

/** What {@link JobFailed} carries. */
export interface FailedJobEvent {
  queue: string
  id: string
  payload: unknown
  /** The attempt that failed, which was the last. */
  attempt: number
  attempts: number
  error: unknown
}

/**
 * Emitted when a job has failed for the last time: its attempts are used up, its payload is
 * invalid, or the consumer threw an `UnrecoverableJobError`. Listen with
 * `@OnEvent(JobFailed)`. It is emitted only in an app that has the `events()` plugin.
 */
export const JobFailed = createEvent<FailedJobEvent>('queue.job.failed')

/** Adds jobs to queues. Inject it in the code that produces work. */
export class Queues {
  readonly #adapter: QueueAdapter
  readonly #handlers = new Map<string, { consumer: Consumer; run: (job: AdapterJob) => Promise<void> }>()
  #stops: Array<() => Promise<void>> = []
  #logger: Logger | undefined
  #bus: EventBus | undefined
  #around: AroundWork | undefined
  /** The app's, and those in it that are of this service. */
  #listed: Set<Backlog> | undefined
  readonly #backlogs: Backlog[] = []

  constructor(adapter: QueueAdapter) {
    this.#adapter = adapter
  }

  /** Validates the payload and stores a job. Resolves once the job is stored, not once it has run. */
  async add<In>(
    queue: QueueDefinition<In, any>,
    payload: In,
    options: AddOptions = {},
  ): Promise<{ id: string }> {
    this._check(queue.name, options.id)
    return this._produce(queue, payload, options, (job) => this._store(queue.name, payload, job))
  }

  /** @internal What `add` does around the storing: the check, the defaults and the trace. */
  async _produce<In>(
    queue: QueueDefinition<In, any>,
    payload: In,
    options: AddOptions,
    store: (job: StoreOptions) => Promise<{ id: string }>,
  ): Promise<{ id: string }> {
    checkNumbers(`add() to the queue ${queue.name}`, options)
    await validate(queue, payload)
    const job = {
      attempts: options.attempts ?? queue.defaults.attempts ?? 1,
      backoff: options.backoff ?? queue.defaults.backoff ?? 1000,
      delay: options.delay,
      id: options.id,
    }
    if (!this.#around) return store(job)
    const headers: Record<string, string> = {}
    return this.#around(
      { kind: 'queue.add', name: queue.name, detached: false, headers, details: { system: this.#system } },
      () => store(Object.keys(headers).length > 0 ? { ...job, headers } : job),
    )
  }

  /** @internal Throws for what the adapter would refuse. */
  _check(queue: string, id: string | undefined): void {
    this.#adapter.check?.(queue, id)
    // An adapter without a check may take an empty id for none, and then the job is added twice.
    if (queue === '' || id === '') {
      throw new Error(`hino: the ${queue === '' ? 'queue name' : `job id for queue ${queue}`} is empty.`)
    }
  }

  /** @internal Gives the adapter a job that `_produce` has made. */
  _store(queue: string, payload: unknown, job: StoreOptions): Promise<{ id: string }> {
    return this.#adapter.add(queue, payload, job)
  }

  get #system(): string {
    return this.#adapter.name ?? 'hino'
  }

  /** What runs a job, with what the plugins run around it. */
  #aroundJob(name: string, run: (job: AdapterJob) => Promise<void>): (job: AdapterJob) => Promise<void> {
    const around = this.#around
    if (!around) return run
    return (job) => {
      const details = { system: this.#system, id: job.id, attempt: job.attempt }
      return around({ kind: 'queue.job', name, detached: true, headers: job.headers, details }, () =>
        run(job),
      )
    }
  }

  /** @internal */
  _collect(app: App): void {
    this.#logger = app.logger
    this.#around = app._aroundWork
    this.#listed = app._backlogs
    this.#adapter.bind?.({ logger: app.logger })
    app.collects((cls) => (getMembersWith(cls, CONSUMERS).length > 0 ? 'consumers (@Consume)' : undefined))
    // Every plugin's providers are registered before any `setup` runs, so this finds the bus
    // whether `events()` is listed before `queues()` or after it.
    this.#bus = app.container.has(EventBus) ? app.get(EventBus) : undefined
    for (const instance of app.instances()) {
      if (typeof instance !== 'object' || instance === null) continue
      const cls = instance.constructor as Class
      for (const [member, consumers] of getMembersWith(cls, CONSUMERS)) {
        const method = (instance as Record<string | symbol, (payload: unknown, job: JobContext) => unknown>)[
          member
        ]!
        for (const consumer of consumers) {
          const { name } = consumer.queue
          if (this.#handlers.has(name)) {
            throw new Error(
              `hino: queue ${name} has two consumers. A queue has one consumer per app (${cls.name}.${String(member)} is the second).`,
            )
          }
          this.#handlers.set(name, {
            consumer,
            run: this.#aroundJob(name, async (job) => {
              const context: JobContext = {
                id: job.id,
                queue: name,
                attempt: job.attempt,
                attempts: job.attempts,
              }
              try {
                let payload: unknown
                try {
                  payload = await validate(consumer.queue, job.payload)
                } catch (error) {
                  // A payload that does not match will not match the next time either. A schema
                  // that failed for another reason, such as a check that asks a database, may pass then.
                  if (!(error instanceof QueuePayloadError)) throw error
                  throw new UnrecoverableJobError(error.message, { cause: error })
                }
                await method.call(instance, payload, context)
              } catch (error) {
                const last = error instanceof UnrecoverableJobError || job.attempt >= job.attempts
                const fields = {
                  queue: name,
                  job: job.id,
                  attempt: job.attempt,
                  attempts: job.attempts,
                  error: forLog(error),
                }
                if (last) {
                  this.#logger?.error('Queue job failed', fields)
                  // Listeners are told, and the job is over for the adapter once they have run.
                  await this.#bus?.emit(JobFailed, {
                    queue: name,
                    id: job.id,
                    payload: job.payload,
                    attempt: job.attempt,
                    attempts: job.attempts,
                    error,
                  })
                } else {
                  this.#logger?.warn('Queue job failed and will be retried', fields)
                }
                throw error
              }
            }),
          })
        }
      }
    }
  }

  /** @internal */
  async _start(): Promise<void> {
    for (const [name, { consumer, run }] of this.#handlers) {
      this.#stops.push(
        await this.#adapter.consume(
          name,
          { concurrency: consumer.options.concurrency ?? 1, defaults: consumer.queue.defaults },
          run,
        ),
      )
      if (!this.#adapter.counts) continue
      const read = async () => this.#adapter.counts!(name)
      const backlog: Backlog = { kind: 'queue', name, system: this.#system, read }
      this.#backlogs.push(backlog)
      this.#listed?.add(backlog)
    }
  }

  /** @internal In the place of `_start`, where nothing waits for a job. */
  async _startOnDemand(platform: Platform | undefined): Promise<void> {
    if (this.#adapter.receive && platform) {
      platform.queue = (batch) => this.#adapter.receive!(batch)
      await this._start()
      return
    }
    if (this.#handlers.size > 0) {
      throw needsProcess(
        `consumers (@Consume) of: ${[...this.#handlers.keys()].join(', ')}`,
        'Their jobs would wait for ever. Give queues() an adapter that the platform calls, such as ' +
          'cloudflareQueues() of hinojs/cloudflare, or consume them in a process that serves with listen().',
      )
    }
    if (this.#adapter instanceof MemoryQueueAdapter) {
      this.#logger?.warn(
        'Jobs that are added here are lost: the queue is in memory, and nothing in this app consumes it. Give ' +
          'queues() an adapter that the app with the consumers shares.',
      )
    }
  }

  /** @internal Stops consumers, waits for running jobs, then closes the adapter. */
  async _stop(lost?: Logger): Promise<void> {
    // First, for a question to a closed adapter could open its connection again.
    for (const backlog of this.#backlogs.splice(0)) this.#listed?.delete(backlog)
    // In a process that consumes nothing, jobs in memory end with it.
    const waiting = this.#adapter instanceof MemoryQueueAdapter ? this.#adapter._waiting() : 0
    if (lost && waiting > 0) {
      lost.warn(
        'Jobs were added to the queue in memory of a process that does not serve: they are lost. Give ' +
          'queues() an adapter that the serving app shares, such as bullmq().',
        { jobs: waiting },
      )
    }
    const stops = this.#stops
    this.#stops = []
    try {
      // Every consumer gets to stop, also when one of them fails to.
      const results = await Promise.allSettled(stops.map((stop) => stop()))
      const failed = results.find((result) => result.status === 'rejected')
      if (failed) throw failed.reason
    } finally {
      await this.#adapter.close?.()
    }
  }
}
providedBy(Queues, 'queues', 'hinojs/queue')

export interface FailedJob extends AdapterJob {
  queue: string
  error: unknown
}

interface MemoryJob extends AdapterJob {
  backoff: number
}

/** A job's id in the set of ids that are taken: no queue name has a colon in it. */
const keyOf = (queue: string, id: string) => `${queue}:${id}`

/** The longest time of a timer. Node runs a longer one after 1 ms. */
const LONGEST = 2_147_483_647

interface MemoryQueue {
  waiting: MemoryJob[]
  running: Set<Promise<void>>
  consumer:
    | { concurrency: number; handler: (job: AdapterJob) => Promise<void>; scope: AsyncResource }
    | undefined
}

/**
 * Keeps jobs in this process's memory: for development, tests and single-process apps that
 * can lose queued work on a restart.
 */
export class MemoryQueueAdapter implements QueueAdapter {
  readonly name = 'memory'
  /** Jobs that used up their attempts, newest last. At most 1000 are kept. */
  readonly failed: FailedJob[] = []
  readonly #queues = new Map<string, MemoryQueue>()
  /** The timers of delayed jobs, each with the key of its job's id. */
  readonly #timers = new Map<ReturnType<typeof setTimeout>, string>()
  readonly #ids = new Set<string>()
  readonly check = checkJobId
  #idle: Array<() => void> = []
  #next = 1

  async add(queue: string, payload: unknown, options: StoreOptions) {
    // First what may fail, so that it takes no id.
    const copy: unknown = structuredClone(payload)
    // An id belongs to its queue, as it does in BullMQ. A job with an id that is waiting or
    // running is not added again; a number given here never takes the id of another job.
    let id = options.id
    if (id === undefined) {
      do id = String(this.#next++)
      while (this.#ids.has(keyOf(queue, id)))
    } else if (this.#ids.has(keyOf(queue, id))) return { id }
    this.#ids.add(keyOf(queue, id))
    const job: MemoryJob = {
      id,
      payload: copy,
      attempt: 0,
      attempts: options.attempts,
      backoff: options.backoff,
      headers: options.headers,
    }
    this.#enqueue(queue, job, options.delay ?? 0)
    return { id }
  }

  async consume(
    queue: string,
    options: Required<ConsumeOptions>,
    handler: (job: AdapterJob) => Promise<void>,
  ) {
    const state = this.#queue(queue)
    // A job is not a part of the code that adds it, as with a queue in Redis: not of its transaction either.
    state.consumer = { concurrency: options.concurrency, handler, scope: new AsyncResource('hino.queue') }
    this.#pump(queue)
    return async () => {
      state.consumer = undefined
      await Promise.all([...state.running])
    }
  }

  async counts(queue: string): Promise<QueueCounts> {
    const state = this.#queues.get(queue)
    let delayed = 0
    for (const key of this.#timers.values()) if (key.startsWith(keyOf(queue, ''))) delayed++
    return {
      waiting: state?.waiting.length ?? 0,
      delayed,
      active: state?.running.size ?? 0,
      failed: this.failed.filter((job) => job.queue === queue).length,
    }
  }

  async close(): Promise<void> {
    // The delayed jobs are gone with their timers: their ids are free, and nothing waits for them.
    for (const [timer, key] of this.#timers) {
      clearTimeout(timer)
      this.#ids.delete(key)
    }
    this.#timers.clear()
    if (this.#isIdle()) {
      for (const resolve of this.#idle.splice(0)) resolve()
    }
  }

  /** Resolves when nothing is waiting, delayed or running. For tests: `await adapter.idle()`. */
  idle(): Promise<void> {
    if (this.#isIdle()) return Promise.resolve()
    return new Promise((resolve) => this.#idle.push(resolve))
  }

  /** @internal Every job that waits for a consumer or for its delay. */
  _waiting(): number {
    let jobs = this.#timers.size
    for (const state of this.#queues.values()) jobs += state.waiting.length
    return jobs
  }

  /** Jobs waiting for a consumer or a delay, per queue. */
  size(queue: string): number {
    return this.#queues.get(queue)?.waiting.length ?? 0
  }

  #queue(name: string): MemoryQueue {
    let state = this.#queues.get(name)
    if (!state) {
      state = { waiting: [], running: new Set(), consumer: undefined }
      this.#queues.set(name, state)
    }
    return state
  }

  #enqueue(queue: string, job: MemoryJob, delay: number): void {
    if (delay <= 0) {
      this.#queue(queue).waiting.push(job)
      this.#pump(queue)
      return
    }
    const wait = Math.min(delay, LONGEST)
    const timer = setTimeout(() => {
      this.#timers.delete(timer)
      this.#enqueue(queue, job, delay - wait)
    }, wait)
    this.#timers.set(timer, keyOf(queue, job.id))
  }

  #pump(queue: string): void {
    const state = this.#queue(queue)
    while (state.consumer && state.running.size < state.consumer.concurrency && state.waiting.length > 0) {
      const job = state.waiting.shift()!
      const { handler, scope } = state.consumer
      job.attempt++
      const { id, payload, attempt, attempts, headers } = job
      const run = scope
        .runInAsyncScope(() => handler({ id, payload, attempt, attempts, ...(headers ? { headers } : {}) }))
        .then(
          () => void this.#ids.delete(keyOf(queue, job.id)),
          (error: unknown) => {
            if (!(error instanceof UnrecoverableJobError) && job.attempt < job.attempts) {
              this.#enqueue(queue, job, doubled(job.backoff, job.attempt))
              return
            }
            this.#ids.delete(keyOf(queue, job.id))
            this.failed.push({
              queue,
              id: job.id,
              payload: job.payload,
              attempt: job.attempt,
              attempts: job.attempts,
              error,
            })
            if (this.failed.length > 1000) this.failed.shift()
          },
        )
        .finally(() => {
          state.running.delete(run)
          this.#pump(queue)
          if (this.#isIdle()) {
            for (const resolve of this.#idle.splice(0)) resolve()
          }
        })
      state.running.add(run)
    }
  }

  #isIdle(): boolean {
    if (this.#timers.size > 0) return false
    for (const state of this.#queues.values()) {
      if (state.running.size > 0 || (state.consumer && state.waiting.length > 0)) return false
    }
    return true
  }
}

export function memoryQueue(): MemoryQueueAdapter {
  return new MemoryQueueAdapter()
}

export interface QueuesOptions {
  /** Default: `memoryQueue()`. Use `bullmq()` from `hinojs/queue/bullmq` for Redis. */
  adapter?: QueueAdapter
}

/**
 * Enables `Queues` and `@Consume`: `createApp({ plugins: [queues({ adapter })] })`.
 * Consumers start after bootstrap hooks. On close they stop taking jobs and running jobs are awaited.
 */
export function queues(options: QueuesOptions = {}): Plugin {
  // One `Queues` for each app that gets this plugin. An adapter that was passed in is the
  // caller's, and is the same for all of them; the default one is made for each.
  const services = new WeakMap<App, Queues>()
  return {
    name: 'queues',
    providers: [{ provide: Queues, useFactory: () => new Queues(options.adapter ?? memoryQueue()) }],
    setup(app) {
      const service = app.get(Queues)
      services.set(app, service)
      service._collect(app)
    },
    start: (app) => services.get(app)?._start(),
    startOnDemand: (app) => services.get(app)?._startOnDemand(app._platform),
    stop: (app) => services.get(app)?._stop(app.serving ? undefined : app.logger),
  }
}
