import { Buffer } from 'node:buffer'
import type { Context } from 'hono'
import { forLog } from '../error-for-log.js'
import { putRequest } from '../http/body-limit.js'
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '../http/exceptions.js'
import { localizerFor } from '../http/localize.js'
import { alreadyLogged } from '../http/logged.js'
import { ownAnswer } from '../http/own-answer.js'
import { setRequestSignal } from '../http/request-scope.js'
import { handlerRan, type InnerSteps, type RouteInfo } from '../http/router.js'
import type { LogFields, Logger } from '../logger.js'
import { answerOf, StoreGate, StoreRestsError } from '../store-call.js'
import { type IdempotencyRecord, type IdempotencyStore, NoRoomError } from './store.js'

/** The requests whose handler said that a repeat may run. */
export const RELEASED = new WeakSet<Context>()

const HEADER = 'Idempotency-Key'
/** The largest response body that is kept, in bytes. */
const MOST_KEPT = 1024 * 1024
/**
 * The form of what is kept, the fingerprint included. Raise it when either changes: instances
 * with the old and the new code share a store during a deployment, and a record that is read
 * wrongly could be taken for another request, or give a wrong answer.
 */
const VERSION = 1
/** After this time without an answer it is more likely that the first request's process has ended. */
const OVERDUE = 60_000
/**
 * How long a closing app waits for requests that nobody waits for any more. It leaves the other
 * half of `closeTimeout`, by default, to the queue consumers and the shutdown hooks.
 */
const DRAIN = 5_000
/** How often one key is warned about, and for how many keys in that time. */
const WARN_EVERY = 10 * 60_000
const MOST_WARNED = 100

/**
 * Headers that belong to one answer and not to its repeats. What middleware and guards set is
 * left out too, by comparison: they set it again for the repeat.
 */
const NOT_KEPT = new Set([
  'set-cookie',
  'date',
  'age',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'server-timing',
  'traceparent',
  'tracestate',
  'request-id',
  'x-request-id',
  'x-correlation-id',
])

interface Kept {
  status: number
  headers: Record<string, string>
  /** In base64. `null` for a response that was not kept, whose status alone is known. */
  body: string | null
}

/** Which request took a key, and when. */
interface Taken {
  version: number
  fingerprint: string
  start: number
}

/** What a store has for a key. `undefined` when it is not of this version's form. */
function readRecord({
  request,
  response,
}: IdempotencyRecord): (Taken & { kept: Kept | undefined }) | undefined {
  try {
    const taken = JSON.parse(request) as Taken
    if (taken.version !== VERSION) return undefined
    // Also `null`, from a store of the application's own.
    return { ...taken, kept: typeof response === 'string' ? (JSON.parse(response) as Kept) : undefined }
  } catch {
    return undefined
  }
}

type Caller = (c: Context) => unknown

const digest = async (bytes: Uint8Array<ArrayBuffer>) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')

/**
 * The key in the header: a string of a structured field, `"8e03978e"`, as the IETF draft has it,
 * or the bare key that most clients send. Both are the same key.
 */
function parseKey(header: string): string {
  const quoted = /^"((?:[\x20\x21\x23-\x5b\x5d-\x7e]|\\["\\])+)"$/.exec(header)
  const key = quoted
    ? quoted[1]!.replace(/\\(.)/g, '$1')
    : // Without a comma: two headers arrive as one, with a comma between them.
      /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.exec(header)?.[0]
  if (key !== undefined && key.length <= 255) return key
  throw new BadRequestException(
    `The ${HEADER} header is one key of 1 to 255 printable ASCII characters, such as a UUID`,
  )
}

/** Reads the body, and leaves the request as if nobody had. */
async function bodyOf(c: Context): Promise<Uint8Array<ArrayBuffer>> {
  const { raw } = c.req
  // Read already, by middleware: Hono has kept it, or it is gone, and then this throws.
  if (raw.bodyUsed) return new Uint8Array(await c.req.arrayBuffer())
  if (!raw.body) return new Uint8Array()
  const body = await raw.arrayBuffer()
  const request = new Request(raw, { body })
  putRequest(c, request)
  return new Uint8Array(body)
}

