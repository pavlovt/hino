import {
  type ConnectionOptions,
  type JobType,
  Queue,
  type QueueOptions,
  UnrecoverableError,
  Worker,
  type WorkerOptions,
} from 'bullmq'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import { mustPlaceKeys } from '../redis-cluster.js'
import { answerOf, LateError } from '../store-call.js'
import { checkJobId } from './ids.js'
import { type QueueAdapter, UnrecoverableJobError } from './index.js'

/** `paused` is a list of its own up to BullMQ 5, and no longer in the types of 6. */
const COUNTED = ['wait', 'paused', 'prioritized', 'delayed', 'active', 'failed'] as JobType[]

export interface BullmqOptions {
  /**
   * Redis connection: `{ host, port }`, or an ioredis instance created with `maxRetriesPerRequest: null`.
   * On a Redis Cluster an ioredis `Cluster`, with that in its `redisOptions`.
   */
  connection: ConnectionOptions
  /**
   * Key prefix in Redis. Default: BullMQ's (`bull`). With an ioredis `Cluster` and no hash tag in it,
   * the queue `mail` has the prefix `{bull:mail}`: BullMQ wants all keys of a queue on one node.
   */
  prefix?: string
  /** How many failed jobs to keep in Redis for inspection. Default 1000. */
  keepFailed?: number
  /**
   * Milliseconds a consumer may take to reach Redis when the app boots. After them the boot
   * fails with the reason, where it would otherwise wait for ever. Adding a job waits as long, and
   * then rejects. Default 10000.
   */
  readyTimeout?: number
  /** Extra BullMQ options. */
  queue?: Partial<QueueOptions>
  worker?: Partial<WorkerOptions>
}

/** What `add` wrote. A job of an older version has none, and one that is not Hino's may have any text. */
function headersOf(metadata: string | undefined): Record<string, string> | undefined {
  if (!metadata) return undefined
  try {
    const headers: unknown = JSON.parse(metadata)
    return typeof headers === 'object' && headers !== null ? (headers as Record<string, string>) : undefined
  } catch {
    return undefined
  }
}

/**
 * Stores jobs in Redis with BullMQ, so they survive restarts and can be consumed by other
 * processes: `queues({ adapter: bullmq({ connection: { host: 'localhost', port: 6379 } }) })`.
 */
export function bullmq(options: BullmqOptions): QueueAdapter {
  const queues = new Map<string, Queue>()
  /** Only to count, for the queues that this process adds nothing to. */
  const counted = new Map<string, Queue>()
  const readyTimeout = options.readyTimeout ?? 10_000
  let logger: Logger | undefined
  const shared = (queue: string, own: string | undefined) => {
    const prefix = options.prefix || own
    // What BullMQ puts before each key. A queue whose name is a hash tag has its keys on one node.
    const placed = mustPlaceKeys(options.connection, `${prefix || 'bull'}:${queue}:`)
    return {
      connection: options.connection,
      ...(placed ? { prefix: `{${prefix || 'bull'}:${queue}}` } : prefix ? { prefix } : {}),
    }
  }
  const queueFor = (name: string) => {
    let queue = queues.get(name)
    if (!queue) {
      queue = new Queue(name, { ...options.queue, ...shared(name, options.queue?.prefix) })
      queue.on('error', (error) => logger?.warn('Queue error', { queue: name, error: forLog(error) }))
      queues.set(name, queue)
    }
    return queue
  }
  return {
    name: 'bullmq',
    bind(context) {
      logger = context.logger
    },
    check: checkJobId,
    async add(queue, payload, job) {
      const adding = queueFor(queue).add(queue, payload, {
        attempts: job.attempts,
        backoff: { type: 'exponential', delay: job.backoff },
        ...(job.delay ? { delay: job.delay } : {}),
        ...(job.id ? { jobId: job.id } : {}),
        // BullMQ's own place for what a trace needs, beside the payload.
        ...(job.headers ? { telemetry: { metadata: JSON.stringify(job.headers) } } : {}),
        removeOnComplete: true,
        removeOnFail: options.keepFailed ?? 1000,
      })
      // BullMQ keeps the job until Redis is back, and a request must not wait for that.
      const added = await answerOf(adding, readyTimeout).catch((error: unknown) => {
        if (!(error instanceof LateError)) throw error
        throw new Error(
          `hino: Redis did not take the job for queue ${queue} in ${readyTimeout} ms. It may still be ` +
            'added, once Redis is back.',
        )
      })
      return { id: String(added.id) }
    },
    async consume(queue, { concurrency }, handler) {
      const worker = new Worker(
        queue,
        async (job) => {
          try {
            await handler({
              id: String(job.id),
              payload: job.data,
              attempt: job.attemptsMade + 1,
              attempts: job.opts.attempts ?? 1,
              headers: headersOf(job.opts.telemetry?.metadata),
            })
          } catch (error) {
            if (error instanceof UnrecoverableJobError) throw new UnrecoverableError(error.message)
            throw error
          }
        },
        { ...options.worker, ...shared(queue, options.worker?.prefix), concurrency },
      )
      // A job that fails is logged by Hino. This event is for the rest: a lost connection, a lock
      // that could not be renewed. Without a listener it would stop the worker, and unlogged it
      // would leave no trace of why no job runs.
      let last: unknown
      worker.on('error', (error) => {
        last = error
        logger?.warn('Queue worker error', { queue, error: forLog(error) })
      })
      // The connection is retried for ever, so a Redis that is not there would keep the boot waiting.
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          worker.waitUntilReady(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    `hino: the consumer of queue ${queue} did not reach Redis in ${readyTimeout} ms` +
                      (last instanceof Error ? `: ${last.message}` : ''),
                    { cause: last },
                  ),
                ),
              readyTimeout,
            )
          }),
        ])
      } catch (error) {
        // Nothing would close it: the app has no stop function for it yet.
        void worker.close(true).catch(() => {})
        throw error
      } finally {
        clearTimeout(timer)
      }
      return () => worker.close()
    },
    async counts(name) {
      let queue = queues.get(name) ?? counted.get(name)
      if (!queue) {
        // It only reads: the settings that the queue keeps in Redis are those of whoever adds to it.
        // BullMQ before 5.21 has no such option, and writes `streams.events.maxLen` there.
        queue = new Queue(name, {
          ...options.queue,
          ...shared(name, options.worker?.prefix ?? options.queue?.prefix),
          skipMetasUpdate: true,
        })
        // The queue is consumed here too, and its worker logs that Redis is gone. Not twice.
        queue.on('error', () => {})
        counted.set(name, queue)
      }
      const counts = await queue.getJobCounts(...COUNTED)
      const { wait = 0, paused = 0, prioritized = 0, delayed = 0, active = 0, failed = 0 } = counts
      // Hino adds no job with a priority and pauses no queue, but another program may.
      return { waiting: wait + paused + prioritized, delayed, active, failed }
    },
    async close() {
      await Promise.all([...queues.values(), ...counted.values()].map((queue) => queue.close()))
      queues.clear()
      counted.clear()
    },
  }
}
