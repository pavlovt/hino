import type { Context, Handler, MiddlewareHandler } from 'hono'
import { keepAddress } from './client-address.js'
import { copyRequest } from './copy-request.js'
import { discard, MOST } from './discard.js'
import { PayloadTooLargeException } from './exceptions.js'

/** What `createApp({ bodyLimit })` is when the app does not say: 1 MiB. */
export const DEFAULT_BODY_LIMIT = 1024 * 1024

/** Stops the boot for a limit that would let everything through, such as `Number(undefined)`. */
export function checkBodyLimit(limit: number | false | undefined, where: string): void {
  if (limit === undefined || limit === false || (typeof limit === 'number' && limit >= 0)) return
  throw new Error(`hino: ${where}: a body limit is a number of bytes, or \`false\` for none, not ${limit}.`)
}

const EXCEEDED = new WeakMap<Context, PayloadTooLargeException>()
/** The requests for which a limit has run. */
const LIMITED = new WeakSet<Context>()
/** How many bytes `rawBody()` has read and kept, which no count of the stream sees again. */
const KEPT = new WeakMap<Context, number>()

/**
 * The request as it came, or as Hino left it. Another one in `c.req.raw` is a middleware's, and
 * its body may be longer than the length in its headers: unpacked, say.
 */
const KNOWN = new WeakMap<Context, Request>()

/** In the place of a request that nobody has seen as it came. */
const UNSEEN = {} as Request

/**
 * Remembers the request in front of the app's middleware, which may put another in its place.
 * `late` when something ran before, on the Hono instance that the app was given.
 */
export function knowRequest(c: Context, late: boolean): void {
  KNOWN.set(c, late ? UNSEEN : c.req.raw)
}

/**
 * `handler`, the first that runs for a route or a mounted router, in an app that has no middleware in
 * front: nobody has remembered the request there.
 */
export function knowing(handler: Handler): MiddlewareHandler {
  return (c, next) => {
    if (!KNOWN.has(c)) knowRequest(c, false)
    return handler(c, next)
  }
}

const isReplaced = (c: Context): boolean => {
  const known = KNOWN.get(c)
  return known !== undefined && known !== c.req.raw
}

/** Puts a request with the same body in the place of the one of `c`: one that Hino has read or counts. */
export function putRequest(c: Context, request: Request): void {
  const known = KNOWN.has(c) && !isReplaced(c)
  keepAddress(c, request)
  c.req.raw = request
  if (known) KNOWN.set(c, request)
}

export function keptBytes(c: Context, size: number): void {
  KEPT.set(c, size)
}

/**
 * The default limit for a request that none was applied to: `rawBody()` holds the whole body,
 * also for app middleware, a mounted router and a route with no limit of its own.
 */
export function limitIfUnlimited(c: Context): Promise<void> | undefined {
  return LIMITED.has(c) ? undefined : limitBody(DEFAULT_BODY_LIMIT)(c)
}

/**
 * The error of a request whose body went over the limit while it was read. It is answered in
 * the place of whatever was thrown: what reads the body may have made an error of its own of it.
 */
export function overLimit(c: Context): PayloadTooLargeException | undefined {
  return EXCEEDED.get(c)
}

/**
 * Refuses a request whose body is larger than `max` bytes. A request that says its length is
 * refused by that alone: the server reads no more than it says. Any other body is counted as
 * it is read, so nothing over the limit is ever held in memory, and a route that streams its
 * body still can. The length is of what was sent, so a body that a middleware in front has put there
 * is counted too, and one with a `Content-Encoding`, which it may have unpacked.
 *
 * It returns a promise only for a body without a length that a middleware has read already through
 * `c.req`: that one is measured where Hono keeps it.
 */
export function limitBody(max: number): (c: Context) => Promise<void> | undefined {
  const tooLarge = () => new PayloadTooLargeException(`The request body may be ${max} bytes at most`)
  return (c) => {
    LIMITED.add(c)
    if ((KEPT.get(c) ?? 0) > max) throw tooLarge()
    // First, because it is the cheapest: a server makes the headers of `raw` when they are asked for.
    if (hasNoBody(c)) return undefined
    const { raw } = c.req
    const length = raw.headers.get('content-length')
    const coded = raw.headers.has('transfer-encoding')
    if (length !== null && !coded && /^\d+$/.test(length)) {
      if (Number(length) > max) throw tooLarge()
      if (!isReplaced(c) && !isEncoded(c)) return undefined
    }
    // What a middleware has read by itself is gone, and the rest is counted; what it read through
    // `c.req` is kept there.
    const { bodyUsed } = raw
    if ((bodyUsed || !countIncoming(c, max, tooLarge)) && raw.body && !raw.body.locked) {
      count(c, raw.body, max, tooLarge, bodyUsed)
    }
    const { text, arrayBuffer } = c.req.bodyCache
    if (text === undefined && arrayBuffer === undefined) return undefined
    return sizeOf(text, arrayBuffer).then((size) => {
      if (size > max) throw tooLarge()
    })
  }
}

