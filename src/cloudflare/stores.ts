import type { CacheStore } from '../cache/store.js'
import { type IdempotencyRecord, type IdempotencyStore, NoRoomError } from '../idempotency/store.js'
import type { LockStore } from '../lock/store.js'
import type { RateLimitCount, RateLimitStore } from '../rate-limit/store.js'
import type { LockAdapter } from '../schedule/index.js'
import type { EntryClaim, TagStamp } from './objects.js'

/** What the stores call. Written out, so that no types of Cloudflare are needed here. */
interface StoreObject {
  lockAcquire(token: string, lifetime: number): PromiseLike<number | undefined>
  lockExtend(token: string, lifetime: number): PromiseLike<boolean>
  lockRelease(token: string, again: boolean): PromiseLike<boolean>
  hit(window: number, limit: number): PromiseLike<RateLimitCount>
  keyClaim(owner: string, request: string, lifetime: number): PromiseLike<IdempotencyRecord | undefined>
  keyKeep(owner: string, record: Required<IdempotencyRecord>, lifetime: number): PromiseLike<boolean>
  keyRelease(owner: string): PromiseLike<void>
  entryRead(): PromiseLike<{ value: string; tags: readonly TagStamp[] } | undefined>
  entryClaim(): PromiseLike<EntryClaim>
  entryWrite(value: string, ttl: number, tags: readonly TagStamp[], claim?: EntryClaim): PromiseLike<void>
  entryDelete(): PromiseLike<void>
  tagRead(): PromiseLike<string | undefined>
  tagDrop(): PromiseLike<void>
}

/**
 * The binding of a Durable Object class, as far as {@link durableStores} uses it. The one that
 * `wrangler types` writes fits, and so does one of `env.HINO.jurisdiction('eu')`.
 */
export interface DurableStoreNamespace {
  getByName(name: string): object
}

/** One store for each plugin, all in the objects of one binding. */
export interface DurableStores {
  /** For `locks({ store })`, and for `ids` of `cloudflareQueues()`. */
  readonly locks: LockStore
  /** For `schedule({ lock })`, when two Workers have the same Cron Triggers. */
  readonly schedule: LockAdapter
  /** For `rateLimit({ store })`. */
  readonly rateLimit: RateLimitStore
  /** For `idempotency({ store })`, and for `once` of `webhookSignature()`. */
  readonly idempotency: IdempotencyStore
  /**
   * For `cache({ store })`. An entry lives 30 days at most, and one of more than about 8 MB is not kept: a
   * `set` then leaves the key empty. Text with a character beyond Latin-1 takes two bytes for each.
   */
  readonly cache: CacheStore
}

/** Cloudflare's limit of a row is 8 MB. The rest is for what a row has besides its texts. */
const MOST_STORED = 8_000_000 - 10_000

/** What a row takes for `texts`: V8 writes a text with one byte for each character, or else with two. */
function fits(...texts: readonly string[]): boolean {
  let size = 0
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the range is that of Latin-1.
  for (const text of texts) size += (/[^\x00-\xff]/.test(text) ? 2 : 1) * text.length + 100
  return size <= MOST_STORED
}

/** How long before a call is made again, in milliseconds. The plugins wait for a second in all. */
const AGAIN = [20, 100] as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Keeps locks, rate limits, idempotency keys and the cache in Durable Objects, which all isolates of a
 * Worker share, as `redisStore(redis)` does in Redis:
 *
 * ```ts
 * import { createWorker, durableStores } from 'hinojs/cloudflare'
 * export { HinoStore } from 'hinojs/cloudflare/objects'
 *
 * export default createWorker((env) => {
 *   const stores = durableStores(env.HINO)
 *   return { plugins: [locks({ store: stores.locks }), cache({ store: stores.cache })] }
 * })
 * ```
 *
 * `env.HINO` is the binding of the class {@link HinoStore}, whose documentation has the configuration.
 * Each lock, client, key and tag has an object of its own, so none waits for another. One object answers
 * some hundred requests a second: a limit that all clients share, or a tag that every request reads, is
 * held up by that. `prefix` comes before each name, for two apps that share one binding; default: none.
 */
