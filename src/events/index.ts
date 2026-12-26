import { randomUUID } from 'node:crypto'
import type { App, Plugin } from '../app.js'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'
import type { AroundWork } from '../work.js'

/** A named event with a typed payload: `const UserCreated = createEvent<{ id: number }>('user.created')`. */
export class EventType<T = unknown> {
  declare readonly __payload?: T

  constructor(readonly name: string) {}
}

export function createEvent<T = void>(name: string): EventType<T> {
  return new EventType<T>(name)
}

/** What a listener gets after the payload, for an event that came through the outbox. */
export interface EventMessage {
  /**
   * The event's own id. An event of the outbox may come more than once, each time with the same
   * id. Two events never share one.
   */
  readonly id: string
}

type Listener = (payload: any, message?: EventMessage) => unknown
const nameOf = (event: string | EventType<any>) => (typeof event === 'string' ? event : event.name)

const LISTENERS = createMetaKey<string[]>('events.listeners')

/**
 * Calls the method when the event is emitted. With an `EventType`, the payload type is checked.
 * When the event came through the outbox, the method gets a second argument:
 * `(payload, message?: EventMessage)`.
 */
export function OnEvent<T>(
  event: EventType<T>,
): <This, V extends (this: This, payload: T) => unknown>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void
export function OnEvent(
  event: string,
): <This, V extends (this: This, payload: any) => unknown>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void
export function OnEvent(event: string | EventType<any>) {
  return (_value: any, context: ClassMethodDecoratorContext<any, any>): void =>
    updateMemberMeta(context as MemberContext, LISTENERS, (current = []) => [nameOf(event), ...current])
}

/**
 * Carries the events of `EventBus.broadcast` from one instance of the app to the others.
 * A message is a string that the bus makes and reads; the transport only moves it.
 */
export interface EventTransport {
  /** Sends the message to every subscriber. Whether the sender gets it too does not matter. */
  publish(message: string): void | Promise<void>
  /**
   * Calls `receive` for each published message, until the returned function is called.
   * `onError` is for what goes wrong with the connection afterwards: the bus logs it.
   */
  subscribe(
    receive: (message: string) => void,
    onError?: (error: unknown) => void,
  ): (() => unknown) | Promise<() => unknown>
}

/**
 * A transport in the memory of this process: what a test of two apps shares.
 * Two processes do not share it: for those, use `redisTransport`.
 */
export function memoryTransport(): EventTransport {
  const receivers = new Set<(message: string) => void>()
  return {
    publish(message) {
      for (const receive of [...receivers]) receive(message)
    },
    subscribe(receive) {
      receivers.add(receive)
      return () => receivers.delete(receive)
    },
  }
}

/** The part of a Redis client that `redisTransport` uses. An ioredis instance fits. */
export interface RedisPubSubClient {
  publish(channel: string, message: string): Promise<unknown>
  /** A second connection with the same options: one that subscribes can do nothing else. */
  duplicate(): {
    subscribe(channel: string): Promise<unknown>
    on(event: 'message', listener: (channel: string, message: string) => void): unknown
    on(event: 'error', listener: (error: unknown) => void): unknown
    quit(): Promise<unknown>
  }
}

/**
 * A transport over Redis pub/sub, for instances on more than one machine:
 * `events({ transport: redisTransport(redis) })`, with the ioredis instance the app already
 * has. It opens one more connection, to subscribe, and closes that one when the app closes.
 * `channel` is the Redis channel; default `hino:events`. Two apps on one Redis need two channels.
 */
export function redisTransport(redis: RedisPubSubClient, options: { channel?: string } = {}): EventTransport {
  const channel = options.channel ?? 'hino:events'
  return {
    publish: async (message) => void (await redis.publish(channel, message)),
    async subscribe(receive, onError) {
      const subscriber = redis.duplicate()
      // ioredis reconnects and subscribes again by itself; without a listener an 'error' event
      // would crash the process. While the connection is down this instance hears no
      // broadcast, so the error is passed on to be logged.
      subscriber.on('error', (error) => onError?.(error))
      subscriber.on('message', (from, message) => {
        if (from === channel) receive(message)
      })
      try {
        await subscriber.subscribe(channel)
      } catch (error) {
        // The connection is this function's own: nobody else would close it.
        await subscriber.quit().catch(() => {})
        throw error
      }
      return () => subscriber.quit()
    },
  }
}

/** Events between providers. Inject it and call `emit`, or `broadcast` for every instance. */
export class EventBus {
  readonly #listeners = new Map<string, Set<Listener>>()
  readonly #active = new Set<Promise<unknown>>()
  /** Names this instance in what it publishes, so that it does not hear its own broadcast twice. */
  readonly #id = randomUUID()
  #logger: Logger | undefined
  #around: AroundWork | undefined
  #transport: EventTransport | undefined
  #unsubscribe: (() => unknown) | undefined

