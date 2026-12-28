import type { Context } from 'hono'
import { CONTEXT } from '../di/container.js'
import { Injectable } from '../di/decorators.js'
import { creatingScope, inject, keepInjectionContext } from '../di/inject.js'
import { Scope } from '../di/tokens.js'
import { forLog } from '../error-for-log.js'
import { type OnRequestEnd, onRenew } from '../http/request-scope.js'
import { Logger } from '../logger.js'
import type { Class } from '../metadata.js'

/** A key that was asked for, and what its callers wait for. */
interface Read<K, V> {
  key: K
  row: Promise<V | undefined>
  resolve: (row: V | undefined) => void
  reject: (reason: unknown) => void
}

/**
 * Taken when the module loads, so that a test with fake timers does not stop every loader.
 * `process.nextTick` would be too early on Cloudflare Workers, where it is a microtask.
 */
const immediate = typeof setImmediate === 'function' ? setImmediate : undefined

/** Calls `run` when all that can go on without waiting for something outside has gone on. */
function soon(run: () => void): void {
  if (immediate) immediate(run)
  else setTimeout(run, 0)
}

/** Whoever awaits it still gets the error. A caller that is not there yet, or left, must not end the process. */
function handled<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}

/**
 * Ends the loaders of a request. It is an object of its own, and not a hook of `Loader`, so that a
 * subclass can have an `onRequestEnd` without `super`. Made before them, it is called after them.
 */
@Injectable({ scope: Scope.REQUEST })
class LoaderEnd implements OnRequestEnd {
  readonly #ends: Array<() => void> = []

  add(end: () => void): void {
    this.#ends.push(end)
  }

  onRequestEnd(): void {
    for (const end of this.#ends) end()
  }
}

/**
 * Reads many rows at once for callers that each ask for one. Extend it, write `load()`, and
 * decorate the class with `@Injectable({ scope: Scope.REQUEST })`: each request has a loader
 * of its own, so a row that one user may see is not kept for the next.
 */
export abstract class Loader<K, V> {
  readonly #reads = new Map<K, Read<K, V>>()
  /** Those of `#reads` that `load()` has not been asked for yet. */
  readonly #waiting = new Map<K, Read<K, V>>()
  readonly #c: Context
  readonly #logger: Logger
  #ended = false

  /**
   * Largest number of keys for one call of `load()`. More are split over several calls, which
   * run at the same time.
   */
  protected maxBatch = 1000