/**
 * `handler` behind the limit: the `only` place of a route, or the `first` of several, or one behind a
 * middleware of the same route, where the limit holds `again` for a request that was replaced.
 */
export function behindLimit(max: number, handler: Handler, place: 'only' | 'first' | 'again'): Handler {
  const limit = limitBody(max)
  return (c, next) => {
    // Nobody has touched it since the limit in front.
    if (place === 'again' && !isReplaced(c)) return handler(c, next)
    const measuring = limit(c)
    if (place !== 'only') KNOWN.set(c, c.req.raw)
    return measuring ? measuring.then(() => handler(c, next) as Promise<Response>) : handler(c, next)
  }
}

/**
 * The limit as middleware, for a router that answers its errors in a shape of its own. What reads
 * the body there may make an error of its own of the limit's, so the answer is given afterwards too.
 * `again` is one behind middleware of the router, for a request that was replaced since.
 */
export function bodyLimited(
  max: number,
  refuse: (c: Context) => Response,
  place: 'first' | 'again' = 'first',
): MiddlewareHandler {
  const limit = limitBody(max)
  return async (c, next) => {
    if (place === 'again' && !isReplaced(c)) return next()
    try {
      await limit(c)
      KNOWN.set(c, c.req.raw)
    } catch (error) {
      if (error instanceof PayloadTooLargeException) return refuse(c)
      throw error
    }
    await next()
    // Answered here, so that the app does not answer for it once more.
    if (!EXCEEDED.delete(c)) return
    c.res = undefined
    c.res = refuse(c)
  }
}

/** The bytes of a body that was read through `c.req`, which keeps a text or the bytes of it. */
async function sizeOf(text: unknown, bytes: unknown): Promise<number> {
  try {
    if (bytes !== undefined) return ((await bytes) as ArrayBuffer).byteLength
    return new TextEncoder().encode((await text) as string).byteLength
  } catch {
    // Whoever asks for it next gets the error that reading it was.
    return 0
  }
}

/** Whether the body was sent packed: by the headers of the request, and of the server if there are any. */
function isEncoded(c: Context): boolean {
  const { incoming } = (c.env ?? {}) as { incoming?: { headers?: Record<string, unknown> } }
  return incoming?.headers?.['content-encoding'] !== undefined || c.req.raw.headers.has('content-encoding')
}

/**
 * Whether the server says that no body can come: in HTTP/1 a request without `Content-Length`
 * and `Transfer-Encoding` has none, and what follows it on the connection is another request.
 * The server's own headers are asked, which no middleware has changed. Elsewhere, such as in
 * HTTP/2, a body needs neither header.
 */
function hasNoBody(c: Context): boolean {
  type Incoming = { httpVersionMajor?: number; headers?: Record<string, unknown> }
  const incoming = (c.env as { incoming?: Incoming } | undefined | null)?.incoming
  return (
    incoming?.httpVersionMajor === 1 &&
    incoming.headers !== undefined &&
    incoming.headers['content-length'] === undefined &&
    incoming.headers['transfer-encoding'] === undefined
  )
}

/** The parts of Node's `IncomingMessage`, and of the request of its HTTP/2 server, that counting needs. */
interface Incoming {
  emit(event: string | symbol, ...args: unknown[]): boolean
  listenerCount(event: string): number
  resume(): unknown
  destroy(): unknown
  complete: boolean
  readonly destroyed: boolean
  readonly readableDidRead: boolean
  readonly readableEnded: boolean
  readonly readableFlowing: boolean | null
  readonly readableLength: number
  readonly rawBody?: unknown
}

/** Bun and Deno have a `node:http` of their own, whose streams may hand out a body in another way. */
const { bun, deno } = (globalThis.process?.versions ?? {}) as Record<string, string | undefined>
const ON_NODE = globalThis.process?.versions?.node !== undefined && !bun && !deno

