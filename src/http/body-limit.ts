import type { Context } from 'hono'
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

export function keptBytes(c: Context, size: number): void {
  KEPT.set(c, size)
}

/**
 * The default limit for a request that none was applied to: `rawBody()` holds the whole body,
 * also for app middleware, a mounted router and a route with no limit of its own.
 */
export function limitIfUnlimited(c: Context): void {
  if (!LIMITED.has(c)) limitBody(DEFAULT_BODY_LIMIT)(c)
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
 * body still can.
 */
export function limitBody(max: number): (c: Context) => void {
  const tooLarge = () => new PayloadTooLargeException(`The request body may be ${max} bytes at most`)
  return (c) => {
    LIMITED.add(c)
    if ((KEPT.get(c) ?? 0) > max) throw tooLarge()
    // First, because it is the cheapest: a server makes the headers of `raw` when they are asked for.
    if (hasNoBody(c)) return
    const { raw } = c.req
    const length = raw.headers.get('content-length')
    const coded = raw.headers.has('transfer-encoding')
    if (length !== null && !coded && /^\d+$/.test(length)) {
      if (Number(length) > max) throw tooLarge()
      return
    }
    // A middleware in front may have read the body already: then it is in memory, or gone.
    if (!raw.body || raw.bodyUsed || raw.body.locked) return
    count(c, raw.body, max, tooLarge)
  }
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
  keepAddress(c, request)
  c.req.raw = request
}
