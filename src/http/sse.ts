import type { Context, Handler } from 'hono'
import { type SSEStreamingApi, streamSSE } from 'hono/streaming'
import { background } from '../background.js'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import { InternalServerErrorException, ServiceUnavailableException } from './exceptions.js'
import { holdRequest, releaseRequest, requestSignal, setRequestSignal } from './request-scope.js'
import type { RouteInfo } from './router.js'
import { checkResponse } from './schema.js'

/** One server-sent event with a name, an id or a retry time. Make it with {@link sse}. */
export class SseMessage<T = unknown> {
  constructor(
    readonly data: T,
    readonly event?: string,
    readonly id?: string,
    readonly retry?: number,
  ) {}
}

/**
 * A named event for an `@Sse()` route: `yield sse({ event: 'done', data: { total } })`.
 * A value that is yielded as it is becomes an event without a name.
 */
export function sse<T>(message: {
  data: T
  event?: string
  id?: string | number
  retry?: number
}): SseMessage<T> {
  const id = message.id === undefined ? undefined : String(message.id)
  return new SseMessage(message.data, message.event, id, message.retry)
}

/**
 * A message that only moves the client's `Last-Event-ID`: an id and no data, so a client
 * fires no event for it. Only `EventLog` makes them. No response schema applies to one.
 */
export class SseId {
  // Private, so that no object a handler writes is one of these by its shape.
  readonly #id: string
  constructor(id: string) {
    // It is written into the stream as it is, where a line break would begin a field of its own.
    if (/[\r\n]/.test(id)) throw new Error('hino: the id of an event cannot have a line break in it.')
    this.#id = id
  }
  get id(): string {
    return this.#id
  }
}

/** The class of {@link ssePing}, for its type. */
export class SsePing {
  // Private, so that no object a handler writes is one of these by its shape.
  readonly #ping = true
  /** @internal */
  static is(value: unknown): value is SsePing {
    return typeof value === 'object' && value !== null && #ping in value
  }
}

/**
 * A sign of life of an `@Sse()` route: `yield ssePing`. It is a comment, for which no client
 * fires an event and which no response schema applies to. The status and the headers go out with
 * the first thing a handler yields, so one that has nothing to say yet yields this once it knows
 * that it will not refuse. Yielded now and then, it keeps a proxy from closing a quiet stream.
 */
export const ssePing: SsePing = new SsePing()

interface OpenStream {
  /** Aborts `input.signal`, which asks the handler to finish. */
  readonly controller: AbortController
  /** Ends the stream without waiting for the handler. */
  stop(): void
  /** Settles when the stream is closed. */
  readonly done: Promise<void>
}

/** The open `@Sse()` streams of one app, so that `close()` can end them. */
export class Streams {
  readonly #open = new Set<OpenStream>()
  readonly #controllers = new WeakMap<Context, AbortController>()
  /**
   * Aborts when the app starts to close. It is part of every stream's signal, so a handler
   * that still waits for its first event, and so is not among the open streams, hears it too.
   */
  readonly #closing = new AbortController()
  #ending: Promise<void> | undefined
  /** The streams that wait for their handler or their first event. Each settles when it is open, or has failed. */
  readonly #starting = new Set<Promise<void>>()
  /** When the grace period of the app ends, by `performance.now()`. Set once it is closing. */
  #deadline: number | undefined
  /** The grace period is over. */
  #over = false
  /** `streamGrace`: how long a handler may take to finish once it is told to, in milliseconds. */
  readonly #grace: number

  constructor(grace: number) {
    this.#grace = grace
  }

  /** A stream that waits for its handler or its first event: call what this returns once it is open or has failed. */
  starting(): () => void {
    let settle!: () => void
    const waiting = new Promise<void>((resolve) => {
      settle = resolve
    })
    this.#starting.add(waiting)
    return () => {
      this.#starting.delete(waiting)
      settle()
    }
  }

