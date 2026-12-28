import { randomUUID } from 'node:crypto'
import { invocation, onePerInvocation } from '../background.js'
import type { Jsonify } from '../client/index.js'
import { providedBy } from '../di/decorators.js'
import { forLog } from '../error-for-log.js'
import { createEvent, type EventBus } from '../events/index.js'
import type { Logger } from '../logger.js'
import { Probe } from '../resilience/circuit.js'
import type { CacheStore } from './store.js'

export interface EntryOptions {
  /** How long the entry lives, in milliseconds from when it is stored. */
  ttl: number
  /** Names under which `deleteTags` drops the entry, together with others. */
  tags?: readonly string[]
}

/** What comes back of a value: it has been through JSON, so a `Date` is a string. */
export type Cached<T> = 0 extends 1 & T ? T : Jsonify<T>

/** How long a store or a transport may take, so that one that is down does not hold every caller. */
const WAIT = 1_000
/** How long a store that did not answer is not read from, so that not every caller waits for it. */
const STORE_REST = 2_000
/** The least time between two log lines about a store that fails. */
const LOG_EVERY = 60_000

/** What an instance tells the others that it has changed. */
interface Change {
  from: string
  keys?: readonly string[]
  tags?: readonly string[]
}

const CHANGED = createEvent<Change>('hino.cache.changed')

/** A load that is running, which callers of the same key wait for. */
interface Flight {
  readonly key: string
  readonly tags: readonly string[]
  /** Something was changed while it ran: what it loads may be old, and is not stored. */
  stale: boolean
}

/** So many loads are marked by a change, at most, where a request can be ended in the middle of its own. */
const MOST_LOADING = 1_000

function checkOptions(key: string, { ttl, tags = [] }: EntryOptions): [number, string[]] {
  if (!Number.isSafeInteger(ttl) || ttl < 1) {
    throw new Error(
      `hino: Cache: the \`ttl\` of "${key}" is ${ttl}. It is the entry's lifetime in milliseconds, whole and at least 1.`,
    )
  }
  return [ttl, [...tags]]
}

/** A value as the text that is stored. `undefined` is not stored. */
function encode(key: string, value: unknown): string | undefined {
  const json = JSON.stringify(value)
  if (json === undefined && value !== undefined) {
    throw new Error(`hino: Cache: the value of "${key}" is a ${typeof value}, which JSON cannot hold.`)
  }
  return json
}

/** What `work` returns, or what `late` makes when nothing has come in `WAIT` milliseconds. */
async function within<T>(work: () => T | PromiseLike<T>, late: (after: string) => Error): Promise<T> {
  const answer = work()
  if (typeof (answer as PromiseLike<T> | undefined)?.then !== 'function') return answer as T
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(late(`in ${WAIT} ms`)), WAIT)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Each caller parses the text for itself, so no two of them hold the same object.
const decode = (json: string | undefined): any => (json === undefined ? undefined : JSON.parse(json))

/**
 * Keeps what is costly to make, each entry with a lifetime. Inject it: `inject(Cache)`, in an
 * app with the `cache()` plugin. A value is stored as JSON and every caller gets a copy.
 * `null` is stored like any value; `undefined` is never stored, so it always means "not there".
 */