/** How long a connection stays open for the rest of a body after the answer: as long as the server gives it. */
const REST_MS = 500

/**
 * Counts the body where it comes in, on Node: `@hono/node-server` reads it from the message by its
 * `data` events, whichever way the request is read, cloned or streamed. The request itself stays
 * the server's, whose `text()` and `json()` need no web stream: that is most of what counting cost.
 *
 * `false` where that is not certain, and then the stream of the request is counted: another server or
 * runtime, a request that is not the server's own, or a body of which something was read before.
 */
function countIncoming(c: Context, max: number, tooLarge: () => PayloadTooLargeException): boolean {
  if (!ON_NODE) return false
  const { incoming, outgoing } = (c.env ?? {}) as {
    incoming?: Incoming
    outgoing?: { writableFinished?: boolean }
  }
  // `rawBody` is what a platform has read already; the server then takes it from there.
  if (incoming?.readableDidRead !== false || incoming.destroyed || 'rawBody' in incoming) return false
  const raw = c.req.raw as unknown as Record<symbol, unknown>
  // The server's request holds the message that it reads, and no other request does.
  if (!Object.getOwnPropertySymbols(raw).some((key) => raw[key] === incoming)) return false

  // Before 2.1 the server's request has no `bytes()` of its own, and the one it inherits throws.
  const own = c.req.raw as Request & { bytes?: () => Promise<Uint8Array> }
  if (own.bytes === (Request.prototype as typeof own).bytes) {
    own.bytes = async () => new Uint8Array(await own.arrayBuffer())
  }

  const { emit } = incoming
  let size = 0
  let over = false
  incoming.emit = (event, ...args) => {
    if (event === 'data') {
      const [chunk] = args as [Uint8Array | string]
      size += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
      if (size <= max) return emit.call(incoming, event, chunk)
      // The rest is read and dropped, as `discard` does it, and nobody gets any of it.
      if (size - max > MOST) incoming.destroy()
      if (over) return true
      if (incoming.listenerCount('data') > 0) {
        over = true
        refuse()
      } else if (incoming.readableFlowing !== true) {
        // Read by `read()` or `for await`, which get the piece without this event: only the end of the
        // message stops them. A message that flows to nobody is one that Node itself lets go of.
        over = true
        EXCEEDED.set(c, tooLarge())
        incoming.destroy()
      }
      return true
    }
    // The server hands out what had arrived whole before the client went, without an event.
    if (event === 'aborted' && size + incoming.readableLength > max) incoming.complete = false
    return emit.call(incoming, event, ...args)
  }
  const refuse = () => {
    const error = tooLarge()
    EXCEEDED.set(c, error)
    // Whoever listens for no error would take what it has for the whole body.
    if (incoming.listenerCount('error') === 0) return incoming.destroy()
    // The event alone: `destroy(error)` would close the connection before the answer.
    incoming.emit('error', error)
    incoming.resume()
    // After the answer it is the server that reads the rest, and the error has ended its patience too.
    if (outgoing?.writableFinished) {
      const end = () => incoming.readableEnded || incoming.destroy()
      setTimeout(end, REST_MS).unref()
    }
  }
  return true
}

/**
 * Puts a body in the place of the request's that fails once more than `max` bytes were read. One that
 * was `used` stays so: what is left of a body must not pass for the whole of it.
 */
function count(
  c: Context,
  body: ReadableStream<Uint8Array>,
  max: number,
  tooLarge: () => PayloadTooLargeException,
  used: boolean,
): void {
  const reader = body.getReader()
  let size = 0
  const counted = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (used) controller.enqueue(new Uint8Array(0))
      },
      async pull(controller) {
        const { done, value } = await reader.read()
        if (done) return controller.close()
        size += value.byteLength
        if (size <= max) return controller.enqueue(value)
        const error = tooLarge()
        EXCEEDED.set(c, error)
        void discard(reader)
        throw error
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Reads nothing before it is asked to.
    { highWaterMark: 0 },
  )
  // `duplex` is what `fetch` asks for with a body that is a stream; the DOM types lack it.
  const request = copyRequest(c.req.raw, { body: counted, duplex: 'half' } as RequestInit)
  if (used) {
    // Reads the empty piece, which is there already, and nothing of the body.
    const first = request.body!.getReader()
    void first.read()
    first.releaseLock()
  }
  putRequest(c, request)
}
