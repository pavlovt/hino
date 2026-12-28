import { DurableObject } from 'cloudflare:workers'
import { randomUUID } from 'node:crypto'
import type { IdempotencyRecord } from '../idempotency/store.js'
import type { RateLimitCount } from '../rate-limit/store.js'

export { type SocketObjectClass, type SocketObjectOptions, socketObject } from './socket-object.js'

/**
 * What an object keeps, in one row. It is not needed after `until`, and an alarm then removes it.
 *
 * Old code reads what new code wrote, and the other way round: while a version is deployed, after a
 * rollback, and for as long as two Workers share the class. A field may be added when code that does not
 * know it is still right. Any other change needs another {@link ROW}. `until` is in every version, and
 * means the same: it is how a row goes whose version is not known any more.
 */
interface Kept {
  until: number
}

/** The version of the rows, in each as `v`. */
const ROW = 1

interface Lock extends Kept {
  /** Who has the lock, or had it last. */
  token: string
  /** 0 when the lock was given back. */
  end: number
  fence: number
}

interface Hits extends Kept {
  count: number
  end: number
}

interface Key extends Kept, IdempotencyRecord {
  owner: string
  end: number
}

interface Entry extends Kept {
  /** Another one after each `set` and `delete`, and none before the first. */
  version: string | undefined
  value?: string
  end: number
  tags: readonly TagStamp[]
}

interface Tag extends Kept {
  /** Another one each time the tag is dropped, and none before the first. */
  version: string
}

/** @internal A tag, and the version that it had before the value of an entry was loaded. */
export type TagStamp = readonly [tag: string, version: string | undefined]

/** @internal What the key of an entry was when a load began. */
export interface EntryClaim {
  version: string | undefined
  /** By the clock of the object. */
  at: number
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * How long the last fencing token outlives its lock. The next one is above the clock, so this is by how
 * much the clock may be behind on the machine to which the object moves.
 */
const FENCE_KEPT = DAY
/** How long a load may take and still be stored. */
const CLAIM_HOLDS = 10 * MINUTE
/** Twice that, for two machines with two clocks: a claim must not outlive what makes it worthless. */
const VERSION_KEPT = 2 * CLAIM_HOLDS
/** An entry lives no longer, whatever its `ttl`: a tag need not remember for ever that it was dropped. */
const LONGEST_ENTRY = 30 * DAY
const TAG_KEPT = LONGEST_ENTRY + DAY
/**
 * How long a count and a cache entry stay after their end. Most are soon needed again, and then no alarm
 * is paid for at each end.
 */
const LINGER = HOUR

/**
 * The Durable Object behind {@link durableStores}. The Worker exports it, and Cloudflare makes one object
 * for each lock, each client of a rate limit, each idempotency key, and each key and tag of the cache:
 *
 * ```ts
 * export { HinoStore } from 'hinojs/cloudflare/objects'
 * ```
 *
 * It needs a binding and an entry in the configuration of wrangler:
 *
 * ```jsonc
 * "durable_objects": { "bindings": [{ "name": "HINO", "class_name": "HinoStore" }] },
 * "exports": { "HinoStore": { "type": "durable-object", "storage": "sqlite" } }
 * ```
 *
 * A Worker that has a `migrations` list already adds
 * `{ "tag": "hino", "new_sqlite_classes": ["HinoStore"] }` to it, in the place of `exports`.
 *
 * The types of the class need those of Cloudflare: what `wrangler types` writes, or the package
 * `@cloudflare/workers-types`.
 *
 * Its methods are for `durableStores()` alone. The Worker that calls and the object may run different
 * versions of Hino, during a deployment or when two Workers share the class by `script_name`. So a method
 * may be added, and one that is there never changes its meaning and never goes. A row of a version that the
 * object does not know is refused, and removed a day after its time: after a rollback for good, a lock or a
 * key of the newer version is free again then.
 */
export class HinoStore extends DurableObject {
  // No method waits for anything between its read and its write, so each is one step. An answer leaves
  // the object only once what was written is safe: Cloudflare holds it back.

  /** When the alarm rings. In memory, for to ask is asynchronous. */
  #alarm: number | null = null
  /** The count, also beyond what is stored. */
  #hits: Hits | undefined

  constructor(ctx: object, env: unknown) {
    super(ctx, env)
    void this.ctx.blockConcurrencyWhile(async () => {
      this.#alarm = await this.ctx.storage.getAlarm()
    })
  }

  /** @internal */
  lockAcquire(token: string, lifetime: number): number | undefined {
    const now = Date.now()
    const lock = this.#read<Lock>()
    if (lock && lock.end > now && lock.token !== token) return undefined
    const fence = Math.max((lock?.fence ?? 0) + 1, now * 1000)
    const end = now + lifetime
    this.#write<Lock>({ token, end, fence, until: end + FENCE_KEPT })
    return fence
  }

  /** @internal */
  lockExtend(token: string, lifetime: number): boolean {
    const now = Date.now()
    const lock = this.#read<Lock>()
    if (!lock || lock.token !== token || lock.end <= now) return false
    const end = now + lifetime
    this.#write<Lock>({ ...lock, end, until: end + FENCE_KEPT })
    return true
  }

  /** @internal `again`: asked before, and the answer was lost. To say `false` then would mean a lost lock. */
  lockRelease(token: string, again: boolean): boolean {
    const now = Date.now()
    const lock = this.#read<Lock>()
    if (lock?.token !== token) return false
    if (lock.end <= now) return again && lock.end === 0
    this.#write<Lock>({ ...lock, end: 0, until: now + FENCE_KEPT })
    return true
  }