/**
 * Says whether two requests are the same: the route and its version, the path with its
 * parameters, the query, the type of the body and the body. A form is compared by its fields and
 * files, because each sending of it has another boundary between them.
 *
 * All files go into one digest: a digest for each takes 0.3 s for the 16 000 files of one byte
 * that fit into 1 MiB. The sizes, in front, say where one ends and the next begins.
 */
async function fingerprintOf(c: Context, route: RouteInfo): Promise<string> {
  const body = await bodyOf(c)
  const type = c.req.header('content-type')
  const media = type?.replace(/;.*$/s, '').trim().toLowerCase()
  const { pathname, search } = new URL(c.req.url)
  const request: unknown[] = [
    c.req.method,
    route.path,
    route.version ?? null,
    pathname,
    search,
    media ?? null,
  ]
  let content: Array<Blob | Uint8Array<ArrayBuffer>> = [body]
  if (media === 'multipart/form-data') {
    const form = await new Response(body, { headers: { 'content-type': type! } })
      .formData()
      .catch(() => undefined)
    // One that cannot be read is compared as it is. The validation says what is wrong with it.
    if (form) {
      content = []
      for (const [name, value] of form) {
        if (typeof value === 'string') request.push([name, value])
        else {
          request.push([name, value.name, value.type, value.size])
          content.push(value)
        }
      }
    }
  }
  // JSON has no line break of its own, so the first one is where the content starts.
  const whole = new Blob([JSON.stringify(request), '\n', ...content])
  return digest(new Uint8Array(await whole.arrayBuffer()))
}

/**
 * Reads a response's body, and puts it back if it is the one that the client gets. `undefined`
 * for one that is too large to keep, or a stream.
 */
async function takeBody(c: Context, res: Response): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!res.body) return new Uint8Array()
  if (/^text\/event-stream\b/i.test(res.headers.get('content-type') ?? '')) return undefined
  const put = (body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>) => {
    // Middleware outside has answered, before the handler or while this read: that answer stays.
    if (c.res !== res) return false
    const copy = new Response(body, res)
    // Without this Hono merges the headers of the old response into the new one.
    c.res = undefined
    c.res = copy
    return true
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size <= MOST_KEPT) {
    const { done, value } = await reader.read()
    if (done) {
      const body = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) {
        body.set(chunk, at)
        at += chunk.length
      }
      put(body)
      return body
    }
    chunks.push(value)
    size += value.length
  }
  const rest = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = chunks.shift()
      if (chunk) return controller.enqueue(chunk)
      const { done, value } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  })
  if (!put(rest)) await rest.cancel()
  return undefined
}

/** Whether a body can be what its `content-encoding` says. One that is not known here is believed. */
function isEncoded(body: Uint8Array, encoding: string): boolean {
  const [first = 0, second = 0] = body
  if (encoding === 'gzip') return first === 0x1f && second === 0x8b
  if (encoding === 'deflate') return (first & 15) === 8 && (first * 256 + second) % 31 === 0
  return true
}

/**
 * The response of a request as it is kept: what the handler answered, also when the client had
 * another answer by then, such as the `504` of a timeout. `before` are the headers that were
 * there before the handler.
 */
async function keptOf(c: Context, res: Response, before: Headers): Promise<Kept> {
  const { status } = res
  const late = c.res !== res
  const body = await takeBody(c, res)
  if (!body) return { status, headers: {}, body: null }
  const headers: Record<string, string> = {}
  const all = new Headers(res.headers)
  localizerFor(c)?.mark?.(all)
  for (const [name, value] of all) {
    if (NOT_KEPT.has(name) || before.get(name) === value) continue
    // Built in a callback that has lost the async context, it began with the headers of the early
    // answer. Of those this one would make the body unreadable.
    if (late && name === 'content-encoding' && !isEncoded(body, value)) continue
    headers[name] = value
  }
  return { status, headers, body: Buffer.from(body).toString('base64') }
}

/** The idempotency keys of one app. */
export class Keeper {
  readonly #store: IdempotencyStore
  readonly #caller: Caller
  readonly #keep: number
  readonly #claim: number
  readonly #logger: Logger
  readonly #gate = new StoreGate()
  /** The keys of the requests that are between the claim and the end of their work, by owner. */
  readonly #running = new Map<string, string>()
  /** Called when none is left. Set once the app closes. */
  #drained: (() => void) | undefined
  /** When a key was last warned about, the oldest first. */
  readonly #warned = new Map<string, number>()

