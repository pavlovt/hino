import type { Context, MiddlewareHandler } from 'hono'
import { keptBytes, limitIfUnlimited, putRequest } from './body-limit.js'
import { copyRequest } from './copy-request.js'

const KEPT = new WeakMap<Context, Promise<Uint8Array>>()

const READ_ALREADY =
  'hino: rawBody(): the request body was read before its bytes were kept, so what is left may not be ' +
  'what was sent. Ask for the raw body before anything reads it: a signature guard does, and ' +
  '`@Use(keepRawBody)` does for a handler. Middleware in front that reads the body as text or JSON, or ' +
  'reads `c.req.raw`, is in the way.'

/**
 * The body of the request as the bytes that were sent, before any decoding. It is read once, and
 * stays readable: a `body` schema, `c.req.json()` and `c.req.raw` work after it. The route's body
 * limit holds while it is read. Where none has run yet, as in the app's `middleware`, in front of
 * a mounted router or on a route without a limit, it is 1 MiB.
 *
 * It throws when something has read the body already, so that the bytes are never a re-encoding
 * of a text, or another body. In a handler of a route with a `body` schema, give the route
 * `@Use(keepRawBody)` or a signature guard: the validation reads the body before the handler.
 */
export function rawBody(c: Context): Promise<Uint8Array> {
  let bytes = KEPT.get(c)
  if (!bytes) {
    bytes = read(c)
    KEPT.set(c, bytes)
  }
  return bytes
}

/** Middleware that keeps the raw body of a route's requests: `@Use(keepRawBody)`, then `rawBody(c)`. */
export const keepRawBody: MiddlewareHandler = async (c, next) => {
  await rawBody(c)
  await next()
}

async function read(c: Context): Promise<Uint8Array> {
  const measuring = limitIfUnlimited(c)
  if (measuring) await measuring
  const { raw, bodyCache } = c.req
  // Hono keeps what was read. A text may have been made from the body without its bytes, and then
  // the bytes would be made from the text: a byte order mark and what is not UTF-8 would be lost.
  const gone = bodyCache.arrayBuffer === undefined && (raw.bodyUsed || raw.body?.locked)
  if (bodyCache.text !== undefined || gone) throw new Error(READ_ALREADY)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  keptBytes(c, bytes.byteLength)
  if (!raw.body) return bytes
  // A length that does not fit says that something before the app has read or changed the body.
  const length = raw.headers.get('content-length')
  if (length !== null && /^\d+$/.test(length) && !raw.headers.has('transfer-encoding')) {
    if (Number(length) !== bytes.byteLength) {
      throw new Error(
        `hino: rawBody(): the request says it has ${length} bytes, and ${bytes.byteLength} were left to ` +
          'read. Something in front of the app has read or changed the body.',
      )
    }
  }
  // As if nobody had read it: for whatever reads `c.req.raw` afterwards.
  const request = copyRequest(c.req.raw, { body: bytes })
  putRequest(c, request)
  return bytes
}