  /** Adds a listener and returns a function that removes it. It is called as with {@link OnEvent}. */
  on<T>(event: EventType<T>, listener: (payload: T, message?: EventMessage) => unknown): () => void
  on<T>(event: EventType<T>, listener: (payload: T) => unknown): () => void
  on(event: string, listener: Listener): () => void
  on(event: string | EventType<any>, listener: Listener): () => void {
    const name = nameOf(event)
    let listeners = this.#listeners.get(name)
    if (!listeners) {
      listeners = new Set()
      this.#listeners.set(name, listeners)
    }
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  /**
   * Calls every listener in this process and resolves when all have finished. A listener
   * that throws is logged and does not affect the others or the emitter. Do not await it if
   * the caller should not wait for the listeners.
   */
  emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>
  emit(event: string, payload?: unknown): Promise<void>
  emit(event: string | EventType<any>, payload?: unknown): Promise<void> {
    return this.#emit(nameOf(event), payload, false)
  }

  /** @internal Whether a listener in this process would hear the event. */
  _hears(name: string): boolean {
    return (this.#listeners.get(name)?.size ?? 0) > 0
  }

  /** @internal `emit` for the outbox: not a part of the code that runs now, and with an id. */
  _deliver(
    name: string,
    payload: unknown,
    message: EventMessage,
    headers?: Record<string, string>,
  ): Promise<void> {
    return this.#emit(name, payload, true, message, headers)
  }

  #emit(
    name: string,
    payload: unknown,
    detached: boolean,
    message?: EventMessage,
    headers?: Record<string, string>,
  ): Promise<void> {
    const listeners = this.#listeners.get(name)
    if (!listeners || listeners.size === 0) return Promise.resolve()
    const run = Promise.all(
      [...listeners].map((listener) => {
        const call = async () => {
          try {
            await (message ? listener(payload, message) : listener(payload))
          } catch (error) {
            this.#logger?.error('Event listener failed', { event: name, error: forLog(error) })
            throw error
          }
        }
        const run = this.#around
          ? this.#around(
              {
                kind: 'event.listener',
                name,
                detached,
                ...(headers ? { headers } : {}),
                details: { listener: listener.name },
              },
              call,
            )
          : call()
        // Logged above. It is thrown on only for what runs around the listener.
        return run.catch(() => {})
      }),
    ).then(() => undefined)
    this.#active.add(run)
    return run.finally(() => this.#active.delete(run))
  }

  /**
   * `emit`, and the same event in every other instance of the app, through the transport
   * given to `events({ transport })`. For what each instance must do for itself: drop a cache
   * entry, write to its own open streams. Every instance runs every listener, so work that
   * must happen once belongs in a queue. The payload travels as JSON. Resolves when this
   * instance's listeners have finished and the event is published; rejects when it could
   * not be published. Without a transport it is `emit`.
   */
  broadcast<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>
  broadcast(event: string, payload?: unknown): Promise<void>
  async broadcast(event: string | EventType<any>, payload?: unknown): Promise<void> {
    const name = nameOf(event)
    const local = this.emit(name, payload)
    if (!this.#transport) return local
    const published = this._publish(name, payload)
    // The local listeners are waited for also when publishing fails.
    await Promise.all([local, published.catch(() => undefined)])
    await published
  }

  /** @internal Sends the event to the other instances, and not to the listeners here. */
  async _publish(name: string, payload: unknown, message?: EventMessage): Promise<void> {
    await this.#transport?.publish(JSON.stringify({ from: this.#id, event: name, payload, id: message?.id }))
  }

  /** @internal Starts to listen for what the other instances broadcast. */
  async _connect(): Promise<void> {
    const onError = (error: unknown) => this.#logger?.warn('Event transport error', { error: forLog(error) })
    this.#unsubscribe = await this.#transport?.subscribe((message) => {
      let parsed: { from?: unknown; event?: unknown; payload?: unknown; id?: unknown }
      try {
        parsed = JSON.parse(message)
      } catch {
        parsed = {}
      }
      if (typeof parsed?.event !== 'string') {
        this.#logger?.warn('Event transport: a message that is not an event was ignored')
        return
      }
      // Its own broadcast: the listeners here ran when it was made.
      if (parsed.from === this.#id) return
      const about = typeof parsed.id === 'string' ? { id: parsed.id } : undefined
      void this.#emit(parsed.event, parsed.payload, true, about)
    }, onError)
  }

  /** @internal */
  _collect(app: App, transport?: EventTransport): void {
    this.#logger = app.logger
    this.#around = app._aroundWork
    // From here on a broadcast is published, also one made in a bootstrap hook.
    this.#transport = transport
    app.collects((cls) => (getMembersWith(cls, LISTENERS).length > 0 ? 'listeners (@OnEvent)' : undefined))
    for (const instance of app.instances()) {
      if (typeof instance !== 'object' || instance === null) continue
      const cls = instance.constructor as Class
      for (const [member, events] of getMembersWith(cls, LISTENERS)) {
        const method = (instance as Record<string | symbol, Listener>)[member]!
        for (const event of events) {
          const listener: Listener = (...heard) => method.apply(instance, heard)
          // Its name is what `aroundWork` is told of a listener.
          Object.defineProperty(listener, 'name', { value: `${cls.name}.${String(member)}` })
          this.on(event, listener)
        }
      }
    }
  }

  /** @internal Stops hearing the other instances, then waits for listeners that are still running. */
  async _drain(): Promise<void> {
    const unsubscribe = this.#unsubscribe
    this.#unsubscribe = undefined
    try {
      await unsubscribe?.()
    } finally {
      await Promise.all([...this.#active])
    }
  }
}

export interface EventsOptions {
  /**
   * Carries `broadcast` to the other instances of the app: `redisTransport(redis)`.
   * Without it, `broadcast` reaches this process only.
   */
  transport?: EventTransport
}

/**
 * Enables `EventBus` and `@OnEvent`: `createApp({ plugins: [events()] })`.
 * On close, listeners that are still running are awaited.
 */
export function events(options: EventsOptions = {}): Plugin {
  const { transport } = options
  // The bus belongs to the app, not to this object: the same `events()` may be given to a
  // second app, as a shared `plugins` array of tests does.
  const buses = new WeakMap<App, EventBus>()
  return {
    name: 'events',
    providers: [{ provide: EventBus, useFactory: () => new EventBus() }],
    setup(app) {
      const bus = app.get(EventBus)
      buses.set(app, bus)
      bus._collect(app, transport)
    },
    start: (app) => buses.get(app)?._connect(),
    stop: (app) => buses.get(app)?._drain(),
  }
}