  /** Called before the handler, so that `input.signal` exists when the handler reads it. */
  prepare(c: Context): void {
    if (this.#ending) throw new ServiceUnavailableException('The server is shutting down')
    const controller = new AbortController()
    // From here on `input.signal` also says when the client has gone away.
    const request = c.req.raw.signal
    if (request.aborted) controller.abort()
    else request.addEventListener('abort', () => controller.abort(), { once: true })
    this.#controllers.set(c, controller)
    // `AbortSignal.any` does not keep the request alive from the app's signal, as a listener would.
    setRequestSignal(c, AbortSignal.any([controller.signal, this.#closing.signal]))
  }

  controllerOf(c: Context): AbortController {
    return this.#controllers.get(c) ?? new AbortController()
  }

  add(stream: OpenStream): void {
    this.#open.add(stream)
    // A stream that began while the app was closing has missed the abort; it gets it now.
    if (this.#ending) stream.controller.abort()
    // Nobody waits for one that opens after the grace period: it is ended at once.
    if (this.#over) stream.stop()
    void background(stream.done).then(() => this.#open.delete(stream))
  }

  /**
   * Calls `finish`, the `return()` of an iterator, which runs a generator's `finally`, and waits for it: what
   * the iterator uses belongs to the request, which ends after this. Not longer than `streamGrace`, for a generator
   * that waits for something that never settles does not hear `return()`. It then goes on by itself. Once the app
   * is closing, only what is left of its grace period is waited. What `finish` throws is logged, also when it
   * comes later than that.
   */
  async release(finish: () => unknown, c: Context, logger: Logger): Promise<void> {
    const ending = (async () => {
      await finish()
    })().catch((error) => {
      logger.forRequest(c).error('A stream failed while it was ended', { error: forLog(error) })
    })
    let left = this.#grace
    if (this.#over) left = 0
    else if (this.#deadline !== undefined) left = Math.max(0, this.#deadline - performance.now())
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, left)
    })
    await Promise.race([background(ending), waited])
    clearTimeout(timer)
  }

  /**
   * Aborts the signal of every open stream, waits up to `streamGrace` milliseconds for the handlers
   * to finish, then ends what is still open. Safe to call twice.
   */
  end(): Promise<void> {
    this.#ending ??= this.#end()
    return this.#ending
  }

  async #end(): Promise<void> {
    // Not async before this point: `#ending` must be set before anything else can run.
    this.#closing.abort()
    this.#deadline = performance.now() + this.#grace
    if (this.#open.size === 0 && this.#starting.size === 0) {
      // A handler that has not returned yet may still bring a stream: it is ended as it begins.
      this.#over = true
      return
    }
    for (const stream of this.#open) stream.controller.abort()
    const closed = () => Promise.all([...this.#open].map((stream) => stream.done))
    // Those that wait for their first event are among the open ones once that wait is over.
    const finished = Promise.all(this.#starting).then(closed)
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.#grace)
    })
    await Promise.race([finished, waited])
    clearTimeout(timer)
    this.#over = true
    for (const stream of this.#open) stream.stop()
    // Not `finished`: a handler that ignores its signal may never give its first event.
    await closed()
  }
}

export interface SseDeps {
  logger: Logger
  validateResponses: boolean
  streams: Streams
  /** The app's error renderer, for the `error` event of a stream that fails. */
  renderError: (error: unknown, c: Context) => Response
}

const STOPPED = Symbol('stopped')
const PROBLEM_500 = JSON.stringify({ type: 'about:blank', title: 'Internal Server Error', status: 500 })

export function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function'
  )
}

/** What {@link openEventStream} sends, and where it comes from. */
interface EventStream {
  /** Each value goes to `send`. Its `return()` is called once, at the end: {@link Streams.release}. */
  iterator: AsyncIterator<unknown>
  /** Sends what is there before the iterator is asked. */
  open?: ((stream: SSEStreamingApi) => Promise<unknown>) | undefined
  send(stream: SSEStreamingApi, value: unknown): Promise<unknown>
  /** The data of the `error` event for what the iterator threw. Without it none is sent. */
  failed?(error: unknown): Promise<string>
  /** Nothing follows `open`. */
  ended?: boolean | undefined
  /** Gets what ends the stream at once, also while the client does not read. */
  opened?(stop: () => void): void
  streams: Streams
  logger: Logger
}

/** Answers with a stream of what an iterator gives. {@link Streams.prepare} was called for the request. */
export function openEventStream(c: Context, events: EventStream): Response {
  const { iterator, streams } = events
  const controller = streams.controllerOf(c)
  // What the handler reads as `input.signal`: the stream's own abort, or the app's.
  const signal = requestSignal(c)
  let stopped = false
  let wake: (() => void) | undefined
  const stop = () => {
    stopped = true
    wake?.()
  }
  /**
   * Waits for `promise`, or for `stop()`. One waiter at a time, held in `wake`: racing a
   * promise that lives as long as the stream would keep every event's callback alive.
   */
  const orStopped = <T>(promise: Promise<T>): Promise<T | typeof STOPPED> =>
    new Promise((resolve, reject) => {
      wake = () => resolve(STOPPED)
      promise.then(resolve, reject)
      if (stopped) resolve(STOPPED)
    })
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  streams.add({ controller, stop, done })
  // The client went away: nothing can be sent any more, so there is nothing to wait for.
  const request = c.req.raw.signal
  request.addEventListener('abort', stop, { once: true })
  if (request.aborted) stop()
  events.opened?.(stop)

  // The request is over when the stream is, not when this response object is returned.
  holdRequest(c)

  return streamSSE(c, async (stream) => {
    stream.onAbort(() => {
      controller.abort()
      stop()
    })
    let failure: unknown
    let unsent = false
    try {
      // Bounded as the other events are: a client that does not read must not keep `close()` waiting.
      if (events.open && (await orStopped(events.open(stream))) === STOPPED) stream.abort()
      while (!events.ended && !stopped) {
        const step = await orStopped(iterator.next())
        if (step === STOPPED || step.done) break
        unsent = true
        const sent = await orStopped(events.send(stream, step.value))
        if (sent === STOPPED) {
          // The client is not reading, or the schema does not answer. Closing would wait for the
          // client; this drops what is queued.
          stream.abort()
          break
        }
        unsent = false
      }
    } catch (error) {
      // After an abort, an error is how most handlers notice that they should stop.
      if (!signal.aborted) {
        failure = error
        if (events.failed) {
          const told = stream.writeSSE({ event: 'error', data: await events.failed(error) })
          // A client that is not reading must not keep the stream, and so `close()`, waiting.
          if ((await orStopped(told.catch(() => {}))) === STOPPED) stream.abort()
        }
      }
    } finally {
      request.removeEventListener('abort', stop)
      // A stream that was cut, or whose event was refused, is over for its client now, however long the source
      // takes to finish.
      if (signal.aborted || unsent) void stream.close()
      try {
        // First: the source may still use what `onRequestEnd` gives back.
        await streams.release(() => iterator.return?.(), c, events.logger)
        const ending = releaseRequest(c, failure, events.logger)
        if (ending) await ending
      } finally {
        // Whatever happened, `close()` waits for this.
        finish()
      }
    }
  })
}

/**
 * The last step of an `@Sse()` route: turns the async iterable that the handler returned
 * into a `text/event-stream` response.
 */
export function compileSse(route: RouteInfo, deps: SseDeps, name: string) {
  const { logger, streams } = deps
  const schema = deps.validateResponses ? route.schemas.response : undefined
  const { headers } = route

  const encode = async (value: unknown) => {
    if (value instanceof SseId) return `id: ${value.id}\n\n`
    if (SsePing.is(value)) return ':\n\n'
    const message = value instanceof SseMessage ? value : undefined
    let data = message ? message.data : value
    if (schema) {
      let result = checkResponse(schema, data)
      if (result instanceof Promise) result = await result
      if (result.issues) {
        logger.error('Event does not match the route schema', {
          route: name,
          issues: result.issues.map((issue) => issue.message),
        })
        throw new InternalServerErrorException()
      }
      data = result.value
    }
    return {
      data: JSON.stringify(data) ?? 'null',
      event: message?.event,
      id: message?.id,
      retry: message?.retry,
    }
  }

  /** The problem document for an error that ends a stream whose status is already sent. */
  const problemOf = async (error: unknown, c: Context): Promise<string> => {
    const response = deps.renderError(error, c)
    const type = response.headers.get('content-type') ?? ''
    return type.startsWith('application/problem+json') ? response.text() : PROBLEM_500
  }

  /** `writeSSE` always writes a `data:` line, which an id without an event and a ping must not have. */
  const write = (stream: SSEStreamingApi, message: Awaited<ReturnType<typeof encode>>): Promise<unknown> =>
    typeof message === 'string' ? stream.write(message) : stream.writeSSE(message)

  return async (c: Context, value: unknown): Promise<Response> => {
    if (value instanceof Response) return value
    if (!isAsyncIterable(value)) {
      throw new Error(
        `hino: ${name} has @Sse() and must return an async iterable, for example from an async generator (async *${String(route.handlerName)}).`,
      )
    }
    const iterator = value[Symbol.asyncIterator]()

    // Read before the response starts: what the handler throws before its first event is
    // still an ordinary HTTP error, and the first event is checked against the schema.
    const first = await iterator.next()
    let opening: Awaited<ReturnType<typeof encode>> | undefined
    try {
      if (!first.done) opening = await encode(first.value)
      // Before the stream counts as open: a header that cannot be set throws.
      for (const [header, headerValue] of headers) c.header(header, headerValue)
    } catch (error) {
      await streams.release(() => iterator.return?.(), c, logger)
      throw error
    }
    // Nobody would read the stream, and so nobody would end it. The first event was needed for the
    // status, which is that of a GET; the handler goes no further.
    if (c.req.method === 'HEAD') {
      streams.controllerOf(c).abort()
      await streams.release(() => iterator.return?.(), c, logger)
      c.header('content-type', 'text/event-stream')
      c.header('cache-control', 'no-cache')
      return c.body(null)
    }
    return openEventStream(c, {
      iterator,
      open: opening ? (stream) => write(stream, opening) : undefined,
      send: (stream, event) => encode(event).then((message) => write(stream, message)),
      failed: (error) => problemOf(error, c),
      ended: first.done,
      streams,
      logger,
    })
  }
}

/**
 * Has `close()` wait for an `@Sse()` route from its handler on: what it awaits before it returns the stream
 * may need what the app gives back when it closes.
 */
export const startingStream =
  (streams: Streams, handler: Handler): Handler =>
  async (c, next) => {
    const opened = streams.starting()
    try {
      return await handler(c, next)
    } finally {
      opened()
    }
  }
