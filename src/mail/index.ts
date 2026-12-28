// Mail that is sent through a queue. The transport is an interface: `smtp()` of
// `hinojs/mail/smtp`, and `memoryMail()` for tests.
import { domainToASCII } from 'node:url'
import type { Plugin } from '../app.js'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import { Logger } from '../logger.js'
import { needsNoClosing } from '../on-demand.js'
import type { Outbox } from '../outbox/index.js'
import { Consume, createQueue, type JobContext, Queues, UnrecoverableJobError } from '../queue/index.js'
import { Storage } from '../storage/storage.js'
import {
  type MailAddress,
  type MailAttachment,
  type MailMessage,
  type OutgoingMail,
  prepare,
} from './message.js'

export type { MailAddress, MailAttachment, Mailbox, MailMessage, OutgoingMail } from './message.js'

/**
 * Why a mail was not sent, with nothing of the mail in it: what a mail server answers often
 * repeats addresses, so its text is not kept.
 */
export class MailError extends Error {
  override name = 'MailError'

  constructor(
    readonly code: string,
    /** The server's answer as a number, such as 550, when it gave one. */
    readonly responseCode?: number,
    /** Trying again cannot help. */
    readonly permanent = false,
    /** What is known beyond the code and names nothing of the mail: `ECONNREFUSED`. */
    readonly reason?: string,
  ) {
    const smtp = responseCode === undefined ? '' : `, SMTP ${responseCode}`
    super(`hino: the mail could not be sent (${code}${smtp}${reason ? `, ${reason}` : ''}).`)
  }
}

export interface Refused {
  address: string
  /** 4xx is refused for now and tried again; 5xx is final. */
  responseCode?: number
}

/** A mail as a transport gets it: every attachment has its content. */
export interface TransportMail extends Omit<OutgoingMail, 'attachments'> {
  attachments?: Array<{ filename: string; contentType?: string; content: string | Uint8Array }>
}

export interface MailTransport {
  /**
   * Delivers to `envelope`, or to `to` when there is none. Throws a {@link MailError}.
   * `rejected` are the recipients refused while others were taken.
   */
  send(mail: TransportMail): Promise<{ rejected?: Refused[] } | undefined>
  /** Releases connections. A later `send` opens them again. */
  close?(): void | Promise<void>
}

/** Keeps the mails instead of sending them, for tests: `transport.sent`. */
export function memoryMail(): MailTransport & { readonly sent: TransportMail[] } {
  const sent: TransportMail[] = []
  return {
    sent,
    async send(mail) {
      sent.push(structuredClone(mail))
      return undefined
    },
  }
}

export interface MailOptions {
  transport: MailTransport
  /** The sender of a mail that names none. */
  from: MailAddress
}

// Eight tries over about an hour, so that a short outage of the mail server loses nothing.
const TRIES = 8
// The waits between the attempts to queue again those who were refused for now.
const WAITS = [250, 1000, 4000]
const Mails = createQueue<OutgoingMail>('hinojs.mail', undefined, { attempts: TRIES, backoff: 30_000 })

// An attachment from storage is held in memory while it is sent.
const MOST_ATTACHED = 25 * 1024 * 1024

// What a job may hold. A newer instance may add a field, and an older one must not send the
// mail without it: the job fails and is tried again.
const JOB_FIELDS = new Set('messageId from to subject text html replyTo attachments envelope'.split(' '))
const FILE_FIELDS = new Set(['filename', 'contentType', 'key'])

function unknownField(job: OutgoingMail): boolean {
  const unknown = (value: object, known: Set<string>) => Object.keys(value).some((key) => !known.has(key))
  if (unknown(job, JOB_FIELDS)) return true
  return Array.isArray(job.attachments) && job.attachments.some((file) => unknown(Object(file), FILE_FIELDS))
}

// A server names a domain as it was sent to it, which for letters beyond ASCII is its punycode.
function addressKey(address: string): string {
  const at = address.lastIndexOf('@')
  const domain = address.slice(at + 1)
  return `${address.slice(0, at)}@${domainToASCII(domain) || domain}`.toLowerCase()
}

/**
 * The type of a stored file for a mail. Often whoever uploaded the file has named it, and in a mail
 * it is more than a name: a parameter can give the file another name, and a `multipart` or a
 * `message` is taken apart by the mail program. Of the parameters only the charset stays.
 */
