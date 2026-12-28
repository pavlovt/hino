import { randomUUID } from 'node:crypto'
import { hashTag, mustPlaceKeys } from '../redis-cluster.js'

/**
 * Stores what was loaded for a key, or does nothing when a `set`, a `delete` or a drop of one
 * of the entry's tags happened since the claim. Without a value it only gives the claim back.
 */
export type CacheFill = (value?: string) => void | PromiseLike<void>

/**
 * Where entries are kept. Values are the JSON text that `Cache` makes and reads. Write one for
 * the store you have: `claim` is what keeps a value out that was old before it was stored.
 */
export interface CacheStore {
  /**
   * True when the instances of the app see one store, as they do Redis. An instance then
   * leaves the store alone when another tells it that it deleted something.
   */
  readonly shared?: boolean
  /** The value of a key whose lifetime has not ended and none of whose tags was dropped since. */
  get(key: string): string | undefined | PromiseLike<string | undefined>
  /** Stores a value for `ttl` milliseconds, and makes the claims on the key worthless. */
  set(key: string, value: string, ttl: number, tags: readonly string[]): void | PromiseLike<void>
  /** Removes the entry, and makes the claims on the key worthless. */
  delete(key: string): void | PromiseLike<void>
  /** Removes every entry with one of the tags, and makes the claims with one of them worthless. */
  deleteTags(tags: readonly string[]): void | PromiseLike<void>
  /** Asked before a value is loaded. The value is stored with the function it returns. */
  claim(key: string, ttl: number, tags: readonly string[]): CacheFill | PromiseLike<CacheFill>
}

/** How often entries whose lifetime has ended are looked for. */
const SWEEP_EVERY = 10_000

/**
 * Keeps entries in the memory of this process. It is the default. It holds `max` entries at
 * most, 10000 by default: when it is full, the one that was not used for the longest goes.
 * Two processes do not share it: for that, use `redisStore`, or `events({ transport })`, so
 * that what one deletes the others drop too.
 */
export function memoryStore(options: { max?: number } = {}): CacheStore {
  const { max = 10_000 } = options
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new Error(`hino: memoryStore(): \`max\` is ${max}. It is a number of entries, at least 1.`)
  }
  type Claim = { key: string; tags: readonly string[]; end: number }
  // In the order of use: the first one is the one that was not used for the longest.
  const entries = new Map<string, { value: string; tags: readonly string[]; end: number }>()
  // In the order in which they were made, so the first one ends first.
  const claims = new Set<Claim>()
  let sweepAt = 0

  const drop = (old: (claim: Claim) => boolean) => {
    for (const claim of claims) if (old(claim)) claims.delete(claim)
  }
  const put = (key: string, value: string, ttl: number, tags: readonly string[]) => {
    const now = Date.now()
    if (now >= sweepAt) {
      for (const [other, entry] of entries) if (entry.end <= now) entries.delete(other)
      sweepAt = now + SWEEP_EVERY
    }
    entries.delete(key)
    if (entries.size >= max) entries.delete(entries.keys().next().value!)
    entries.set(key, { value, tags, end: now + ttl })
  }

  return {
    get(key) {
      const entry = entries.get(key)
      if (!entry) return undefined
      entries.delete(key)
      if (entry.end <= Date.now()) return undefined
      entries.set(key, entry)
      return entry.value
    },
    set(key, value, ttl, tags) {
      drop((claim) => claim.key === key)
      put(key, value, ttl, tags)
    },
    delete(key) {
      drop((claim) => claim.key === key)
      entries.delete(key)
    },
    deleteTags(tags) {
      const has = (of: { tags: readonly string[] }) => of.tags.some((tag) => tags.includes(tag))
      drop(has)
      for (const [key, entry] of entries) if (has(entry)) entries.delete(key)
    },
    claim(key, ttl, tags) {
      // A load that never ends gives nothing back. By a clock that nobody sets back.
      const now = performance.now()
      for (const old of claims) {
        if (old.end > now) break
        claims.delete(old)
      }
      const claim = { key, tags, end: now + CLAIM_HOLDS }
      claims.add(claim)
      return (value) => {
        // Gone from the set: something was deleted while the value was being loaded.
        if (claims.delete(claim) && value !== undefined) put(key, value, ttl, tags)
      }
    },
  }
}

/** The one command of a Redis client that `redisStore` uses. An ioredis instance fits. */
export interface RedisStoreClient {
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>
}

// Each script is one step for Redis. An entry is a hash: its value in `v`, and for each tag a
// field `#tag` with the token the tag had when the entry was written. A tag is dropped by
// removing its token: nothing is listed or searched, and a token that is made again is another.
// What Redis itself removes, by expiry or for lack of memory, so costs a miss and no more.

/**
 * KEYS: the entry, and what comes before a tag's name in its key. That is no key itself, but a
 * client with a `keyPrefix` puts it before the keys of a script and before nothing else.
 */
