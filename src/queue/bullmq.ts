import {
  type ConnectionOptions,
  Queue,
  type QueueOptions,
  UnrecoverableError,
  Worker,
  type WorkerOptions,
} from 'bullmq'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import { checkJobId } from './ids.js'
import { type QueueAdapter, UnrecoverableJobError } from './index.js'

export interface BullmqOptions {
  /** Redis connection: `{ host, port }`, or an ioredis instance created with `maxRetriesPerRequest: null`. */
  connection: ConnectionOptions
  /** Key prefix in Redis. Default: BullMQ's (`bull`). */
  prefix?: string
  /** How many failed jobs to keep in Redis for inspection. Default 1000. */
  keepFailed?: number
  /**
   * Milliseconds a consumer may take to reach Redis when the app boots. After them the boot
   * fails with the reason, where it would otherwise wait for ever. Default 10000.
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
  const readyTimeout = options.readyTimeout ?? 10_000
  let logger: Logger | undefined
  const shared = { connection: options.connection, ...(options.prefix ? { prefix: options.prefix } : {}) }
  const queueFor = (name: string) => {
    let queue = queues.get(name)
    if (!queue) {
      queue = new Queue(name, { ...options.queue, ...shared })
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
      const added = await queueFor(queue).add(queue, payload, {
        attempts: job.attempts,
        backoff: { type: 'exponential', delay: job.backoff },
        ...(job.delay ? { delay: job.delay } : {}),
        ...(job.id ? { jobId: job.id } : {}),
        // BullMQ's own place for what a trace needs, beside the payload.
        ...(job.headers ? { telemetry: { metadata: JSON.stringify(job.headers) } } : {}),
        removeOnComplete: true,
        removeOnFail: options.keepFailed ?? 1000,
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
        { ...options.worker, ...shared, concurrency },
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
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()))
      queues.clear()
    },
  }
}