  /** @internal */
  hit(window: number, limit: number): RateLimitCount {
    const now = Date.now()
    let hits = this.#hits ?? this.#read<Hits>()
    if (!hits || hits.end <= now) hits = { count: 0, end: now + window, until: now + window + LINGER }
    hits.count++
    this.#hits = hits
    // Stored each time: an object that rests for ten seconds loses its memory, and a slow guesser of
    // passwords would begin anew. Not beyond the limit: a flood of refused requests costs no writes.
    if (hits.count <= limit + 1) this.#write(hits)
    return { count: hits.count, resetIn: hits.end - now }
  }

  /** @internal */
  keyClaim(owner: string, request: string, lifetime: number): IdempotencyRecord | undefined {
    const key = this.#key()
    if (key && (key.owner !== owner || key.response !== undefined)) {
      return { request: key.request, response: key.response }
    }
    const end = Date.now() + lifetime
    this.#write<Key>({ owner, request, end, until: end })
    return undefined
  }

  /** @internal */
  keyKeep(owner: string, { request, response }: Required<IdempotencyRecord>, lifetime: number): boolean {
    const key = this.#key()
    if (key && key.owner !== owner) return false
    const end = Date.now() + lifetime
    this.#write<Key>({ owner, request, response, end, until: end })
    return true
  }

  /** @internal */
  keyRelease(owner: string): void {
    const key = this.#key()
    if (key?.owner === owner && key.response === undefined) this.ctx.storage.kv.delete('kept')
  }

  /** @internal */
  entryRead(): { value: string; tags: readonly TagStamp[] } | undefined {
    const entry = this.#read<Entry>()
    if (entry?.value === undefined || entry.end <= Date.now()) return undefined
    return { value: entry.value, tags: entry.tags }
  }

  /** @internal Writes nothing: a claim is what the entry was, and holds as long as that does not change. */
  entryClaim(): EntryClaim {
    return { version: this.#read<Entry>()?.version, at: Date.now() }
  }

  /** @internal Stores a value, with `claim` only when nothing was set or deleted since. */
  entryWrite(value: string, ttl: number, tags: readonly TagStamp[], claim?: EntryClaim): void {
    const now = Date.now()
    let version: string | undefined = randomUUID()
    if (claim) {
      if (now - claim.at >= CLAIM_HOLDS || this.#read<Entry>()?.version !== claim.version) return
      // Of two loads the later one stays. What the first one read may be older than a dropped tag.
      version = claim.version
    }
    const end = now + Math.min(ttl, LONGEST_ENTRY)
    this.#write<Entry>({ version, value, tags, end, until: Math.max(end, now + VERSION_KEPT) + LINGER })
  }

  /** @internal */
  entryDelete(): void {
    // Also when there is none: a load may be on its way.
    this.#write<Entry>({ version: randomUUID(), tags: [], end: 0, until: Date.now() + VERSION_KEPT + LINGER })
  }

  /** @internal */
  tagRead(): string | undefined {
    return this.#read<Tag>()?.version
  }

  /** @internal */
  tagDrop(): void {
    this.#write<Tag>({ version: randomUUID(), until: Date.now() + TAG_KEPT })
  }

  /** @internal Called by Cloudflare. Without it, each key that was ever used would be paid for for ever. */
  async alarm(): Promise<void> {
    this.#alarm = null
    const row = this.ctx.storage.kv.get('kept')
    if (!this.#known(row)) {
      // Refused by every method, but `until` means the same in each version. A day more, for the version
      // that wrote it to come back.
      const { until } = row as { until?: unknown }
      const end = typeof until === 'number' ? until + DAY : Number.POSITIVE_INFINITY
      if (end > Date.now()) return this.#wakeAt(end)
      await this.ctx.storage.deleteAll()
      return
    }
    const kept = this.#read<Kept>()
    if (kept && kept.until > Date.now()) return this.#wakeAt(kept.until)
    this.#hits = undefined
    // Not only the row: an object without any storage is no more.
    await this.ctx.storage.deleteAll()
  }

  #key(): Key | undefined {
    const key = this.#read<Key>()
    return key && key.end > Date.now() ? key : undefined
  }

  #read<T extends Kept>(): T | undefined {
    const row = this.ctx.storage.kv.get('kept')
    if (!this.#known(row)) {
      throw new Error(
        `hino: HinoStore: the row of this object has version ${(row as { v?: unknown }).v}, and this version of ` +
          `hinojs knows only ${ROW}. A newer one wrote it: deploy that one again, in each Worker that shares the class.`,
      )
    }
    return row as T | undefined
  }

  #known(row: unknown): boolean {
    return row === undefined || (row as { v?: unknown }).v === ROW
  }

  #write<T extends Kept>(kept: T): void {
    this.ctx.storage.kv.put('kept', { ...kept, v: ROW })
    // One that rings too early is set again then: to move it each time would be a second write.
    if (this.#alarm !== null) return
    const set = this.#wakeAt(kept.until).catch((error) => {
      // What was asked for is done all the same. The next write asks for the alarm again.
      console.error('hino: HinoStore: the alarm that removes the row of this object was not set', error)
    })
    this.ctx.waitUntil(set)
  }

  async #wakeAt(time: number): Promise<void> {
    // Cloudflare refuses a time that is too far off. One that rings too early is set again.
    const at = Math.min(time, Date.now() + LONGEST_ENTRY)
    this.#alarm = at
    try {
      await this.ctx.storage.setAlarm(at)
    } catch (error) {
      if (this.#alarm === at) this.#alarm = null
      throw error
    }
  }
}