const GET = `local entry = redis.call('HGETALL', KEYS[1])
local value = false
for i = 1, #entry, 2 do
  if entry[i] == 'v' then
    value = entry[i + 1]
  elseif redis.call('GET', KEYS[2] .. string.sub(entry[i], 2)) ~= entry[i + 1] then
    return false
  end
end
return value`

/** Gives a key its token, one that lives at least `ttl` milliseconds. */
const TOKEN = `local function token(key, fresh, ttl)
  local found = redis.call('GET', key)
  if not found then
    redis.call('SET', key, fresh, 'PX', ttl)
    return fresh
  end
  if redis.call('PTTL', key) < tonumber(ttl) then redis.call('PEXPIRE', key, ttl) end
  return found
end
`

/**
 * KEYS: the claim, the tags. ARGV: a new token, how long a claim holds. Loads of one key in two
 * instances have one claim: the second puts a `+` behind its token, so that the first does not
 * remove it when it has nothing to store.
 */
const CLAIM = `${TOKEN}local shared = redis.call('EXISTS', KEYS[1]) == 1
local tokens = {}
for i = 1, #KEYS do tokens[i] = token(KEYS[i], ARGV[1], ARGV[2]) end
if shared then
  if string.sub(tokens[1], -1) == '+' then tokens[1] = string.sub(tokens[1], 1, -2)
  else redis.call('APPEND', KEYS[1], '+') end
end
return tokens`

/** KEYS: the claim. ARGV: its token. One that is shared ends by itself. */
const GIVE_BACK = `if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end
return 1`

/**
 * KEYS: the entry, the claim, the tags. ARGV: the value, the lifetime, a new token, the tags'
 * names, and for a fill the tokens that the claim and the tags had when the load began.
 */
const WRITE = `${TOKEN}local tags = #KEYS - 2
if #ARGV > 3 + tags then
  for i = 2, #KEYS do
    local now, known = redis.call('GET', KEYS[i]), ARGV[tags + 2 + i]
    if now ~= known and not (i == 2 and now == known .. '+') then return 0 end
  end
end
redis.call('DEL', KEYS[1], KEYS[2])
redis.call('HSET', KEYS[1], 'v', ARGV[1])
for i = 3, #KEYS do
  redis.call('HSET', KEYS[1], '#' .. ARGV[i + 1], token(KEYS[i], ARGV[3], ARGV[2]))
end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`

// One by one: `unpack` fails for some thousands of keys.
const REMOVE = `for i = 1, #KEYS do redis.call('DEL', KEYS[i]) end
return 1`

/** How long a load may take and still be stored. */
const CLAIM_HOLDS = 600_000

/**
 * Keeps entries in Redis, for instances that share them: `cache({ store: redisStore(redis) })`,
 * with the ioredis instance the app already has. `prefix` comes before each key; default
 * `hino:cache:`. Two apps on one Redis need two prefixes. With the `Cluster` of ioredis the entries
 * and the tags are spread over its nodes; a prefix with a hash tag, such as `{shop}:cache:`, puts
 * all on one. `cluster` says that the client is of a cluster, for one that does not say so itself.
 */
export function redisStore(
  redis: RedisStoreClient,
  options: { prefix?: string; cluster?: boolean } = {},
): CacheStore {
  const prefix = options.prefix ?? 'hino:cache:'
  if (mustPlaceKeys(redis, prefix, options.cluster)) return clusterStore(redis, prefix)
  const entryKey = (key: string) => `${prefix}e:${key}`
  const claimKey = (key: string) => `${prefix}c:${key}`
  const tagPrefix = `${prefix}t:`
  const tagKeys = (tags: readonly string[]) => tags.map((tag) => tagPrefix + tag)

  const write = async (
    key: string,
    value: string,
    ttl: number,
    tags: readonly string[],
    claimed: readonly string[] = [],
  ) => {
    const keys = [entryKey(key), claimKey(key), ...tagKeys(tags)]
    await redis.eval(WRITE, keys.length, ...keys, value, ttl, randomUUID(), ...tags, ...claimed)
  }

  return {
    shared: true,
    async get(key) {
      const value = await redis.eval(GET, 2, entryKey(key), tagPrefix)
      return typeof value === 'string' ? value : undefined
    },
    set: (key, value, ttl, tags) => write(key, value, ttl, tags),
    async delete(key) {
      await redis.eval(REMOVE, 2, entryKey(key), claimKey(key))
    },
    async deleteTags(tags) {
      if (tags.length > 0) await redis.eval(REMOVE, tags.length, ...tagKeys(tags))
    },
    async claim(key, ttl, tags) {
      const keys = [claimKey(key), ...tagKeys(tags)]
      const tokens = (await redis.eval(CLAIM, keys.length, ...keys, randomUUID(), CLAIM_HOLDS)) as string[]
      return async (value) => {
        if (value === undefined) await redis.eval(GIVE_BACK, 1, claimKey(key), tokens[0]!)
        else await write(key, value, ttl, tags, tokens)
      }
    },
  }
}

