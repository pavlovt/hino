import type { Context, Handler, MiddlewareHandler } from 'hono'
import { keepAddress } from './client-address.js'
import { discard } from './discard.js'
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
    // What a middleware has read by itself is gone; what it read through `c.req` is kept there.
    if (raw.body && !raw.bodyUsed && !raw.body.locked) count(c, raw.body, max, tooLarge)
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

/** Puts a body in the place of the request's that fails once more than `max` bytes were read. */
function count(
  c: Context,
  body: ReadableStream<Uint8Array>,
  max: number,
  tooLarge: () => PayloadTooLargeException,
): void {
  const reader = body.getReader()
  let size = 0
  const counted = new ReadableStream<Uint8Array>(
    {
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
  const request = new Request(c.req.raw, { body: counted, duplex: 'half' } as RequestInit)
  putRequest(c, request)
}
