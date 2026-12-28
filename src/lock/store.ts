import { hashTag, mustPlaceKeys } from '../redis-cluster.js'
import type { RedisScripts } from '../store-call.js'

/**
 * Where locks are kept. Instances of an app that share a store share the locks. Each method must
 * be one step, and `acquire` must succeed again for the `token` that has the lock already: a
 * client may send a command twice when its connection breaks.
 *
 * Hino gives up on an `acquire` that takes longer than a second, or whose caller's signal aborts,
 * and calls `release` while the `acquire` may still be on its way. Over a pool of connections the
 * release may overtake it and find nothing to give back. So when the `acquire` settles later, with
 * a fencing token or an error, and that release gave nothing back, `release` is called again. An
 * `acquire` must therefore settle once it has taken effect: one that never does may leave a lock
 * that nobody works under, until its `lifetime` is over. `release` may be called twice for a token.
 */
export interface LockStore {
  /**
   * Takes the lock `name` for `lifetime` milliseconds, unless another token has it. Returns the
   * fencing token, a number that is higher each time the lock is taken, or `undefined` when
   * another has the lock.
   */
  acquire(name: string, token: string, lifetime: number): number | undefined | PromiseLike<number | undefined>
  /** Gives the lock another `lifetime` milliseconds from now. `false` when `token` does not have it. */
  extend(name: string, token: string, lifetime: number): boolean | PromiseLike<boolean>
  /** Gives the lock back. `false`, and nothing is changed, when `token` does not have it. */
  release(name: string, token: string): boolean | PromiseLike<boolean>
}

/**
 * Locks in the memory of this process. It is the default, and it is what a test of two apps
 * shares. Two processes do not share it: for those, use `redisStore`.
 */
export function memoryStore(): LockStore {
  const locks = new Map<string, { token: string; end: number }>()
  let fence = 0
  // A lock that nobody gives back or asks for again would stay. So those that are over are dropped when
  // there are twice as many as were left the last time.
  let sweepAt = 1000
  const sweep = () => {
    if (locks.size < sweepAt) return
    const now = Date.now()
    for (const [name, { end }] of locks) if (end <= now) locks.delete(name)
    sweepAt = Math.max(1000, locks.size * 2)
  }
  const holder = (name: string) => {
    const lock = locks.get(name)
    if (!lock || lock.end > Date.now()) return lock
    locks.delete(name)
    return undefined
  }
  return {
    acquire(name, token, lifetime) {
      const lock = holder(name)
      if (lock && lock.token !== token) return undefined
      sweep()
      locks.set(name, { token, end: Date.now() + lifetime })
      fence = Math.max(fence + 1, Date.now() * 1000)
      return fence
    },
    extend(name, token, lifetime) {
      const lock = holder(name)
      if (lock?.token !== token) return false
      lock.end = Date.now() + lifetime
      return true
    },
    release: (name, token) => holder(name)?.token === token && locks.delete(name),
  }
}

/** The one command of a Redis client that `redisStore` uses. An ioredis instance fits. */
export type RedisStoreClient = RedisScripts

// Redis runs a script as one step. The fencing token is a counter that is never behind the
// server's clock, in microseconds: so it goes on upwards when Redis has lost the counter.
const acquireScript = (end: string) => `local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
local now = redis.call('TIME')
local last = tonumber(redis.call('GET', KEYS[2]) or '0')
local fence = math.max(last + 1, tonumber(now[1]) * 1000000 + tonumber(now[2]))
redis.call('SET', KEYS[2], string.format('%.0f', fence)${end})
return fence`

const ACQUIRE = acquireScript('')

// On a cluster each lock has its own counter, on its own node, and it must not stay for ever. A day
// is by how much a clock may be set back, or the one of a new master be behind.
const ACQUIRE_PLACED = acquireScript(", 'PX', 86400000 + ARGV[2]")

const EXTEND = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('PEXPIRE', KEYS[1], ARGV[2])`

const RELEASE = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])`

/**
 * Locks in Redis, for instances on more than one machine:
 * `locks({ store: redisStore(redis) })`, with the ioredis instance the app already has.
 * `prefix` comes before each key; default `hino:locks:`. Two apps on one Redis need two
 * prefixes. With the `Cluster` of ioredis each lock and its counter are on one node, and the locks
 * are spread over all; a prefix with a hash tag, such as `{shop}:locks:`, puts all on one.
 * `cluster` says that the client is of a cluster, for one that does not say so itself.
 */
export function redisStore(
  redis: RedisStoreClient,
  options: { prefix?: string; cluster?: boolean } = {},
): LockStore {
  const prefix = options.prefix ?? 'hino:locks:'
  const placed = mustPlaceKeys(redis, prefix, options.cluster)
  const script = placed ? ACQUIRE_PLACED : ACQUIRE
  const key = (name: string) => `${prefix}held:${placed ? hashTag(name) : name}`
  const fenceKey = (name: string) => (placed ? `${prefix}fence:${hashTag(name)}` : `${prefix}fence`)
  return {
    async acquire(name, token, lifetime) {
      const answer = await redis.eval(script, 2, key(name), fenceKey(name), token, lifetime)
      if (answer === null) return undefined
      const fence = typeof answer === 'number' || typeof answer === 'string' ? Number(answer) : Number.NaN
      // `Number(false)` is 0: a lock that another has would be taken for one's own.
      if (!(fence > 0)) throw new Error('Redis answered without a fencing token')
      return fence
    },
    extend: async (name, token, lifetime) =>
      Number(await redis.eval(EXTEND, 1, key(name), token, lifetime)) === 1,
    release: async (name, token) => Number(await redis.eval(RELEASE, 1, key(name), token)) === 1,
  }
}