// On a cluster an entry and its tags are on different nodes, and no script can use both. So what is
// one step above is several here. An old value stays out all the same, for two reasons:
//
// - An entry is stored with the tokens its tags had *before* its value was loaded. A tag that was
//   dropped since, at any moment, has another token or none, and the entry is never read.
// - A reader takes the entry first and its tags' tokens after. A token that is gone never comes
//   back, so one that is still there was there when the entry was read.
//
// An entry and its claim are on one node, so a `set` or a `delete` still wins in one step.

/** KEYS: the entry. */
const READ = `return redis.call('HGETALL', KEYS[1])`

/** KEYS: the tag. */
const TAG_READ = `return redis.call('GET', KEYS[1])`

/** KEYS: the tag. ARGV: a new token, how long it must live. */
const TAG_TOKEN = `${TOKEN}return token(KEYS[1], ARGV[1], ARGV[2])`

/** KEYS: the tag. ARGV: the token it had, how long it must live. 0 when it was dropped since. */
const TAG_KEEP = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('PTTL', KEYS[1]) < tonumber(ARGV[2]) then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 1`

/**
 * KEYS: the entry, the claim. ARGV: the value, the lifetime, for a fill the token of its claim or
 * else nothing, and each tag's name and token.
 */
const PLACED_WRITE = `if ARGV[3] ~= '' then
  local now = redis.call('GET', KEYS[2])
  if now ~= ARGV[3] and now ~= ARGV[3] .. '+' then return 0 end
end
redis.call('DEL', KEYS[1], KEYS[2])
redis.call('HSET', KEYS[1], 'v', ARGV[1])
for i = 4, #ARGV, 2 do redis.call('HSET', KEYS[1], '#' .. ARGV[i], ARGV[i + 1]) end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`

/** The store for a cluster. Each of its scripts uses keys of one node, all given by name. */
function clusterStore(redis: RedisStoreClient, prefix: string): CacheStore {
  const entryKey = (key: string) => `${prefix}e:${hashTag(key)}`
  const claimKey = (key: string) => `${prefix}c:${hashTag(key)}`
  const tagKey = (tag: string) => `${prefix}t:${tag}`

  const tokensOf = (tags: readonly string[], ttl: number) =>
    Promise.all(
      tags.map((tag) => redis.eval(TAG_TOKEN, 1, tagKey(tag), randomUUID(), ttl) as Promise<string>),
    )

  const write = async (
    key: string,
    value: string,
    ttl: number,
    tags: readonly string[],
    tokens: readonly string[],
    claimed = '',
  ) => {
    const pairs = tags.flatMap((tag, i) => [tag, tokens[i]!])
    await redis.eval(PLACED_WRITE, 2, entryKey(key), claimKey(key), value, ttl, claimed, ...pairs)
  }

  return {
    shared: true,
    async get(key) {
      const entry = (await redis.eval(READ, 1, entryKey(key))) as string[]
      let value: string | undefined
      const checks: Promise<boolean>[] = []
      for (let i = 0; i < entry.length; i += 2) {
        const [field, held] = [entry[i]!, entry[i + 1]!]
        if (field === 'v') value = held
        else checks.push(redis.eval(TAG_READ, 1, tagKey(field.slice(1))).then((token) => token === held))
      }
      return (await Promise.all(checks)).every(Boolean) ? value : undefined
    },
    async set(key, value, ttl, tags) {
      await write(key, value, ttl, tags, await tokensOf(tags, ttl))
    },
    async delete(key) {
      await redis.eval(REMOVE, 2, entryKey(key), claimKey(key))
    },
    async deleteTags(tags) {
      await Promise.all(tags.map((tag) => redis.eval(REMOVE, 1, tagKey(tag))))
    },
    async claim(key, ttl, tags) {
      const [[claimed], tokens] = await Promise.all([
        redis.eval(CLAIM, 1, claimKey(key), randomUUID(), CLAIM_HOLDS) as Promise<[string]>,
        tokensOf(tags, CLAIM_HOLDS),
      ])
      return async (value) => {
        if (value === undefined) {
          await redis.eval(GIVE_BACK, 1, claimKey(key), claimed)
          return
        }
        const kept = await Promise.all(
          tags.map((tag, i) => redis.eval(TAG_KEEP, 1, tagKey(tag), tokens[i]!, ttl)),
        )
        // Nobody would read it, and it could take the place of an entry that is good.
        if (kept.every((answer) => Number(answer) === 1)) await write(key, value, ttl, tags, tokens, claimed)
      }
    },
  }
}