export function durableStores(
  namespace: DurableStoreNamespace,
  options: { prefix?: string } = {},
): DurableStores {
  if (typeof (namespace as DurableStoreNamespace | undefined)?.getByName !== 'function') {
    throw new Error(
      'hino: durableStores() needs the binding of a Durable Object, such as `env.HINO`, and got ' +
        `${namespace === undefined ? 'undefined' : 'something else'}. Export HinoStore of ` +
        '`hinojs/cloudflare/objects` from the Worker, and give it a binding in the configuration of wrangler.',
    )
  }
  const { prefix = '' } = options

  /** Asks the object of a name. `again` is true when it was asked before and the answer was lost. */
  const ask = async <T>(
    kind: string,
    name: string,
    call: (object: StoreObject, again: boolean) => PromiseLike<T>,
  ): Promise<T> => {
    for (let tries = 0; ; tries++) {
      try {
        // A stub of its own for each call: one that has failed stays broken, and to make one costs nothing.
        return await call(namespace.getByName(`${kind}:${prefix}${name}`) as StoreObject, tries > 0)
      } catch (error) {
        const { retryable, overloaded } = error as { retryable?: boolean; overloaded?: boolean }
        // Cloudflare itself has tried again when the call did not arrive. Here it may have, as when a
        // deployment resets the object: each call may be made twice.
        const pause = AGAIN[tries]
        if (!retryable || overloaded || pause === undefined) throw error
        await sleep(pause * (0.5 + Math.random()))
      }
    }
  }

  return {
    locks: {
      acquire: (name, token, lifetime) => ask('lock', name, (object) => object.lockAcquire(token, lifetime)),
      extend: (name, token, lifetime) => ask('lock', name, (object) => object.lockExtend(token, lifetime)),
      release: (name, token) => ask('lock', name, (object, again) => object.lockRelease(token, again)),
    },
    schedule: {
      async acquire(name, ttl) {
        const token = crypto.randomUUID()
        return (await ask('tick', name, (object) => object.lockAcquire(token, ttl))) !== undefined
      },
    },
    rateLimit: {
      hit: (key, window, limit) => ask('limit', key, (object) => object.hit(window, limit)),
    },
    idempotency: idempotencyStore(ask),
    cache: cacheStore(ask),
  }
}

type Ask = <T>(kind: string, name: string, call: (object: StoreObject) => PromiseLike<T>) => Promise<T>

function idempotencyStore(ask: Ask): IdempotencyStore {
  // Two stubs keep no order between them, and a release that overtakes its claim would leave the key
  // taken. So the calls of one owner wait for each other.
  const last = new Map<string, Promise<void>>()
  const inTurn = <T>(key: string, owner: string, call: (object: StoreObject) => PromiseLike<T>) => {
    const id = `${owner}:${key}`
    const before = last.get(id)
    const run = () => ask('key', key, call)
    const answer = before ? before.then(run) : run()
    const over = () => {
      if (last.get(id) === settled) last.delete(id)
    }
    const settled = answer.then(over, over)
    last.set(id, settled)
    return answer
  }
  return {
    claim: (key, owner, request, lifetime) =>
      inTurn(key, owner, (object) => object.keyClaim(owner, request, lifetime)),
    async keep(key, owner, record, lifetime) {
      if (!fits(owner, record.request, record.response)) {
        throw new NoRoomError('A Durable Object has no room for a response of this size')
      }
      return inTurn(key, owner, (object) => object.keyKeep(owner, record, lifetime))
    },
    release: (key, owner) => inTurn(key, owner, (object) => object.keyRelease(owner)),
  }
}

// An entry and its tags are in different objects, and no step can use both. As over a Redis Cluster, an
// entry is stored with the versions that its tags had before its value was loaded, and whoever reads it
// asks for the entry first and for the tags after. So a tag that was dropped is seen by every reader, and
// to drop one is a single write, however many entries have it.
function cacheStore(ask: Ask): CacheStore {
  const versionOf = (tag: string) => ask('tag', tag, (object) => object.tagRead())
  const stamps = (tags: readonly string[]) =>
    Promise.all(tags.map(async (tag): Promise<TagStamp> => [tag, await versionOf(tag)]))
  const areCurrent = async (stamped: readonly TagStamp[]) =>
    (await Promise.all(stamped.map(async ([tag, then]) => (await versionOf(tag)) === then))).every(Boolean)
  return {
    shared: true,
    async get(key) {
      const entry = await ask('entry', key, (object) => object.entryRead())
      return entry && (await areCurrent(entry.tags)) ? entry.value : undefined
    },
    async set(key, value, ttl, tags) {
      // Too large for a row. What was there is old all the same.
      if (!fits(value, ...tags)) return ask('entry', key, (object) => object.entryDelete())
      const stamped = await stamps(tags)
      await ask('entry', key, (object) => object.entryWrite(value, ttl, stamped))
    },
    delete: (key) => ask('entry', key, (object) => object.entryDelete()),
    async deleteTags(tags) {
      await Promise.all(tags.map((tag) => ask('tag', tag, (object) => object.tagDrop())))
    },
    async claim(key, ttl, tags) {
      const [claim, stamped] = await Promise.all([
        ask('entry', key, (object) => object.entryClaim()),
        stamps(tags),
      ])
      return async (value) => {
        // A claim that is given back needs no call: nothing was written for it.
        if (value === undefined || !fits(value, ...tags)) return
        // Nobody would read it, and it would take the place of an entry that was loaded after the drop.
        if (!(await areCurrent(stamped))) return
        await ask('entry', key, (object) => object.entryWrite(value, ttl, stamped, claim))
      }
    },
  }
}
