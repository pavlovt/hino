import {
  type ConnectionOptions,
  Queue,
  type QueueOptions,
  UnrecoverableError,
  Worker,
  type WorkerOptions,
} from 'bullmq'
import { type QueueAdapter, UnrecoverableJobError } from './index.js'

export interface BullmqOptions {
  /** Redis connection: `{ host, port }`, or an ioredis instance created with `maxRetriesPerRequest: null`. */
  connection: ConnectionOptions
  /** Key prefix in Redis. Default: BullMQ's (`bull`). */
  prefix?: string
  /** How many failed jobs to keep in Redis for inspection. Default 1000. */
  keepFailed?: number
  /** Extra BullMQ options. */
  queue?: Partial<QueueOptions>
  worker?: Partial<WorkerOptions>
}

/**
 * Stores jobs in Redis with BullMQ, so they survive restarts and can be consumed by other
 * processes: `queues({ adapter: bullmq({ connection: { host: 'localhost', port: 6379 } }) })`.
 */
export function bullmq(options: BullmqOptions): QueueAdapter {
  const queues = new Map<string, Queue>()
  const shared = { connection: options.connection, ...(options.prefix ? { prefix: options.prefix } : {}) }
  const queueFor = (name: string) => {
    let queue = queues.get(name)
    if (!queue) {
      queue = new Queue(name, { ...options.queue, ...shared })
      queues.set(name, queue)
    }
    return queue
  }
  return {
    async add(queue, payload, job) {
      const added = await queueFor(queue).add(queue, payload, {
        attempts: job.attempts,
        backoff: { type: 'exponential', delay: job.backoff },
        ...(job.delay ? { delay: job.delay } : {}),
        ...(job.id ? { jobId: job.id } : {}),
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
            })
          } catch (error) {
            if (error instanceof UnrecoverableJobError) throw new UnrecoverableError(error.message)
            throw error
          }
        },
        { ...options.worker, ...shared, concurrency },
      )
      // Failures are logged by Hino; without a listener an 'error' event would crash the process.
      worker.on('error', () => {})
      await worker.waitUntilReady()
      return () => worker.close()
    },
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()))
      queues.clear()
    },
  }
}
