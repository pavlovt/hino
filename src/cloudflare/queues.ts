import { randomUUID } from 'node:crypto'
import { forLog } from '../error-for-log.js'
import type { LockStore } from '../lock/index.js'
import type { Logger } from '../logger.js'
import {
  type AdapterJob,
  type QueueAdapter,
  type StoreOptions,
  UnrecoverableJobError,
} from '../queue/index.js'

/** The part of a binding to a Cloudflare Queue that Hino uses. */
export interface QueueBinding {
  send(body: unknown, options?: { contentType?: 'json'; delaySeconds?: number }): Promise<unknown>
}

/** One message of a {@link QueueBatch}. */
export interface QueueMessage {
  readonly id: string
  readonly body: unknown
  readonly attempts: number
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

/** What Cloudflare gives to the `queue` handler of a Worker. */
export interface QueueBatch {
  readonly queue: string
  readonly messages: readonly QueueMessage[]
  retryAll(options?: { delaySeconds?: number }): void
}

export interface CloudflareQueuesOptions {
  /**
   * Cloudflare Queues have no job ids of their own: two jobs with one `id` are two jobs. Give a store for
   * locks that all isolates share, `durableStores(env.HINO).locks`, and an id is taken from `add` until its job is over. `false` says that a
   * job may run twice when it is added twice: an `id` is then a name and nothing else. The outbox and the
   * mailer add jobs with an id, and need one of the two as well.
   */
  ids: LockStore | false
  /**
   * How long an id stays taken when Hino is not told how its job ended, in milliseconds after its `delay`.
   * Default 4 days, for which Cloudflare keeps a message: give what `message-retention-period-secs` of the
   * queue is. Hino is not told when Cloudflare drops a message that waited too long, or whose last delivery
   * met a Worker that could not start or was ended. Until the time is over, `add` then returns the id and
   * adds nothing.
   */
  idTtl?: number
  /**
   * What `max_retries` of the consumer is in the Worker's configuration. Default 3, as there. A job may
   * have one attempt more than that. One with more is refused, for Cloudflare would drop it before its
   * last attempt and tell nobody.
   */
  maxRetries?: number
  /**
   * A queue for the jobs that failed for the last time, each as `{ job, error }`, without `error` when both
   * are too large. Without it they are in the log and in `JobFailed`, and gone. A job is also gone when it
   * cannot be put there, which is in the log.
   */
  failed?: QueueBinding
}

/** What travels. The name of Hino's queue is in it, so that several can share one of Cloudflare's. */
interface Envelope {
  hino: 1
  queue: string
  id: string
  payload: unknown
  attempts: number
  backoff: number
  headers?: Record<string, string>
  /** Whose the id is in the store. */
  token?: string
}

const DAY = 86_400
/** 128 KB of 1000 bytes, of which about 100 bytes are Cloudflare's own. */
const LARGEST = 127_900
/** What a batch gets: Cloudflare ends it after 15 minutes, and then all of its messages come again. */
const MOST_TIME = 14 * 60_000

/** Not of the job: it was ended because the batch had no more time. */
class CutOffError extends Error {
  override name = 'CutOffError'
}

/** A delay of Cloudflare is in whole seconds: never shorter than what was asked for. */
const seconds = (ms: number): number => Math.max(0, Math.ceil(ms / 1_000))
const backoffOf = (backoff: number, attempt: number): number => seconds(backoff * 2 ** (attempt - 1))

const sizeOf = (body: unknown): number => new TextEncoder().encode(JSON.stringify(body)).byteLength

function isEnvelope(body: unknown): body is Envelope {
  const envelope = body as Partial<Envelope> | null | undefined
  return envelope?.hino === 1 && typeof envelope.queue === 'string' && typeof envelope.id === 'string'
}

class CloudflareQueues implements QueueAdapter {
  readonly name = 'cloudflare'
  readonly #bindings: Record<string, QueueBinding>
  readonly #options: CloudflareQueuesOptions
  readonly #most: number
  readonly #idTtl: number
  readonly #consumers = new Map<
    string,
    { concurrency: number; handler: (job: AdapterJob) => Promise<void> }
  >()
  #logger: Logger | undefined

  constructor(bindings: Record<string, QueueBinding>, options: CloudflareQueuesOptions) {
    const { ids, maxRetries = 3, idTtl = 4 * DAY * 1_000 } = options
    if (ids === undefined) {
      throw new Error(
        'hino: cloudflareQueues({ ids }) is missing. Give durableStores(env.HINO).locks, or ' +
          '`false` when a job that is added twice may run twice.',
      )
    }
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 100) {
      throw new Error('hino: cloudflareQueues({ maxRetries }) is a whole number from 0 to 100.')
    }
    if (!(idTtl > 0 && Number.isFinite(idTtl))) {
      throw new Error('hino: cloudflareQueues({ idTtl }) is a number of milliseconds above 0.')
    }
    this.#bindings = bindings
    this.#options = options
    this.#most = maxRetries + 1
    this.#idTtl = idTtl
  }

