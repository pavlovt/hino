import type { ExecutionResult } from 'graphql'
import type { Context } from 'hono'
import { App } from '../app.js'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import type { EventTransport } from '../events/index.js'
import { clientAddress, networkOf } from '../http/client-address.js'
import { InternalServerErrorException } from '../http/exceptions.js'
import { alreadyLogged } from '../http/logged.js'
import { renewRequest, requestSignal } from '../http/request-scope.js'
import { needsProcess } from '../on-demand.js'

type CallerId = string | number | null | undefined

export interface SubscriptionOptions {
  /** Most open streams of this endpoint in this instance. Default 1000. Over it: 503. */
  max?: number
  /**
   * Whose a stream is: the id of the caller that the guards of the endpoint or of the field found. For
   * `maxPerCaller` and `Subscriptions.disconnect()`. Where it returns nothing, the client's address is counted.
   */
  caller?: (c: Context) => CallerId | Promise<CallerId>
  /**
   * Most open streams of one caller in this instance. Default 10 for a caller that `caller` names, and 100 for
   * an address, which many people may share. A value here is for both. Over it: 429.
   */
  maxPerCaller?: number
  /**
   * Milliseconds after which a stream is cut, a little earlier for some, so that its client comes again and the
   * guards see it again. Default 3600000, an hour; `false` for none.
   */
  maxAge?: number | false
  /** Milliseconds between comment lines on a quiet stream. Default 15000. */
  heartbeat?: number
  /**
   * Carries `disconnect()` to the other instances: `redisTransport(redis, { channel: 'app:graphql' })`. Give it
   * a channel of its own. The events themselves go through `events({ transport })`.
   */
  transport?: EventTransport
}

export interface SubscriptionSettings {
  readonly max: number
  readonly caller: SubscriptionOptions['caller']
  readonly maxPerCaller: number | undefined
  readonly maxAge: number | false
  readonly heartbeat: number
  readonly transport: EventTransport | undefined
}

/** For a known caller, and for an address, as the sockets of `hinojs/ws` have it. */
const PER_CALLER = 10
const PER_ADDRESS = 100
/** The longest time of a timer: a longer one ends at once. */
const LONGEST = 2_147_483_647
/** What a message to the other instances begins with. The number changes with its form. */
const KIND = 'graphql'
const VERSION = 1

function checkNumber(value: number | undefined, name: string): void {
  if (value === undefined || (Number.isInteger(value) && value >= 1 && value <= LONGEST)) return
  throw new Error(`hinojs/graphql: ${name} is a whole number from 1 to ${LONGEST}, not ${value}.`)
}

/** The option `subscriptions`, checked and filled in. `undefined` when they are off. */
export function subscriptionSettings(
  given: boolean | SubscriptionOptions | undefined,
): SubscriptionSettings | undefined {
  if (!given) return undefined
  const { max = 1000, caller, maxPerCaller, transport } = given === true ? {} : given
  const { maxAge = 3_600_000, heartbeat = 15_000 } = given === true ? {} : given
  checkNumber(max, '`subscriptions.max`')
  checkNumber(maxPerCaller, '`subscriptions.maxPerCaller`')
  checkNumber(heartbeat, '`subscriptions.heartbeat`')
  if (maxAge !== false) checkNumber(maxAge, '`subscriptions.maxAge`')
  if (caller !== undefined && typeof caller !== 'function') {
    throw new Error('hinojs/graphql: `subscriptions.caller` is a function that says whose a stream is.')
  }
  return { max, caller, maxPerCaller, maxAge, heartbeat, transport }
}

/** The subscriptions of one app, whichever of its endpoints they are of. */
class OpenStreams {
  readonly #app: App
  /** Names this instance in what it publishes, so that it does not hear itself. */
  readonly #id = crypto.randomUUID()
  readonly #byCaller = new Map<string, Set<Place>>()
  readonly #transports = new Set<EventTransport>()
  #knowsCallers = false
  #connected = false
  #unsubscribe: Array<() => unknown> = []
  readonly #told = new Set<string>()

  constructor(app: App) {
    this.#app = app
  }

  /** At boot, for each endpoint that has subscriptions. */
  serve({ caller, transport }: SubscriptionSettings): void {
    if (caller) this.#knowsCallers = true
    if (transport) this.#transports.add(transport)
  }