  constructor(store: IdempotencyStore, caller: Caller, keep: number, claim: number, logger: Logger) {
    this.#store = store
    this.#caller = caller
    this.#keep = keep
    this.#claim = claim
    this.#logger = logger
  }

  steps(route: RouteInfo, required: boolean): InnerSteps {
    return {
      aroundHandler: async (c, next) => {
        const header = c.req.header(HEADER)
        if (header === undefined) {
          if (required) throw new BadRequestException(`This route needs an ${HEADER} header`)
          await next()
          return
        }
        const given = parseKey(header)
        const key = `${await digest(new TextEncoder().encode(await this.#callerOf(c)))}:${given}`
        const fingerprint = await fingerprintOf(c, route)
        const request = JSON.stringify({ version: VERSION, fingerprint, start: Date.now() } satisfies Taken)
        const owner = crypto.randomUUID()
        if (this.#drained) {
          throw new ServiceUnavailableException('The server is shutting down, and nothing was done')
        }
        this.#running.set(owner, key)
        try {
          const first = await this.#take(key, owner, request)
          if (first) return this.#repeat(c, first, key, fingerprint)
          await this.#run(c, next, key, owner, request)
        } finally {
          this.#ended(owner)
        }
      },
      problems: {
        400: `The ${HEADER} header is missing or malformed`,
        409: `The first request with this ${HEADER} has not finished, or its response was not kept`,
        422: `This ${HEADER} was used for another request`,
        503: `The ${HEADER} could not be checked, and nothing was done`,
      },
      requestHeaders: {
        [HEADER]: {
          description:
            'A key of your choice, such as a UUID. A request that is sent again with it is not done again.',
          required,
        },
      },
    }
  }

  #ended(owner: string): void {
    this.#running.delete(owner)
    if (this.#running.size === 0) this.#drained?.()
  }