  bind({ logger }: { logger: Logger }): void {
    this.#logger = logger
  }

  check(queue: string): void {
    if (Object.hasOwn(this.#bindings, queue) && this.#bindings[queue]) return
    throw new Error(
      `hino: queue ${queue} has no binding. Add it to cloudflareQueues({ '${queue}': env.… }), and the ` +
        "producer to `queues` in the Worker's configuration.",
    )
  }

  #checkAttempts(queue: string, { attempts = 1, backoff = 1_000 }: Partial<StoreOptions>): void {
    if (attempts > this.#most) {
      throw new Error(
        `hino: a job of queue ${queue} has ${attempts} attempts, and Cloudflare gives it ${this.#most}. Set ` +
          `\`max_retries\` of the consumer to ${attempts - 1}, and cloudflareQueues({ maxRetries }) too.`,
      )
    }
    if (attempts > 1 && backoffOf(backoff, attempts - 1) > DAY) {
      throw new Error(
        `hino: a job of queue ${queue} would wait more than 24 hours for its last attempt, which Cloudflare ` +
          'does not do. Give it fewer `attempts` or a shorter `backoff`.',
      )
    }
  }

  async add(queue: string, payload: unknown, options: StoreOptions): Promise<{ id: string }> {
    this.check(queue)
    this.#checkAttempts(queue, options)
    const delaySeconds = seconds(options.delay ?? 0)
    if (delaySeconds > DAY) {
      throw new Error(
        `hino: a job of queue ${queue} has a delay of ${delaySeconds} seconds, and Cloudflare waits for 24 ` +
          'hours at most. Keep the time in a table, and look for what is due in a @Cron() job.',
      )
    }
    const { ids } = this.#options
    const id = options.id ?? randomUUID()
    const envelope: Envelope = {
      hino: 1,
      queue,
      id,
      payload,
      attempts: options.attempts,
      backoff: options.backoff,
      ...(options.headers && { headers: options.headers }),
      ...(ids && options.id !== undefined && { token: randomUUID() }),
    }
    const size = sizeOf(envelope)
    if (size > LARGEST) {
      throw new Error(
        `hino: a job of queue ${queue} has ${size} bytes, and Cloudflare takes 128000. Store what is large ` +
          'and put its key into the payload.',
      )
    }
    if (envelope.token !== undefined) {
      const fence = await (ids as LockStore).acquire(
        this.#key(envelope),
        envelope.token,
        this.#idTtl + delaySeconds * 1_000,
      )
      if (fence === undefined) return { id }
    }
    try {
      // Said also when it is 0: the queue may have a delay of its own.
      await this.#bindings[queue]!.send(envelope, { contentType: 'json', delaySeconds })
    } catch (error) {
      await this.#free(envelope)
      throw error
    }
    return { id }
  }

  #key({ queue, id }: Envelope): string {
    return `job:${queue}:${id}`
  }