function attachedType(stored: string): string {
  const [, type, charset] =
    /^([\w.+-]+\/[\w.+-]+)\s*(?:;\s*charset="?([\w-]+)"?\s*)?(?:;|$)/i.exec(stored) ?? []
  if (!type || /^(?:multipart|message)\//i.test(type)) return 'application/octet-stream'
  return charset ? `${type}; charset=${charset}` : type
}

const tooLarge = () =>
  new MailError('EATTACHMENT', undefined, true, 'the files from storage are more than 25 MB together')

/** A transport's own bug: its class and where it was thrown, without what it says. */
function fromBug(error: unknown): MailError {
  const thrown = error instanceof Error ? error : undefined
  const safe = new MailError(thrown?.constructor.name ?? 'UNKNOWN')
  const stack = thrown?.stack
  if (stack) {
    const start = stack.indexOf(thrown.message)
    const frames = (start < 0 ? '' : stack.slice(start + thrown.message.length))
      .split('\n')
      .filter((line) => /^\s+at /.test(line))
    safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n')
  }
  return safe
}

function queuesOfApp(): Queues {
  const found = inject(Queues, { optional: true })
  if (found) return found
  throw new Error(
    'hino: Mailer sends through a queue, and the app has no queues() plugin. Add `queues()` of hinojs/queue to `plugins`, beside `mail()`.',
  )
}

@Injectable()
export class Mailer {
  private readonly queues = queuesOfApp()
  private readonly logger = inject(Logger)
  /** @internal */ _options!: MailOptions
  /** @internal */ _storage: Storage | undefined

  /**
   * Checks the message and stores a job that sends it. With `outbox`, the job is written in the
   * current transaction and nothing leaves when that is rolled back.
   */
  async send(
    message: MailMessage,
    via: { outbox?: Pick<Outbox, 'add'> } = {},
  ): Promise<{ messageId: string }> {
    const mail = prepare(message, this._options.from)
    for (const file of mail.attachments ?? []) {
      if (file.key === undefined) {
        throw new TypeError(
          'hino: mail: a queued mail takes an attachment by its storage key. Put the file in Storage, or use sendNow().',
        )
      }
      this.#storage()
    }
    await (via.outbox ?? this.queues).add(Mails, mail)
    return { messageId: mail.messageId }
  }

  /**
   * Sends now and waits for the mail server. Nothing tries again: `rejected` are the addresses
   * the server refused while it took the others. When it took none, this throws.
   */
  async sendNow(message: MailMessage): Promise<{ messageId: string; rejected: string[] }> {
    const mail = prepare(message, this._options.from)
    const refused = await this.#deliver(mail)
    return { messageId: mail.messageId, rejected: refused.map(({ address }) => address) }
  }

  /** @internal */
  @Consume(Mails, { concurrency: 5 })
  async _consume(job: OutgoingMail, context: JobContext): Promise<void> {
    // What is no object cannot become one by trying again.
    if (typeof job !== 'object' || job === null) {
      throw new UnrecoverableJobError('hino: mail: the job is no object.')
    }
    if (unknownField(job)) {
      throw new MailError('EJOB', undefined, false, 'a field that this version does not know')
    }
    let mail: OutgoingMail
    try {
      // Checked again: what comes from Redis or the outbox table is not taken on trust.
      mail = prepare(job, this._options.from, job.messageId)
      if (job.envelope !== undefined) {
        const to = new Set(mail.to.map(({ address }) => address))
        const { envelope } = job
        if (!Array.isArray(envelope) || envelope.length === 0 || !envelope.every((one) => to.has(one))) {
          throw new TypeError('hino: mail: envelope is not a part of to.')
        }
        mail.envelope = envelope
      }
    } catch (error) {
      throw new UnrecoverableJobError((error as Error).message)
    }
    let refused: Refused[]
    try {
      refused = await this.#deliver(mail)
    } catch (error) {
      if (error instanceof MailError && error.permanent) {
        throw new UnrecoverableJobError(error.message, { cause: error })
      }
      throw error
    }
    const later = refused.filter(({ responseCode }) => !responseCode || responseCode < 500)
    if (refused.length > later.length) this.#warn(mail, refused.length - later.length)
    if (later.length > 0) await this.#again(mail, later, context)
  }

  /**
   * A job of its own for those refused for now, with what is left of the tries: the others have
   * the mail, so the job they were in is done.
   */
  async #again(mail: OutgoingMail, later: Refused[], { attempt, attempts }: JobContext): Promise<void> {
    if (attempt >= attempts) {
      const error = new MailError('EENVELOPE', later[0]!.responseCode, true)
      throw new UnrecoverableJobError(error.message, { cause: error })
    }
    // Counted over all the jobs of the mail: this one may be such a job itself.
    const left = attempts - attempt
    const wait = 30_000 * 2 ** (TRIES - left - 1)
    const job = { ...mail, envelope: later.map(({ address }) => address) }
    const options = {
      attempts: left,
      delay: wait,
      backoff: wait * 2,
      // The same job run twice asks once. Never the id of this job, which a queue would skip.
      id: `${mail.messageId.slice(1, 37)}-${left}`,
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await this.queues.add(Mails, job, options)
        return
      } catch (cause) {
        // Final, and not tried again as a whole: the others have the mail, and would get it twice.
        // They do when the queue cannot record this failure either, and runs the job once more.
        if (attempt === WAITS.length) {
          this.logger.error('A mail was not queued again for the recipients refused for now', {
            messageId: mail.messageId,
            rejected: later.length,
          })
          const why = 'the recipients refused for now could not be queued again'
          const error = new MailError('EQUEUE', later[0]!.responseCode, true, why)
          error.cause = fromBug(cause)
          throw new UnrecoverableJobError(error.message, { cause: error })
        }
        await new Promise((done) => setTimeout(done, WAITS[attempt]))
      }
    }
  }

  #warn(mail: OutgoingMail, rejected: number): void {
    this.logger.warn('The mail server refused some recipients', { messageId: mail.messageId, rejected })
  }

  #storage(): Storage {
    if (!this._storage) throw new Error('hino: mail: an attachment by key needs the storage() plugin.')
    return this._storage
  }

  /** The recipients that were refused, by their addresses in `to`. */
  async #deliver(mail: OutgoingMail): Promise<Refused[]> {
    // Outside the `try`: what Hino says about its own setup goes through as it is.
    const storage = mail.attachments?.some((file) => file.key !== undefined) ? this.#storage() : undefined
    let result: { rejected?: Refused[] } | undefined
    try {
      const attachments = mail.attachments && (await this.#load(mail.attachments, storage))
      result = await this._options.transport.send({ ...mail, attachments })
    } catch (error) {
      // Whatever else was thrown may carry the mail.
      throw error instanceof MailError ? error : fromBug(error)
    }
    const envelope = mail.envelope ?? mail.to.map(({ address }) => address)
    const sent = new Map(envelope.map((address) => [addressKey(address), address]))
    return (result?.rejected ?? []).map(({ address, responseCode }) => ({
      address: sent.get(addressKey(address)) ?? address,
      responseCode,
    }))
  }

  /** The sizes are added up before anything is read, and what comes is counted: a size may be wrong. */
  async #load(files: MailAttachment[], storage: Storage | undefined) {
    const asked = await Promise.allSettled(
      files.map(async (file) => ({
        file,
        stored: file.key === undefined ? null : await storage!.get(file.key),
      })),
    )
    const found = asked.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []))
    const drop = () => Promise.allSettled(found.map(({ stored }) => stored?.stream.cancel()))
    const failed = asked.find((one) => one.status === 'rejected')
    if (failed) {
      await drop()
      throw failed.reason
    }
    if (found.some(({ stored }) => stored === undefined)) {
      await drop()
      throw new MailError('EATTACHMENT', undefined, false, 'a key has no file')
    }
    if (found.reduce((sum, { stored }) => sum + (stored?.size ?? 0), 0) > MOST_ATTACHED) {
      await drop()
      throw tooLarge()
    }
    let read = 0
    const stop = new AbortController()
    const counted = (stream: ReadableStream<Uint8Array>) =>
      stream.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, out) {
            read += chunk.byteLength
            if (read > MOST_ATTACHED) throw tooLarge()
            out.enqueue(chunk)
          },
        }),
        { signal: stop.signal },
      )
    try {
      return await Promise.all(
        found.map(async ({ file: { key, content, ...file }, stored }) => {
          if (!stored) return { ...file, content: content! }
          const bytes = new Uint8Array(await new Response(counted(stored.stream)).arrayBuffer())
          return { contentType: attachedType(stored.contentType), ...file, content: bytes }
        }),
      )
    } catch (error) {
      // The others may hold a connection each.
      stop.abort()
      throw error
    }
  }

  /** @internal The consumers have stopped by now. */
  async onApplicationShutdown(): Promise<void> {
    await this._options.transport.close?.()
  }
}
needsNoClosing(Mailer)

/** Enables `Mailer`: `plugins: [queues(), mail({ transport, from })]`. */
export function mail(options: MailOptions): Plugin {
  // Throws here for a `from` that no mail could have.
  prepare({ to: 'a@example.com', subject: '', text: '' }, options.from)
  return {
    name: 'mail',
    providers: [Mailer],
    setup(app) {
      const mailer = app.get(Mailer)
      // A test may have put a fake in its place.
      if (!(mailer instanceof Mailer)) return
      mailer._options = options
      if (app.container.has(Storage)) mailer._storage = app.get(Storage)
    },
  }
}