  /**
   * Takes no new key from now on, and waits for the requests that have one and for their answers to
   * be kept. A server waits for connections, and a client that has left has none.
   */
  async drain(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((resolve) => {
      this.#drained = resolve
      if (this.#running.size === 0) return resolve()
      timer = setTimeout(resolve, DRAIN)
    })
    clearTimeout(timer)
    if (this.#running.size === 0) return
    this.#logger.error(
      `The app closes while requests with an ${HEADER} still run. Those that do not come to an end ` +
        'leave their key taken, and repeats are refused',
      { keys: [...this.#running.values()] },
    )
  }

  /**
   * The key in the store has a digest of this. The id may be long, or a secret, as that of a
   * session is, and the key is in the log when somebody has to look at it.
   */
  async #callerOf(c: Context): Promise<string> {
    const caller = await this.#caller(c)
    // An object would be the same text for every caller.
    if (typeof caller === 'string' && caller !== '') return caller
    if (typeof caller === 'number' && Number.isFinite(caller)) return String(caller)
    this.#logger
      .forRequest(c)
      .error(
        `idempotency(): \`caller\` returned no id for a request with an ${HEADER}, and the request was refused. ` +
          'It returns a string or a number that is the same for one caller alone. On a route that is open to ' +
          'all, that may be the id of a cart or a session.',
        { method: c.req.method, path: c.req.path },
      )
    throw alreadyLogged(new InternalServerErrorException())
  }

  /** Takes the key. Returns what is there when it is taken. */
  async #take(key: string, owner: string, request: string): Promise<IdempotencyRecord | undefined> {
    try {
      return (await this.#gate.ask(() => this.#store.claim(key, owner, request, this.#claim))) ?? undefined
    } catch (cause) {
      // It may be taken all the same, or once the store is back, and nobody would work on it.
      if (!(cause instanceof StoreRestsError)) void this.#release(key, owner).catch(() => {})
      throw new ServiceUnavailableException(`The ${HEADER} could not be checked, and nothing was done`, {
        cause,
      })
    }
  }

  /** Asynchronous, so that a store that throws at once is a rejection too. */
  async #release(key: string, owner: string): Promise<void> {
    await answerOf(this.#store.release(key, owner))
  }

  #repeat(c: Context, first: IdempotencyRecord, key: string, fingerprint: string): Response {
    const record = readRecord(first)
    if (!record) {
      this.#warn(
        c,
        key,
        `The record of an ${HEADER} is of another version of Hino, so repeats are refused`,
        {},
      )
      throw new ConflictException(`What the first request with this ${HEADER} was answered cannot be read`)
    }
    if (record.fingerprint !== fingerprint) {
      throw new UnprocessableEntityException(`This ${HEADER} was used for another request`)
    }
    if (!record.kept) {
      const unfinished = `The first request with this ${HEADER} has not finished`
      if (Date.now() - record.start < OVERDUE) throw new ConflictException(unfinished)
      const since = new Date(record.start).toISOString()
      this.#warn(
        c,
        key,
        `A request with an ${HEADER} has no answer after more than a minute, so repeats are refused. If ` +
          'its process has ended, look what it has done, and then delete the key from the store',
        { since },
      )
      throw new ConflictException(`${unfinished}. It began at ${since}`)
    }
    const { status, headers, body } = record.kept
    if (body === null) {
      throw new ConflictException(
        `The first request with this ${HEADER} was answered with ${status}, and the response was not kept`,
      )
    }
    if (body === '') return c.body(null, status as 204, headers)
    return c.body(new Uint8Array(Buffer.from(body, 'base64')), status as 200, headers)
  }

  /** A client asks again every few seconds, so a key is not warned about each time. */
  #warn(c: Context, key: string, message: string, fields: LogFields): void {
    const now = Date.now()
    for (const [warned, at] of this.#warned) {
      if (now - at < WARN_EVERY) break
      this.#warned.delete(warned)
    }
    if (this.#warned.has(key) || this.#warned.size >= MOST_WARNED) return
    this.#warned.set(key, now)
    this.#logger.forRequest(c).warn(message, { key, ...fields })
  }

  /** Runs the request, and keeps what it was answered with before that is sent. */
  async #run(c: Context, next: () => Promise<void>, key: string, owner: string, request: string) {
    // `input.signal` does not abort when the client goes away. The handler would stop in the
    // middle, and the error of that would be kept, for the client that comes back to ask.
    setRequestSignal(c, new AbortController().signal)
    // A response that is made and thrown away: Hono does not show the headers otherwise. Copied,
    // because with `@hono/node-server` they are the ones that the handler goes on to change.
    // None are there when a timeout has answered by now: the handler starts apart from that.
    const before = new Headers(c.finalized ? undefined : c.body(null).headers)
    let kept: Kept | undefined
    try {
      const answer = await ownAnswer(c, next)
      if (this.#counts(c)) kept = await keptOf(c, answer, before)
    } catch (error) {
      // The body of the response broke off, or the app's error renderer failed.
      if (this.#counts(c)) kept = { status: 500, headers: {}, body: null }
      throw error
    } finally {
      await (kept ? this.#save(key, owner, request, kept) : this.#free(key, owner))
    }
  }

  /** Whether the request may have done something, so that it must not run again. */
  #counts(c: Context): boolean {
    return handlerRan(c) && !RELEASED.has(c)
  }

  async #save(key: string, owner: string, request: string, kept: Kept): Promise<void> {
    const put = (what: Kept) =>
      answerOf(this.#store.keep(key, owner, { request, response: JSON.stringify(what) }, this.#keep))
    try {
      let done: boolean
      try {
        done = await put(kept)
      } catch (error) {
        if (!(error instanceof NoRoomError)) throw error
        // Without its body: a repeat hears that the request has ended, and does not run.
        done = await put({ status: kept.status, headers: {}, body: null })
        if (done) this.#notKept(key, error)
      }
      if (done) return
      this.#logger.error(
        `Two requests with one ${HEADER} may have run: the store had lost the key of the first`,
        { key },
      )
    } catch (error) {
      // The key stays taken, so a repeat is a 409 and does not run.
      this.#notKept(key, error)
    }
  }

  #notKept(key: string, error: unknown): void {
    this.#logger.error(`A response could not be kept, so repeats with its ${HEADER} are refused`, {
      key,
      error: forLog(error),
    })
  }

  async #free(key: string, owner: string): Promise<void> {
    try {
      await this.#release(key, owner)
    } catch (error) {
      this.#logger.error(`An ${HEADER} could not be freed, so repeats with it are refused`, {
        key,
        error: forLog(error),
      })
    }
  }
}