export class Cache {
  readonly #store: CacheStore
  readonly #logger: Logger
  /**
   * The loads that callers wait for, by key. For each invocation its own where there are such: Cloudflare
   * may end a request in the middle of its load, and whoever waited for that would wait for ever.
   */
  readonly #flights = onePerInvocation(
    () => new Map<string, { flight: Flight; json: Promise<string | undefined> }>(),
  )
  /**
   * All that run, for a change makes them old whoever began them. Not their promises: a load that was ended
   * together with its request never leaves this set by itself.
   */
  readonly #loading = new Set<Flight>()
  /** Names this instance in what it broadcasts. */
  readonly #id = randomUUID()
  #bus: EventBus | undefined
  /** Until when a store that did not answer is not read from, by a clock that nobody sets back. */
  #restsUntil = 0
  /** Whether a caller is trying a store that has rested. The others do not wait for it. */
  readonly #probe = new Probe(WAIT)
  #loggedAt = 0
  #failures = 0

  /** @internal The `cache()` plugin makes it. */
  constructor(store: CacheStore, logger: Logger) {
    this.#store = store
    this.#logger = logger
  }

  /**
   * The value of `key`, or `undefined` when there is none. A store that fails is logged and
   * answers as if it had none.
   */
  async get<T = unknown>(key: string): Promise<Cached<T> | undefined> {
    return decode(await this.#read(() => this.#store.get(key)))
  }

  /**
   * Stores `value` under `key`, in place of what is there; `undefined` deletes the key. It says
   * that the value has changed: with `events()` the other instances drop what they have. To
   * fill the cache with what was read, use `getOrSet`, not `get` and then this. Rejects when
   * the store fails: the old value may still be there.
   */
  async set(key: string, value: unknown, options: EntryOptions): Promise<void> {
    const [ttl, tags] = checkOptions(key, options)
    const json = encode(key, value)
    if (json === undefined) return this.delete(key)
    this.#abandon([key])
    await this.#write(() => this.#store.set(key, json, ttl, tags))
    await this.#tell({ keys: [key] })
  }

  /** Removes the entry of `key`. Rejects when the store fails: the entry may still be there. */
  async delete(key: string): Promise<void> {
    this.#abandon([key])
    await this.#write(() => this.#store.delete(key))
    await this.#tell({ keys: [key] })
  }

  /**
   * Removes every entry that has one of the tags. Call it after the write that made them old
   * is committed. Rejects when the store fails: the entries may still be there.
   */
  async deleteTags(...tags: string[]): Promise<void> {
    this.#abandon([], tags)
    await this.#write(() => this.#store.deleteTags(tags))
    await this.#tell({ tags })
  }

  /**
   * The value of `key`, and when there is none, what `load` returns, which is then stored.
   * Callers that ask for the same key while it loads wait for that one load. When `load`
   * throws, they all get the error and nothing is stored. When the store fails, `load` still
   * runs and answers. A value that was deleted while it loaded is not stored.
   *
   * On Cloudflare Workers only the callers of one request share a load, for a request can be ended
   * in the middle of its own: requests at the same time each load a value that is not there yet.
   */
  async getOrSet<T>(key: string, load: () => T | PromiseLike<T>, options: EntryOptions): Promise<Cached<T>> {
    const [ttl, tags] = checkOptions(key, options)
    const flights = this.#flights.get()
    let running = flights.get(key)
    // One that a change has made old takes no more callers.
    if (!running || running.flight.stale) {
      const flight: Flight = { key, tags, stale: false }
      const json = this.#load(key, load, ttl, flight).finally(() => {
        // A change may have put another load in its place.
        if (flights.get(key) === started) flights.delete(key)
        this.#loading.delete(flight)
      })
      // In the map before anything is waited for, so that the next caller finds it.
      const started = { flight, json }
      flights.set(key, started)
      this.#loading.add(flight)
      // The oldest goes. The claim in the store keeps its value out after a change all the same.
      if (this.#loading.size > MOST_LOADING && invocation()) {
        for (const oldest of this.#loading) {
          this.#loading.delete(oldest)
          break
        }
      }
      running = started
    }
    return decode(await running.json)
  }

  /** @internal Hears what the other instances change, and tells them what this one does. */
  _connect(bus: EventBus): void {
    this.#bus = bus
    bus.on(CHANGED, async ({ from, keys = [], tags = [] }) => {
      // A broadcast is heard here too.
      if (from === this.#id) return
      this.#abandon(keys, tags)
      // What a shared store holds is already right, and may be newer than the change.
      if (this.#store.shared) return
      for (const key of keys) await this.#store.delete(key)
      if (tags.length > 0) await this.#store.deleteTags(tags)
    })
  }

  async #load(key: string, load: () => unknown, ttl: number, flight: Flight): Promise<string | undefined> {
    const found = await this.#read(() => this.#store.get(key))
    if (found !== undefined) return found
    // Before the load: what is deleted from here on must keep the loaded value out. After a change
    // there is nothing to claim: the change could not make that claim worthless any more.
    const fill = flight.stale ? undefined : await this.#read(() => this.#store.claim(key, ttl, flight.tags))
    let json: string | undefined
    try {
      json = encode(key, await load())
    } finally {
      // The claim refuses a stale value by itself, unless the change failed in the store. A stale
      // load does not give its claim back either: a newer load may hold the same one.
      if (fill && !flight.stale) {
        try {
          await this.#bounded(() => fill(json))
        } catch (error) {
          this.#report(error)
        }
      }
    }
    return json
  }

  /** Marks the loads that a change has made old, which take no more callers. */
  #abandon(keys: readonly string[], tags: readonly string[] = []): void {
    for (const flight of this.#loading) {
      if (!keys.includes(flight.key) && !flight.tags.some((tag) => tags.includes(tag))) continue
      flight.stale = true
      this.#loading.delete(flight)
    }
  }

  // A transport that is slow says nothing about the store, which is not left to rest for it.
  async #tell(change: Omit<Change, 'from'>): Promise<void> {
    const bus = this.#bus
    if (!bus) return
    await within(
      () => bus.broadcast(CHANGED, { from: this.#id, ...change }),
      (after) => new Error(`The events transport did not publish the cache's change ${after}`),
    )
  }

  /** Asks the store for what a caller can do without: `undefined` when it fails. */
  async #read<T>(ask: () => T | PromiseLike<T>): Promise<T | undefined> {
    const until = this.#restsUntil
    if (until > 0 && (this.#probe.runs || performance.now() < until)) return undefined
    const end = until > 0 ? this.#probe.begin() : undefined
    try {
      return await this.#bounded(ask)
    } catch (error) {
      this.#report(error)
      return undefined
    } finally {
      if (until > 0) {
        end?.()
        // It has answered, if only with an error: unless it was left to rest again.
        if (this.#restsUntil === until) this.#restsUntil = 0
      }
    }
  }

  /** Changes the store. What fails here reaches the caller, who would else believe it done. */
  async #write(change: () => unknown): Promise<void> {
    await this.#bounded(change)
  }

  /** A call of the store, within its time limit. A store that gives no answer is left to rest. */
  #bounded<T>(call: () => T | PromiseLike<T>): Promise<T> {
    return within(call, (after) => {
      this.#restsUntil = performance.now() + STORE_REST
      return new Error(`The cache store did not answer ${after}`)
    })
  }

  #report(error: unknown): void {
    this.#failures++
    const now = Date.now()
    if (now - this.#loggedAt < LOG_EVERY) return
    this.#logger.error('The cache store failed: values are loaded without it', {
      error: forLog(error),
      failures: this.#failures,
    })
    this.#loggedAt = now
    this.#failures = 0
  }
}
providedBy(Cache, 'cache', 'hinojs/cache')
