// The body of a request straight from Node's message, for `uploadParts()`: without the two web streams that
// `@hono/node-server` puts around it. Only where nothing else has, or could have, a hand in the body.
import type { IncomingMessage } from 'node:http'
import type { Context } from 'hono'
import type { BodyReader } from '../http/discard.js'

/** Bun and Deno have a `node:http` of their own, whose streams may hand out a body in another way. */
const { node, bun, deno } = (globalThis.process?.versions ?? {}) as Record<string, string | undefined>
const ON_NODE = node !== undefined && !bun && !deno

/** What the server's request holds before anyone has asked it for its body. */
const UNTOUCHED = new Set([
  'incomingKey',
  'urlKey',
  'methodKey',
  'headersKey',
  'abortControllerKey',
  'signalControllerKey',
])
const READS = ['text', 'json', 'arrayBuffer', 'blob', 'bytes', 'formData', 'clone'] as const

type Fields = Record<PropertyKey, unknown>
const symbolOf = (target: object, name: string) =>
  Object.getOwnPropertySymbols(target).find((key) => key.description === name)

/**
 * Takes the body of the request of `c` from Node's message, and leaves a request whose body was read. Call it
 * at once: what is certain now may not be later. `undefined` where it is not certain that the request is the
 * server's own and that nobody has read, wrapped, counted or replaced its body: `c.req.raw.body` is the way then.
 */
export function ownBody(c: Context): (() => BodyReader) | undefined {
  if (!ON_NODE) return undefined
  const incoming = (c.env as { incoming?: IncomingMessage } | undefined | null)?.incoming
  const { raw } = c.req
  if (!incoming || !isUntouchedMessage(incoming)) return undefined
  const cacheKey = untouchedRequest(raw, incoming)
  if (!cacheKey) return undefined
  return () => {
    markRead(raw, cacheKey)
    return readerOf(incoming)
  }
}

/** Whether this is a message of Node's HTTP/1 server, as the server made it, of which nothing was read. */
function isUntouchedMessage(incoming: IncomingMessage): boolean {
  const { IncomingMessage } = process.getBuiltinModule('node:http')
  const { isProxy } = process.getBuiltinModule('node:util/types')
  if (isProxy(incoming)) return false
  // Not `instanceof`: a class of the app's own, or Express, may read in another way.
  if (Object.getPrototypeOf(incoming) !== IncomingMessage.prototype) return false
  const fields = incoming as unknown as Fields
  return (
    incoming.httpVersionMajor === 1 &&
    !incoming.destroyed &&
    !incoming.errored &&
    !incoming.readableDidRead &&
    // Not `false` either: somebody has paused it, and will want to go on.
    incoming.readableFlowing === null &&
    incoming.readableEncoding === null &&
    incoming.listenerCount('data') === 0 &&
    incoming.listenerCount('readable') === 0 &&
    // What a platform has read already.
    !('rawBody' in incoming) &&
    // A method of its own is somebody's wrapper: the body limit counts in `emit`.
    !Object.getOwnPropertyNames(incoming).some((name) => typeof fields[name] === 'function') &&
    // The server closes the connection after an answer that came before the end of the body.
    fields[symbolOf(incoming, 'wrapBodyStream') ?? ''] === true
  )
}

/**
 * Where the request keeps the platform's request that it makes when it has to, if it is the one that the
 * server made of `incoming` and has made none yet: a clone, a stream and a copy are all made from that one.
 */
function untouchedRequest(raw: Request, incoming: IncomingMessage): symbol | undefined {
  // Nuxt hands over a proxy, which shows the symbols of the request behind it.
  if (process.getBuiltinModule('node:util/types').isProxy(raw)) return undefined
  const fields = raw as unknown as Fields
  const key = symbolOf(raw, 'incomingKey')
  if (!key || fields[key] !== incoming) return undefined
  if (!['POST', 'PUT', 'PATCH'].includes(raw.method)) return undefined
  // An older server makes the platform's request for the signal, which the next line then sees.
  void raw.signal
  const untouched = Object.getOwnPropertySymbols(raw).every((own) => UNTOUCHED.has(own.description ?? ''))
  if (!untouched || Object.getOwnPropertyNames(raw).length > 0) return undefined
  const cacheKey = symbolOf(Object.getPrototypeOf(raw), 'getRequestCache')
  return cacheKey && typeof fields[cacheKey] === 'function' ? cacheKey : undefined
}

/** Makes the request answer as one does whose stream is being read: it is locked, and nothing reads it again. */
function markRead(raw: Request, cacheKey: symbol): void {
  let made: Request | undefined
  const used = () => {
    if (!made) {
      const { url, method, headers, signal } = raw
      made = new Request(url, { method, headers, signal, body: '-' })
      void made.body!.getReader().read()
    }
    return made
  }
  const define = (key: PropertyKey, descriptor: PropertyDescriptor) =>
    Object.defineProperty(raw, key, { configurable: true, ...descriptor })
  define(cacheKey, { value: used })
  define('body', { get: () => used().body })
  define('bodyUsed', { get: () => true })
  for (const name of READS) define(name, { value: () => (used() as Request & Response)[name]() })
}

type Read = Awaited<ReturnType<BodyReader['read']>>

/**
 * The message as the reader of a web stream. It reads ahead as far as the server's own stream does: one piece, and
 * then a high-water mark. So the end of a small body is seen while the handler is still busy, and a client that
 * has sent all of it may go.
 */
function readerOf(incoming: IncomingMessage): BodyReader {
  const waiting: Array<{ resolve: (read: Read) => void; reject: (error: unknown) => void }> = []
  const early: Uint8Array[] = []
  let size = 0
  let ended = false
  let failure: { error: unknown } | undefined

  const isFull = () => early.length > 0 && size - early[0]!.byteLength >= incoming.readableHighWaterMark
  const onData = (value: Uint8Array) => {
    const reader = waiting.shift()
    if (reader) return reader.resolve({ done: false, value })
    // Also when it is full: the server reads the rest of a body by itself after the answer.
    early.push(value)
    size += value.byteLength
    if (isFull()) incoming.pause()
  }
  const fail = (error: unknown) => {
    if (ended || failure) return
    failure = { error }
    // The first piece is still given, as by the server's stream, and then the error.
    early.length = Math.min(early.length, 1)
    for (const { reject } of waiting.splice(0)) reject(error)
  }
  incoming.on('end', () => {
    ended = true
    for (const { resolve } of waiting.splice(0)) resolve({ done: true, value: undefined })
  })
  incoming.on('error', fail)
  incoming.on('close', () => fail(new Error('The connection was closed before the end of the body')))
  // Last: it starts the message.
  incoming.on('data', onData)

  return {
    read() {
      const value = early.shift()
      if (value) {
        size -= value.byteLength
        if (!ended && !failure && !isFull()) incoming.resume()
        return Promise.resolve({ done: false, value })
      }
      if (failure) return Promise.reject(failure.error)
      if (ended) return Promise.resolve({ done: true, value: undefined })
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject })
        incoming.resume()
      })
    },
    // Leaves the message where it is, as the server's own stream does: the server ends the connection.
    async cancel() {
      incoming.off('data', onData)
      incoming.pause()
    },
  }
}