  constructor() {
    if (creatingScope() === Scope.TRANSIENT) {
      throw new Error(
        `hino: the loader ${new.target.name} is transient, so everyone who injects it has another one and ` +
          'nothing is collected. Give it `@Injectable({ scope: Scope.REQUEST })`.',
      )
    }
    // First, for its check: the container refuses it to a singleton, and names the class.
    this.#c = inject(CONTEXT)
    this.#logger = inject(Logger)
    inject(LoaderEnd).add(() => this.#end())
    // A subscription of GraphQL is one request for as long as it is open.
    onRenew(this.#c, () => this.clear())
  }

  /**
   * Reads the rows of all keys that were asked for, each key once. Returns a map from the key to its
   * row. A key that is not in the map has no row, and an `Error` as the row fails that key alone.
   */
  protected abstract load(keys: readonly K[]): Promise<ReadonlyMap<K, V | Error>> | ReadonlyMap<K, V | Error>

  /** The row of a key, or `undefined` when there is none. The same key is read once for each request. */
  get(key: K): Promise<V | undefined> {
    if (this.#ended) return handled(Promise.reject(this.#over()))
    const known = this.#reads.get(key)
    if (known) return known.row

    let resolve!: Read<K, V>['resolve']
    let reject!: Read<K, V>['reject']
    const row = handled(
      new Promise<V | undefined>((yes, no) => {
        resolve = yes
        reject = no
      }),
    )
    const read: Read<K, V> = { key, row, resolve, reject }
    this.#reads.set(key, read)
    this.#waiting.set(key, read)
    if (this.#waiting.size === 1) soon(() => this.#send())
    return row
  }

  /** The rows of several keys, in the order of the keys. It fails when one of them does. */
  getMany(keys: readonly K[]): Promise<Array<V | undefined>> {
    return handled(Promise.all(keys.map((key) => this.get(key))))
  }

  /** Forgets the row of a key, or every row, so that the next `get()` reads it again: call it after a write. */
  clear(key?: K): void {
    for (const known of key === undefined ? [...this.#reads.keys()] : [key]) {
      // One that still waits is read after this anyway.
      if (!this.#waiting.has(known)) this.#reads.delete(known)
    }
  }

  #end(): void {
    this.#ended = true
    for (const read of this.#waiting.values()) read.reject(this.#over())
    this.#waiting.clear()
    this.#reads.clear()
  }

  #over(): Error {
    return new Error(
      `hino: ${this.constructor.name} was asked for a row after its request had ended. Await what get() ` +
        'returns before the handler returns.',
    )
  }

  #send(): void {
    const reads = [...this.#waiting.values()]
    this.#waiting.clear()
    const size = this.maxBatch
    if (!(size >= 1) || (size !== Number.POSITIVE_INFINITY && !Number.isInteger(size))) {
      const what = size >= 1 ? 'a whole number' : '1 or more'
      this.#fail(reads, new Error(`hino: maxBatch of ${this.constructor.name} must be ${what}, not ${size}.`))
      return
    }
    for (let from = 0; from < reads.length; from += size) void this.#read(reads.slice(from, from + size))
  }

  async #read(reads: Array<Read<K, V>>): Promise<void> {
    try {
      const rows = await this.load(reads.map(({ key }) => key))
      if (typeof (rows as Partial<typeof rows> | undefined)?.get !== 'function') {
        throw new TypeError(
          `hino: load() of ${this.constructor.name} must return a Map from each key to its row.`,
        )
      }
      let failed: Error | undefined
      for (const read of reads) {
        const row = rows.get(read.key)
        if (row instanceof Error) {
          failed ??= row
          this.#forget(read)
          read.reject(row)
        } else read.resolve(row)
      }
      // One line for a batch, as when load() itself fails.
      if (failed) this.#unheard('returned an error', failed)
    } catch (error) {
      this.#fail(reads, error)
    }
  }

  /** After an error a `get()` tries again, where the database may be back. */
  #forget(read: Read<K, V>): void {
    if (this.#reads.get(read.key) === read) this.#reads.delete(read.key)
  }

  #fail(reads: Array<Read<K, V>>, error: unknown): void {
    for (const read of reads) {
      this.#forget(read)
      read.reject(error)
    }
    this.#unheard('failed', error)
  }

  /** After its request, the handler has not waited for the row, so nobody else may say what went wrong. */
  #unheard(what: string, error: unknown): void {
    if (!this.#ended) return
    this.#logger
      .forRequest(this.#c)
      .error(`${this.constructor.name}.load() ${what} after its request had ended`, { error: forLog(error) })
  }
}

/** What {@link defineLoader} takes beside `load`. */
export interface LoaderOptions<K> {
  /**
   * The text or the number that stands for a key. Two keys with the same one are the same key. It is needed
   * when a key is an object: `key: ({ id, first }) => \`${id}:${first}\``.
   */
  key?: (key: K) => string | number | bigint
  /** The largest number of keys for one call of `load`. Default 1000. */
  maxBatch?: number
  /** The name of the loader in errors and in the log. Default: the name of the function `load`. */
  name?: string
}

/**
 * Makes a loader from a function. What it returns is a class as one that extends {@link Loader}: inject it, or
 * resolve it with `app.resolve(AuthorLoader, c)`. Each request has one of its own.
 *
 * ```ts
 * const AuthorLoader = defineLoader(async (ids: readonly number[]) => {
 *   const authors = await inject(Library).authorsById(ids)
 *   return new Map(authors.map((author) => [author.id, author]))
 * })
 * ```
 *
 * `load` may call `inject()`, but only before it has waited for something: call it first. It returns a map from
 * the key to its row. A key that is not in the map has no row, and an `Error` as the row fails that key alone.
 * The types of the key and of the row come from `load`.
 */
export function defineLoader<K, V>(
  load: (keys: readonly K[]) => Promise<ReadonlyMap<K, V | Error>> | ReadonlyMap<K, V | Error>,
  options: LoaderOptions<K> = {},
): Class<Loader<K, V>> {
  const { key: keyOf, maxBatch, name = load.name || 'defineLoader()' } = options

  @Injectable({ scope: Scope.REQUEST })
  class FunctionLoader extends Loader<K, V> {
    readonly #inContext = keepInjectionContext()
    /** The first key of each text: the base class compares the keys themselves. */
    readonly #known = new Map<unknown, K>()

    constructor() {
      super()
      if (maxBatch !== undefined) this.maxBatch = maxBatch
    }

    #same(key: K): K {
      if (!keyOf) {
        if (typeof key !== 'object' || key === null) return key
        throw new Error(
          `hino: a key of the loader ${name} is an object, and two objects are never the same key. Give ` +
            'defineLoader() the option `key`, which makes a text of it.',
        )
      }
      const text = keyOf(key)
      if (!this.#known.has(text)) this.#known.set(text, key)
      return this.#known.get(text)!
    }

    override get(key: K): Promise<V | undefined> {
      let same: K
      try {
        same = this.#same(key)
      } catch (error) {
        return handled(Promise.reject(error))
      }
      return super.get(same)
    }

    override clear(key?: K): void {
      super.clear(key === undefined ? undefined : this.#same(key))
    }

    protected override async load(keys: readonly K[]): Promise<ReadonlyMap<K, V | Error>> {
      const rows = await this.#inContext(() => load(keys))
      // Without `key` they are compared already. What is no map is refused by the base class.
      if (!keyOf || !(rows instanceof Map)) return rows
      return new Map([...(rows as ReadonlyMap<K, V | Error>)].map(([key, row]) => [this.#same(key), row]))
    }
  }
  Object.defineProperty(FunctionLoader, 'name', { value: name })
  return FunctionLoader
}
