import type { RedisScripts } from '../store-call.js'

/** What a store has for a key: the request that took it, and its response once there is one. */
export interface IdempotencyRecord {
  /** Which request it was and when it began, as Hino wrote it. */
  request: string
  /** The response, as Hino wrote it. Missing while the request runs, or when its process ended before it did. */
  response?: string | undefined
}

/**
 * Where keys and responses are kept. Instances of an app that share a store share the keys. Each
 * method must be one step, and each must do the same when it is called again with the same
 * `owner`: a client may send a command twice when its connection breaks. A store must not
 * forget a key before its time: the request would run a second time.
 *
 * Calls for one owner must take effect in the order in which they were made. Hino waits a second
 * for `claim`, then refuses the request and calls `release`, while the claim may still be on its
 * way. A release that overtakes it finds nothing to forget, and the claim then takes the key for
 * a request that never ran: its repeats are refused until `lifetime` is over, a day at least. One
 * connection that sends commands in turn, as that of ioredis, keeps the order. A pool of
 * connections does not by itself.
 */
export interface IdempotencyStore {
  /**
   * Takes `key` for `lifetime` milliseconds and returns nothing, or returns what is there when
   * another owner has taken it. Of two calls at the same time one gets the key.
   *
   * When the same owner takes it again, and there is no response, `lifetime` starts anew from now.
   * `once` of `webhookSignature()` holds a delivery so for as long as its handler runs: with a store
   * that kept the first end, a slow handler would run twice.
   */
  claim(
    key: string,
    owner: string,
    request: string,
    lifetime: number,
  ): IdempotencyRecord | undefined | PromiseLike<IdempotencyRecord | undefined>
  /**
   * Puts the response to the key, for `lifetime` milliseconds from now, also when the key has
   * been lost since it was taken. `false`, and nothing is changed, when another owner has it.
   */
  keep(
    key: string,
    owner: string,
    record: Required<IdempotencyRecord>,
    lifetime: number,
  ): boolean | PromiseLike<boolean>
  /** Forgets the key, if `owner` has it and there is no response. */
  release(key: string, owner: string): void | PromiseLike<void>
}

/** @internal The answer is too large for what is left. The claim is still there, and a short answer fits. */
export class NoRoomError extends Error {}

/** How often records whose time is over are looked for, and how often when the store is full. */
const SWEEP_EVERY = 10_000
const SWEEP_FULL = 1_000
/** What a record takes besides its response, roughly. */
const RECORD_SIZE = 500

/**
 * Keeps keys and responses in the memory of this process. It is the default, and it is what a
 * test of two apps shares. Two processes do not share it, and a process that ends forgets its
 * keys: use `redisStore`. It holds about `maxSize` bytes, 64 MiB by default. When it
 * is full it takes no new key, and those requests are refused: to forget one would let its
 * request run again. An answer that does not fit is not kept, and its repeats are refused.
 */
export function memoryStore(options: { maxSize?: number } = {}): IdempotencyStore {
  const { maxSize = 64 * 1024 * 1024 } = options
  if (!Number.isSafeInteger(maxSize) || maxSize < 1) {
    throw new Error(`hino: memoryStore(): \`maxSize\` is ${maxSize}. It is a number of bytes, at least 1.`)
  }
  interface Entry extends IdempotencyRecord {
    owner: string
    end: number
  }
  const entries = new Map<string, Entry>()
  let used = 0
  let sweptAt = Number.NEGATIVE_INFINITY
  const sizeOf = (entry: Entry) => RECORD_SIZE + (entry.response?.length ?? 0)
  const remove = (key: string) => {
    const entry = entries.get(key)
    if (entry) used -= sizeOf(entry)
    entries.delete(key)
  }
  const put = (key: string, entry: Entry) => {
    remove(key)
    entries.set(key, entry)
    used += sizeOf(entry)
  }
  const find = (key: string) => {
    const entry = entries.get(key)
    if (!entry || entry.end > Date.now()) return entry
    remove(key)
    return undefined
  }
  const sweep = (every: number) => {
    const now = Date.now()
    if (now < sweptAt + every) return
    for (const [name, entry] of entries) if (entry.end <= now) remove(name)
    sweptAt = now
  }
  return {
    claim(key, owner, request, lifetime) {
      sweep(SWEEP_EVERY)
      const entry = find(key)
      if (entry && (entry.owner !== owner || entry.response !== undefined)) return entry
      // One that its owner takes again has its place already.
      if (!entry && used >= maxSize) sweep(SWEEP_FULL)
      if (!entry && used >= maxSize) {
        throw new Error('The idempotency store in memory is full. Raise `maxSize`, or use redisStore')
      }
      put(key, { owner, request, end: Date.now() + lifetime })
      return undefined
    },
    keep(key, owner, { request, response }, lifetime) {
      const entry = find(key)
      if (entry && entry.owner !== owner) return false
      const next = { owner, request, response, end: Date.now() + lifetime }
      // A short one, that says only how the request ended, is always taken: there is one for a claim.
      const fits = () =>
        response.length <= RECORD_SIZE || used - (entry ? sizeOf(entry) : 0) + sizeOf(next) <= maxSize
      if (!fits()) sweep(SWEEP_FULL)
      if (!fits()) throw new NoRoomError('The idempotency store in memory has no room for the response')
      put(key, next)
      return true
    },
    release(key, owner) {
      const entry = find(key)
      if (entry?.owner === owner && entry.response === undefined) remove(key)
    },
  }
}

/** The one command of a Redis client that `redisStore` uses. An ioredis instance fits. */
export type RedisStoreClient = RedisScripts

// Redis runs a script as one step. A missing field is `false` in Lua, and null in the reply.
const CLAIM = `local held = redis.call('HMGET', KEYS[1], 'owner', 'request', 'response')
if held[1] and (held[1] ~= ARGV[1] or held[3]) then return { held[2], held[3] } end
redis.call('HSET', KEYS[1], 'owner', ARGV[1], 'request', ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return false`

const KEEP = `local owner = redis.call('HGET', KEYS[1], 'owner')
if owner and owner ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'owner', ARGV[1], 'request', ARGV[2], 'response', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`

const RELEASE = `local held = redis.call('HMGET', KEYS[1], 'owner', 'response')
if held[1] == ARGV[1] and not held[2] then redis.call('DEL', KEYS[1]) end
return 1`

/**
 * Keeps keys and responses in Redis, for instances on more than one machine:
 * `idempotency({ store: redisStore(redis), ... })`, with the ioredis instance the app
 * already has. `prefix` comes before each key; default `hino:idempotency:`. Two apps on one
 * Redis need two prefixes. The Redis must not evict keys: `maxmemory-policy noeviction`.
 */
export function redisStore(redis: RedisStoreClient, options: { prefix?: string } = {}): IdempotencyStore {
  const prefix = options.prefix ?? 'hino:idempotency:'
  return {
    async claim(key, owner, request, lifetime) {
      const held = (await redis.eval(CLAIM, 1, prefix + key, owner, request, lifetime)) as
        | [string, string | null]
        | null
      return held === null ? undefined : { request: held[0], response: held[1] ?? undefined }
    },
    keep: async (key, owner, { request, response }, lifetime) =>
      Number(await redis.eval(KEEP, 1, prefix + key, owner, request, response, lifetime)) === 1,
    async release(key, owner) {
      await redis.eval(RELEASE, 1, prefix + key, owner)
    },
  }
}