  /** The id may be used again. */
  async #free(envelope: Envelope): Promise<void> {
    if (envelope.token === undefined || !this.#options.ids) return
    try {
      await this.#options.ids.release(this.#key(envelope), envelope.token)
    } catch (error) {
      this.#logger?.warn('The id of a job could not be given back, and stays taken until `idTtl` is over', {
        queue: envelope.queue,
        job: envelope.id,
        error: forLog(error),
      })
    }
  }

  async consume(
    queue: string,
    { concurrency, defaults }: Parameters<QueueAdapter['consume']>[1],
    handler: (job: AdapterJob) => Promise<void>,
  ): Promise<() => Promise<void>> {
    this.#checkAttempts(queue, defaults ?? {})
    this.#consumers.set(queue, { concurrency, handler })
    return async () => void this.#consumers.delete(queue)
  }

  async receive(batch: unknown): Promise<void> {
    const { messages, queue: from } = batch as QueueBatch
    const lanes = new Map<string, Array<{ message: QueueMessage; envelope: Envelope }>>()
    const left: QueueMessage[] = []
    for (const message of messages) {
      const { body } = message
      if (isEnvelope(body) && this.#consumers.has(body.queue)) {
        const lane = lanes.get(body.queue) ?? []
        lanes.set(body.queue, lane)
        lane.push({ message, envelope: body })
        continue
      }
      this.#logger?.error(
        isEnvelope(body)
          ? 'A job came for a queue that nothing consumes here'
          : 'A message came that no queue of Hino has sent',
        { cloudflareQueue: from, message: message.id, ...(isEnvelope(body) && { queue: body.queue }) },
      )
      left.push(message)
    }

    let late = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const cut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        late = true
        reject(new CutOffError('The job still ran after 14 minutes, when Cloudflare ends a batch'))
      }, MOST_TIME)
    })
    // It is only heard while a job runs.
    cut.catch(() => {})

    const notBegun: QueueMessage[] = []
    await Promise.all(
      [...lanes].flatMap(([queue, lane]) => {
        const { concurrency, handler } = this.#consumers.get(queue)!
        return Array.from({ length: concurrency }, async () => {
          for (let next = lane.shift(); next; next = lane.shift()) {
            if (late) notBegun.push(next.message)
            else await this.#run(next.message, next.envelope, handler, cut)
          }
        })
      }),
    ).finally(() => clearTimeout(timer))
    if (notBegun.length > 0) {
      this.#logger?.error(
        'Jobs had no time to begin, because others of their batch took it, and come again',
        {
          cloudflareQueue: from,
          jobs: notBegun.length,
        },
      )
    }
    for (const message of [...left, ...notBegun]) await this.#again(message)
  }

  /** Asks for the message again. After its last delivery it does not come, so that is the end of the job. */
  async #again(message: QueueMessage, delaySeconds?: number): Promise<void> {
    const { body, attempts } = message
    message.retry(delaySeconds === undefined ? undefined : { delaySeconds })
    if (attempts < this.#most) return
    this.#logger?.error(
      'A message had its last delivery, and Cloudflare drops it or has a dead letter queue',
      {
        message: message.id,
        ...(isEnvelope(body) && { queue: body.queue, job: body.id }),
      },
    )
    if (isEnvelope(body)) await this.#free(body)
  }

  /** Never rejects: that would try the whole batch again. */
  async #run(
    message: QueueMessage,
    envelope: Envelope,
    handler: (job: AdapterJob) => Promise<void>,
    cut: Promise<never>,
  ): Promise<void> {
    const { queue, id, payload, attempts, headers } = envelope
    const attempt = message.attempts
    try {
      await Promise.race([handler({ id, payload, attempt, attempts, ...(headers && { headers }) }), cut])
    } catch (error) {
      const wait = Math.min(DAY, backoffOf(envelope.backoff, attempt))
      if (error instanceof CutOffError) {
        this.#logger?.error(error.message, { queue, job: id, attempt })
        // It did not fail, and may have begun a moment ago. Later than those that it kept waiting.
        if (attempt < this.#most) return this.#again(message, Math.max(60, wait))
      } else if (!(error instanceof UnrecoverableJobError) && attempt < attempts) {
        return this.#again(message, wait)
      }
      await this.#keep(envelope, attempt, error)
    }
    // Over, whatever became of the copy: the handler must not run again for a job that failed for good.
    await this.#free(envelope)
    message.ack()
  }

  /** Puts a job that failed for good into the queue for those. */
  async #keep(envelope: Envelope, attempt: number, error: unknown): Promise<void> {
    const { failed } = this.#options
    if (!failed) return
    const { queue, id, payload, attempts } = envelope
    const job = { queue, id, payload, attempt, attempts }
    let text = (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 200)
    // The job fitted, and with the text it may not.
    while (text && sizeOf({ job, error: text }) > LARGEST) text = text.slice(0, text.length >> 1)
    try {
      await failed.send(text ? { job, error: text } : { job }, { contentType: 'json' })
    } catch (cause) {
      this.#logger?.error('A failed job could not be put into the queue for failed jobs, and is lost', {
        queue,
        job: id,
        error: forLog(cause),
      })
    }
  }
}

/**
 * Keeps jobs in Cloudflare Queues, for an app of `createWorker()`:
 *
 * ```ts
 * createWorker((env) => ({
 *   plugins: [queues({ adapter: cloudflareQueues({ emails: env.EMAILS }, { ids: false }) })],
 * }))
 * ```
 *
 * The keys are the names of `createQueue()`, and several may have the same binding. The Worker's
 * configuration names each queue twice, as a producer and as a consumer; `hinojs.mail` is the mailer's.
 *
 * Times are whole seconds, rounded up, and 24 hours at most. A job has at most 128 KB. `concurrency` of
 * `@Consume()` counts within a batch, and Cloudflare may run several batches at once: `max_concurrency`
 * limits those. A job may be delivered twice, as with every queue.
 *
 * A batch has 14 minutes. A job that still runs then is cut off and comes again, also when it has one
 * attempt, and those that had no time to begin come again too. Each of these uses one of the `max_retries`.
 * Cloudflare drops a message after the last, and so it does while the Worker cannot start: a dead letter
 * queue is the only trace of such a job, so give one to each queue.
 */
export function cloudflareQueues(
  bindings: Record<string, QueueBinding>,
  options: CloudflareQueuesOptions,
): QueueAdapter {
  return new CloudflareQueues(bindings, options)
}
