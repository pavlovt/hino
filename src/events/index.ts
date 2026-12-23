import type { App, Plugin } from '../app.js'
import type { Logger } from '../logger.js'
import {
  type Class,
  createMetaKey,
  getMembersWith,
  type MemberContext,
  updateMemberMeta,
} from '../metadata.js'

/** A named event with a typed payload: `const UserCreated = createEvent<{ id: number }>('user.created')`. */
export class EventType<T = unknown> {
  declare readonly __payload?: T

  constructor(readonly name: string) {}
}

export function createEvent<T = void>(name: string): EventType<T> {
  return new EventType<T>(name)
}

type Listener = (payload: any) => unknown
const nameOf = (event: string | EventType<any>) => (typeof event === 'string' ? event : event.name)

const LISTENERS = createMetaKey<string[]>('events.listeners')

/** Calls the method when the event is emitted. With an `EventType`, the payload type is checked. */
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

/** In-process events between providers. Inject it and call `emit`. */
export class EventBus {
  readonly #listeners = new Map<string, Set<Listener>>()
  readonly #active = new Set<Promise<unknown>>()
  #logger: Logger | undefined

  /** Adds a listener and returns a function that removes it. */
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
   * Calls every listener and resolves when all have finished. A listener that throws is
   * logged and does not affect the others or the emitter. Do not await it if the caller
   * should not wait for the listeners.
   */
  emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>
  emit(event: string, payload?: unknown): Promise<void>
  emit(event: string | EventType<any>, payload?: unknown): Promise<void> {
    const name = nameOf(event)
    const listeners = this.#listeners.get(name)
    if (!listeners || listeners.size === 0) return Promise.resolve()
    const run = Promise.all(
      [...listeners].map(async (listener) => {
        try {
          await listener(payload)
        } catch (error) {
          this.#logger?.error('Event listener failed', { event: name, error })
        }
      }),
    ).then(() => undefined)
    this.#active.add(run)
    return run.finally(() => this.#active.delete(run))
  }

  /** @internal */
  _collect(app: App): void {
    this.#logger = app.logger
    for (const instance of app.instances()) {
      if (typeof instance !== 'object' || instance === null) continue
      for (const [member, events] of getMembersWith(instance.constructor as Class, LISTENERS)) {
        const method = (instance as Record<string | symbol, Listener>)[member]!
        for (const event of events) this.on(event, (payload) => method.call(instance, payload))
      }
    }
  }

  /** @internal Waits for listeners that are still running. */
  async _drain(): Promise<void> {
    await Promise.all([...this.#active])
  }
}

/**
 * Enables `EventBus` and `@OnEvent`: `createApp({ plugins: [events()] })`.
 * On close, listeners that are still running are awaited.
 */
export function events(): Plugin {
  const bus = new EventBus()
  return {
    name: 'events',
    providers: [{ provide: EventBus, useValue: bus }],
    setup: (app) => bus._collect(app),
    stop: () => bus._drain(),
  }
}