  /** Of one endpoint, since each has a limit of its own. */
  count(caller: string, endpoint: Endpoint): number {
    let count = 0
    for (const place of this.#byCaller.get(caller) ?? []) if (place.endpoint === endpoint) count++
    return count
  }

  add(caller: string, place: Place): void {
    const places = this.#byCaller.get(caller)
    if (places) places.add(place)
    else this.#byCaller.set(caller, new Set([place]))
  }

  remove(caller: string, place: Place): void {
    const places = this.#byCaller.get(caller)
    if (places?.delete(place) && places.size === 0) this.#byCaller.delete(caller)
  }

  async disconnect(caller: CallerId): Promise<void> {
    if (!this.#knowsCallers) {
      throw new Error(
        'hinojs/graphql: Subscriptions.disconnect(): the app does not say whose a stream is. Give ' +
          'graphql({ subscriptions }) a `caller`.',
      )
    }
    if (caller === undefined || caller === null || caller === '') {
      throw new Error('hinojs/graphql: Subscriptions.disconnect(): the caller is missing.')
    }
    const key = `key:${caller}`
    this.#cut(key)
    const message = JSON.stringify({ hino: KIND, v: VERSION, from: this.#id, caller: key })
    try {
      await Promise.all([...this.#transports].map(async (transport) => transport.publish(message)))
    } catch (error) {
      this.#app.logger.error('A disconnect() did not reach the subscriptions of the other instances', {
        error: forLog(error),
      })
      throw alreadyLogged(new InternalServerErrorException(undefined, { cause: error }))
    }
  }

  #cut(caller: string): void {
    for (const place of [...(this.#byCaller.get(caller) ?? [])]) place.cut()
  }

  /** Every endpoint asks for it, and the first one is enough. */
  async connect(): Promise<void> {
    if (this.#connected) return
    this.#connected = true
    if (this.#knowsCallers && this.#transports.size === 0) {
      this.#app.logger.warn(
        'Subscriptions.disconnect() reaches the streams of this process alone. With more than one instance, pass ' +
          "graphql({ subscriptions: { transport: redisTransport(redis, { channel: 'app:graphql' }) } }). For one " +
          'instance, `transport: memoryTransport()` says so.',
      )
    }
    for (const transport of this.#transports) {
      this.#unsubscribe.push(
        await transport.subscribe(
          (message) => this.#hear(message),
          (error) => this.#app.logger.warn('Subscription transport error', { error: forLog(error) }),
        ),
      )
    }
  }

  connectOnDemand(): void {
    if (this.#connected) return
    this.#connected = true
    if (this.#transports.size > 0) {
      throw needsProcess(
        'graphql({ subscriptions: { transport } })',
        'Nothing there hears what another instance publishes. Leave `transport` out: `maxAge` bounds how long a ' +
          'stream stays open.',
      )
    }
    if (!this.#knowsCallers) return
    this.#app.logger.warn(
      'Subscriptions.disconnect() reaches only the streams of the instance that it is called in, and the ' +
        'platform may run many. `maxAge` bounds how long the others stay open.',
    )
  }

  async leave(): Promise<void> {
    await Promise.all(this.#unsubscribe.splice(0).map(async (unsubscribe) => unsubscribe()))
  }

  #hear(text: string): void {
    let message: Record<string, unknown> | null | undefined
    try {
      message = JSON.parse(text)
    } catch {}
    const { hino, v, event, from, caller } = message ?? {}
    // A broadcast of `events()`, which was given the same channel.
    if (hino === undefined && typeof event === 'string' && typeof from === 'string') return
    if (hino === KIND && v !== VERSION) {
      this.#warnOnce(
        'Subscription transport: an instance with another version of Hino sends messages that this one does not ' +
          'know, so a disconnect() there does not cut the streams here. This is logged once.',
      )
    } else if (hino !== KIND || typeof caller !== 'string') {
      this.#warnOnce(
        'Subscription transport: a message that is not for subscriptions was ignored. This is logged once.',
      )
    } else if (from !== this.#id) this.#cut(caller)
  }

  #warnOnce(message: string): void {
    if (this.#told.has(message)) return
    this.#told.add(message)
    this.#app.logger.warn(message)
  }
}

const OPEN = new WeakMap<App, OpenStreams>()

/** @internal */
export function openStreams(app: App): OpenStreams {
  const open = OPEN.get(app) ?? new OpenStreams(app)
  OPEN.set(app, open)
  return open
}

/**
 * Reaches the open subscriptions of the app: `inject(Subscriptions).disconnect(user.id)` where a user is
 * signed out or loses a right.
 */
@Injectable()
export class Subscriptions {
  readonly #open = openStreams(inject(App))

  /**
   * Cuts every stream of a caller, of every endpoint and on every instance. Its client comes again, and the
   * guards answer for the caller as it is now. Needs the option `caller`, and `transport` for the other instances.
   */
  disconnect(caller: string | number): Promise<void> {
    return this.#open.disconnect(caller)
  }
}

const PLACES = new WeakMap<Context, Place>()

/** The place of one subscription: what is counted, and what ends it. */
export class Place {
  readonly endpoint: Endpoint
  readonly #c: Context
  readonly #operation: string | undefined
  #caller: string | undefined
  #admitted: Promise<boolean> | undefined
  #refused = false
  #stop: (() => void) | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #left = false
  readonly #removals: Array<Promise<unknown>> = []

  constructor(endpoint: Endpoint, c: Context, operation: string | undefined) {
    this.endpoint = endpoint
    this.#c = c
    this.#operation = operation
    PLACES.set(c, this)
  }

  /** Whether the caller had too many streams. */
  get refused(): boolean {
    return this.#refused
  }

  /** Counts the stream for its caller, once. `false` when that one has too many. */
  admit(): Promise<boolean> {
    this.#admitted ??= this.#admit()
    return this.#admitted
  }

  async #admit(): Promise<boolean> {
    const { settings, open } = this.endpoint
    const caller = await this.endpoint.callerOf(this.#c)
    const limit = settings.maxPerCaller ?? (caller.startsWith('key:') ? PER_CALLER : PER_ADDRESS)
    if (open.count(caller, this.endpoint) >= limit) {
      this.#refused = true
      return false
    }
    // The client may have left while `caller` was asked.
    if (!this.#left) {
      this.#caller = caller
      open.add(caller, this)
    }
    return true
  }

  /** `stop` ends the stream at once, also while the client does not read. */
  opened(stop: () => void): void {
    this.#stop = stop
    // It was cut while it was opened.
    if (requestSignal(this.#c).aborted) stop()
    const { maxAge } = this.endpoint.settings
    if (maxAge === false) return
    // Streams that were opened together do not all come back together.
    this.#timer = setTimeout(() => this.cut(), maxAge * (0.9 + 0.1 * Math.random()))
    this.#timer.unref?.()
  }

  /** Ends the stream without `complete`, so that its client comes again. */
  cut(): void {
    this.endpoint.abort(this.#c)
    this.#stop?.()
  }

  overflow(): void {
    this.endpoint.app.logger
      .forRequest(this.#c)
      .warn('A GraphQL subscription was cut: its client reads too slowly', {
        operation: this.#operation ?? null,
      })
    this.cut()
  }

  /** What removes a listener has failed, so the listener may stay: nobody else would say so. */
  notRemoved(error: unknown): void {
    this.endpoint.app.logger.forRequest(this.#c).error('feed() could not remove its listener', {
      operation: this.#operation ?? null,
      error: forLog(error),
    })
  }

  /** A `feed()` removes its listener, which may use what belongs to the request. */
  removing(removal: Promise<unknown>): void {
    this.#removals.push(removal)
  }

  /** Gives the place back, and settles when the source has finished. `Streams.release` bounds the wait. */
  async finish(source: AsyncIterator<unknown> | undefined): Promise<void> {
    // Before the source is told: one that waits for its next event ends by the signal.
    this.leave()
    try {
      await source?.return?.()
    } finally {
      // A generator that was not reading its feed does not wait for it.
      await Promise.all(this.#removals)
    }
  }

  /** Gives the place back, and tells whatever still listens for the stream that it is over. */
  leave(): void {
    if (this.#left) return
    this.#left = true
    clearTimeout(this.#timer)
    this.endpoint.abort(this.#c)
    this.endpoint.left()
    if (this.#caller !== undefined) this.endpoint.open.remove(this.#caller, this)
  }
}

/** The subscriptions of one endpoint. */
export class Endpoint {
  readonly app: App
  readonly settings: SubscriptionSettings
  readonly open: OpenStreams
  #taken = 0

  constructor(app: App, settings: SubscriptionSettings) {
    this.app = app
    this.settings = settings
    this.open = openStreams(app)
    this.open.serve(settings)
  }

  /** `undefined` when the endpoint is full. */
  take(c: Context, operation: string | undefined): Place | undefined {
    if (this.#taken >= this.settings.max) return undefined
    this.#taken++
    return new Place(this, c, operation)
  }

  left(): void {
    this.#taken--
  }

  abort(c: Context): void {
    this.app._streams.controllerOf(c).abort()
  }

  /** With a word in front, so that no user id is ever another client's address. */
  async callerOf(c: Context): Promise<string> {
    const id = await this.settings.caller?.(c)
    if (id !== undefined && id !== null && id !== '') return `key:${id}`
    const address = clientAddress(c)
    return address === undefined ? 'unknown' : `address:${networkOf(address)}`
  }
}

/** A comment: it brings the headers to the client, and keeps a proxy from closing a quiet stream. */
export const COMMENT = ':\n\n'
export const COMPLETE = 'event: complete\ndata:\n\n'
export const nextEvent = (result: unknown): string => `event: next\ndata: ${JSON.stringify(result)}\n\n`

type Step = { result: IteratorResult<ExecutionResult> } | { error: unknown }
const DONE = { value: undefined, done: true } as const

/**
 * The text of a stream, from what GraphQL's `subscribe()` gave. An object and not an async generator, whose
 * `return()` would wait for the event that the source is waiting for.
 */
export function streamText(
  source: AsyncIterator<ExecutionResult>,
  c: Context,
  place: Place,
  heartbeat: number,
  /** The result as the client gets it. */
  shown: (result: ExecutionResult) => unknown,
  /** The result that tells the client what the source threw. */
  failed: (error: unknown) => unknown,
): AsyncIterator<string> {
  const signal = requestSignal(c)
  let asked = false
  let step: Step | undefined
  let wake: (() => void) | undefined
  let ended = false

  const arrived = (what: Step) => {
    step = what
    wake?.()
  }
  // Its answer is kept here: a waiter for each comment would stay with it as long as the source is quiet.
  const ask = () => {
    asked = true
    renewRequest(c)
    source.next().then(
      (result) => arrived({ result }),
      (error) => arrived({ error }),
    )
  }
  const end = (text: string): IteratorResult<string> => {
    ended = true
    return { value: text, done: false }
  }
  signal.addEventListener('abort', () => wake?.(), { once: true })

  return {
    async next() {
      if (ended || signal.aborted) return DONE
      if (!asked) ask()
      if (!step) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await new Promise<void>((resolve) => {
          wake = resolve
          timer = setTimeout(resolve, heartbeat)
          timer.unref?.()
        })
        clearTimeout(timer)
      }
      // First: a source ends when it hears the signal, and that is no end that the client should take for one.
      if (signal.aborted) return DONE
      if (!step) return { value: COMMENT, done: false }
      const taken = step
      step = undefined
      asked = false
      if ('error' in taken) return end(nextEvent(failed(taken.error)) + COMPLETE)
      if (taken.result.done) return end(COMPLETE)
      try {
        return { value: nextEvent(shown(taken.result.value)), done: false }
      } catch (error) {
        // A scalar gave what JSON cannot say.
        return end(nextEvent(failed(error)) + COMPLETE)
      }
    },
    async return() {
      await place.finish(source)
      return DONE
    },
  }
}

/**
 * Aborts when the stream of this request ends: the client left, the app closes, `maxAge`, or
 * `Subscriptions.disconnect()`. For a method that polls, or that waits for something that takes a signal.
 */
export function signalOf(c: Context): AbortSignal {
  return requestSignal(c)
}

/**
 * An async iterable of what a listener hears, for a method of a subscription. `listen` is called at once, with
 * `push`, and returns what removes the listener: `feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))`.
 * It ends, and removes the listener, when the stream does. `buffer` is how many events may wait for a client
 * that reads slowly, 100 by default; with more, the stream is cut.
 */
export function feed<T>(
  c: Context,
  listen: (push: (event: T) => void) => () => unknown,
  options: { buffer?: number } = {},
): AsyncIterableIterator<T> {
  const { buffer = 100 } = options
  checkNumber(buffer, 'the `buffer` of feed()')
  const place = PLACES.get(c)
  if (!place) {
    throw new Error('hinojs/graphql: feed() is for a method of a subscription, and this request is none.')
  }
  const signal = requestSignal(c)
  const waiting: T[] = []
  const asking: Array<(result: IteratorResult<T>) => void> = []
  let over = signal.aborted
  let remove: (() => unknown) | undefined

  const removed = () => {
    const removing = remove
    remove = undefined
    try {
      place.removing(Promise.resolve(removing?.()).catch((error) => place.notRemoved(error)))
    } catch (error) {
      place.notRemoved(error)
    }
  }
  const end = () => {
    if (over) return
    over = true
    signal.removeEventListener('abort', end)
    waiting.length = 0
    for (const answer of asking.splice(0)) answer(DONE)
    removed()
  }
  const push = (event: T) => {
    if (over) return
    const answer = asking.shift()
    if (answer) answer({ value: event, done: false })
    else if (waiting.length < buffer) waiting.push(event)
    else {
      end()
      place.overflow()
    }
  }

  if (!over) {
    signal.addEventListener('abort', end, { once: true })
    try {
      remove = listen(push)
    } catch (error) {
      end()
      throw error
    }
    // `listen` may push what it has already, and with too much of it the feed is over before it is there.
    if (over) removed()
  }

  return {
    [Symbol.asyncIterator]() {
      return this
    },
    next() {
      if (waiting.length > 0) return Promise.resolve({ value: waiting.shift()!, done: false })
      if (over) return Promise.resolve(DONE)
      return new Promise((resolve) => asking.push(resolve))
    },
    return() {
      end()
      return Promise.resolve(DONE)
    },
  }
}
