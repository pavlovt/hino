/** What a store says after it has counted a request. */
export interface RateLimitCount {
  /** The requests of the window so far, this one included. */
  count: number
  /** Milliseconds until the window ends and the count starts again. */
  resetIn: number
}

/**
 * Where requests are counted. Instances of an app that share a store share the counts. Write
 * one for the store you have: it is one function.
 */
export interface RateLimitStore {
  /**
   * Adds one to the count of `key`. The first call starts a window of `window` milliseconds,
   * and the count is forgotten when it ends. It must be one step: two calls at the same time
   * give two different counts. A count above `limit` refuses requests, so a store that has to
   * drop keys drops those last; one that never does can ignore it.
   */
  hit(key: string, window: number, limit: number): RateLimitCount | PromiseLike<RateLimitCount>
}

/** How often entries whose window has ended are looked for, and how often when there is no room. */
const SWEEP_EVERY = 10_000
const SWEEP_FULL = 1_000

/** @internal A map whose entries end with their window, the oldest first. */
export class Windows<T extends { readonly end: number }> {
  readonly #entries = new Map<string, T>()
  #sweptAt = Number.NEGATIVE_INFINITY

  get size(): number {
    return this.#entries.size
  }

  get(key: string): T | undefined {
    const entry = this.#entries.get(key)
    if (!entry || entry.end > Date.now()) return entry
    this.#entries.delete(key)
    return undefined
  }

  set(key: string, entry: T): void {
    this.#entries.set(key, entry)
  }

  delete(key: string): boolean {
    return this.#entries.delete(key)
  }

  dropOldest(): void {
    for (const key of this.#entries.keys()) {
      this.#entries.delete(key)
      return
    }
  }

  /** Drops what has ended. Now and then, not at each call: in a flood from many addresses the map is long. */
  sweep(full = false): void {
    const now = Date.now()
    if (now < this.#sweptAt + (full ? SWEEP_FULL : SWEEP_EVERY)) return
    for (const [key, entry] of this.#entries) if (entry.end <= now) this.#entries.delete(key)
    this.#sweptAt = now
  }
}

/**
 * Counts in the memory of this process. It is the default, and it is what a test of two apps
 * shares. Two processes do not share it: for those, use `redisStore`. It holds `max` keys at
 * most, 100000 by default. When it is full, a new key takes the place of the oldest one that
 * is not over its limit; only when all are over does one of those go.
 */
export function memoryStore(options: { max?: number } = {}): RateLimitStore {
  const { max = 100_000 } = options
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new Error(`hino: memoryStore(): \`max\` is ${max}. It is a number of keys, at least 1.`)
  }
  type Entry = { count: number; end: number }
  // Apart, so that the one to drop is found without a search.
  const under = new Windows<Entry>()
  const over = new Windows<Entry>()
  return {
    hit(key, window, limit) {
      under.sweep()
      over.sweep()
      let entry = over.get(key) ?? under.get(key)
      if (!entry) {
        if (under.size + over.size >= max) {
          // What has ended goes before a count that still runs.
          under.sweep(true)
          over.sweep(true)
        }
        if (under.size + over.size >= max) (under.size > 0 ? under : over).dropOldest()
        entry = { count: 0, end: Date.now() + window }
        under.set(key, entry)
      }
      entry.count++
      if (entry.count > limit && under.delete(key)) over.set(key, entry)
      return { count: entry.count, resetIn: entry.end - Date.now() }
    },
  }
}

/** The one command of a Redis client that `redisStore` uses. An ioredis instance fits. */
export interface RedisStoreClient {
  eval(script: string, keys: number, key: string, window: number): Promise<unknown>
}

// Redis runs a script as one step. The end of the window is set with the first request, and
// also for a key that has lost it, which would otherwise count for ever.
const HIT = `local count = redis.call('INCR', KEYS[1])
local left = redis.call('PTTL', KEYS[1])
if left < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  left = tonumber(ARGV[1])
end
return { count, left }`

/**
 * Counts in Redis, for instances on more than one machine:
 * `rateLimit({ store: redisStore(redis), ... })`, with the ioredis instance the app already
 * has. `prefix` comes before each key; default `hino:rate-limit:`. Two apps on one Redis need
 * two prefixes.
 */
export function redisStore(redis: RedisStoreClient, options: { prefix?: string } = {}): RateLimitStore {
  const prefix = options.prefix ?? 'hino:rate-limit:'
  return {
    async hit(key, window) {
      const [count, resetIn] = (await redis.eval(HIT, 1, prefix + key, window)) as [number, number]
      return { count: Number(count), resetIn: Number(resetIn) }
    },
  }
}
