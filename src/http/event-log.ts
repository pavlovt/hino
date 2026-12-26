import { GoneException } from './exceptions.js'
import { SseId, type SseMessage, sse } from './sse.js'

export interface EventLogReadOptions<T> {
  /** What this reader gets. The events that it leaves out still move the reader's position. */
  filter?: (data: T, event: string | undefined) => boolean
  /** Milliseconds between two ids without data. 15 seconds by default. */
  heartbeat?: number
}

/**
 * The last events of a feed, so that a client that comes back with `Last-Event-ID` gets what
 * it missed. `add()` gives each event an id; an `@Sse()` route yields `read()`, with `yield*`.
 * The replay and the live events are read from the one list, so there is no gap between them in
 * which an event could be lost or sent twice.
 *
 * It is in the memory of one process. An id of another instance, or of the process before a
 * restart, is refused like one that is too old.
 */
export class EventLog<T> {
  readonly #size: number
  readonly #events = new Map<number, SseMessage<T>>()
  readonly #waiting = new Set<() => void>()
  /** Tells the ids of this log from those of any other. */
  readonly #epoch = crypto.randomUUID().slice(0, 8)
  #last = 0
  /** The number of the oldest event that is kept, or of the next one when none is. */
  #first = 1

  /** `size` is how many events are kept, 1000 by default. */
  constructor({ size = 1000 }: { size?: number } = {}) {
    if (!Number.isSafeInteger(size) || size < 1) {
      throw new Error(`hino: new EventLog(): size must be a whole number above 0, not ${size}.`)
    }
    this.#size = size
  }

  /**
   * The id of the newest event. Send it with the state that a client loads first: a stream
   * that it opens with this id as `Last-Event-ID` begins right after that state.
   */
  get lastId(): string {
    return `${this.#epoch}-${this.#last}`
  }

  /** Keeps the event, wakes the readers, and returns the event's id. */
  add(data: T, event?: string): string {
    const id = `${this.#epoch}-${++this.#last}`
    this.#events.set(this.#last, sse({ data, id, ...(event === undefined ? {} : { event }) }))
    if (this.#events.size > this.#size) this._forgetOldest()
    for (const wake of this.#waiting) wake()
    this.#waiting.clear()
    return id
  }

  /**
   * The events after `lastEventId` that pass `filter`, then each new one until `signal`
   * aborts. Without an id, only the new ones. An id that the log cannot continue from, and a
   * reader so slow that the log has dropped what it was to get next, are a `410 Gone`: the
   * client has missed events, and has to load the state again.
   *
   * Between the events come ids without data (`SseId`): one at once, and one every
   * `heartbeat` milliseconds with the id of the newest event that was dealt with. They move
   * the client's `Last-Event-ID` past what `filter` left out, and keep the connection open.
   * Yield them as they are.
   */
  read(
    lastEventId: string | undefined,
    signal: AbortSignal,
    { filter, heartbeat = 15_000 }: EventLogReadOptions<T> = {},
  ): AsyncGenerator<SseMessage<T> | SseId> {
    // A timer takes no longer delay than this, and would fire at once instead.
    if (!Number.isSafeInteger(heartbeat) || heartbeat < 1 || heartbeat > 2 ** 31 - 1) {
      throw new Error(`hino: EventLog.read(): heartbeat is a number of milliseconds, not ${heartbeat}.`)
    }
    // Taken now, not at the first event: what is added in between is part of the stream.
    const position = lastEventId ? this.#positionOf(lastEventId) : this.#last
    return this.#read(position, signal, filter, heartbeat)
  }

  /** @internal How many events are kept. */
  get _kept(): number {
    return this.#events.size
  }

  /** @internal Drops the oldest event. A reader that was to get it next is told that it missed some. */
  _forgetOldest(): void {
    this.#events.delete(this.#first++)
  }

  /** @internal Nobody adds to this log any more: a reader that begins now must not wait for it. */
  _close(): void {
    this.#events.clear()
    this.#first = Number.POSITIVE_INFINITY
  }

  #positionOf(id: string): number {
    const [, epoch, number] = /^([0-9a-f]{8})-(0|[1-9]\d{0,15})$/.exec(id) ?? []
    const position = Number(number)
    // An id that this log never gave is not a reason to send everything, or nothing.
    return epoch === this.#epoch && position <= this.#last ? position : -1
  }

  async *#read(
    position: number,
    signal: AbortSignal,
    filter: EventLogReadOptions<T>['filter'],
    heartbeat: number,
  ): AsyncGenerator<SseMessage<T> | SseId> {
    let next = position + 1
    const check = () => {
      if (position < 0 || next < this.#first) {
        throw new GoneException('Events were missed: load the current state, then connect again')
      }
    }
    // Before the first message: while nothing is sent, this is still an HTTP status.
    check()
    let due = false
    let wake: (() => void) | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    const resume = () => wake?.()
    const stop = () => {
      clearInterval(timer)
      resume()
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      if (!signal.aborted) {
        timer = setInterval(() => {
          due = true
          resume()
        }, heartbeat)
      }
      yield new SseId(`${this.#epoch}-${position}`)
      while (true) {
        check()
        // Every event before `next` has been sent or left out, so its id may be given out.
        if (due) {
          due = false
          yield new SseId(`${this.#epoch}-${next - 1}`)
          continue
        }
        if (next <= this.#last) {
          const message = this.#events.get(next++)!
          // `=== true`: a filter that answers with a promise lets nothing through.
          if (!filter || filter(message.data, message.event) === true) yield message
          continue
        }
        if (signal.aborted) return
        await new Promise<void>((resolve) => {
          wake = () => {
            this.#waiting.delete(wake!)
            wake = undefined
            resolve()
          }
          this.#waiting.add(wake)
        })
      }
    } finally {
      clearInterval(timer)
      signal.removeEventListener('abort', stop)
      if (wake) this.#waiting.delete(wake)
    }
  }
}

export interface EventLogsOptions {
  /** How many events each log keeps at most. 1000 by default. */
  size?: number
  /**
   * How many logs without an open stream are kept, 1000 by default. For one more, the one of them
   * that was not used for the longest time goes. A log with an open stream never does, and does not
   * count.
   */
  maxLogs?: number
  /**
   * How many events all the logs keep together, 100000 by default. For one more, the longest log
   * loses its oldest event, whoever adds. The newest event of a log stays.
   */
  maxEvents?: number
}

interface KeyedLog<T> {
  readonly log: EventLog<T>
  streams: number
  /** How many events it keeps, as `#byLength` has it. */
  kept: number
}

/**
 * An {@link EventLog} for each key, such as a tenant, a user or a room. The ids of one say nothing
 * about another, and an id of one is refused by the others. A log is made when its key is first
 * used. One that was dropped answers its old ids with `410 Gone`, as for an id that is too old.
 *
 * Take the key from the caller that a guard let in, never from what a client sends as it is: the
 * key decides whose events are read.
 */
export class EventLogs<T> {
  readonly #size: number
  readonly #maxLogs: number
  readonly #maxEvents: number
  /** The logs without an open stream, the one that was not used for the longest time first. */
  readonly #idle = new Map<string, KeyedLog<T>>()
  /** Goes on from where it was: from the start it would pass all that was taken out before. */
  #oldest = this.#idle.entries()
  /** How many times a log was used since `#oldest` last moved. */
  #still = 0
  readonly #open = new Map<string, KeyedLog<T>>()
  /** The logs by how many events they keep, so that the longest is found without looking at each. */
  readonly #byLength = new Map<number, Set<KeyedLog<T>>>()
  /** No log keeps more than this. */
  #longest = 0
  #events = 0

  constructor({ size = 1000, maxLogs = 1000, maxEvents = 100_000 }: EventLogsOptions = {}) {
    for (const [name, value] of Object.entries({ size, maxLogs, maxEvents })) {
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(`hino: new EventLogs(): ${name} must be a whole number above 0, not ${value}.`)
      }
    }
    this.#size = size
    this.#maxLogs = maxLogs
    this.#maxEvents = maxEvents
  }

  /** The id of the newest event of `key`, to send with the state that a client loads first. */
  lastId(key: string): string {
    return this.#use(key).log.lastId
  }

  /** Keeps the event for `key`, wakes the readers of that key, and returns the event's id. */
  add(key: string, data: T, event?: string): string {
    const entry = this.#use(key)
    const id = entry.log.add(data, event)
    this.#measure(entry)
    while (this.#events > this.#maxEvents && this.#shorten());
    return id
  }

  /** The events of `key`, as {@link EventLog.read} gives them. */
  read(
    key: string,
    lastEventId: string | undefined,
    signal: AbortSignal,
    options?: EventLogReadOptions<T>,
  ): AsyncGenerator<SseMessage<T> | SseId> {
    const entry = this.#use(key)
    return this.#follow(key, entry, entry.log.read(lastEventId, signal, options))
  }

  async *#follow(key: string, entry: KeyedLog<T>, events: AsyncGenerator<SseMessage<T> | SseId>) {
    // Counted once somebody reads: what is never read is never ended either. A log that was
    // dropped before that is in neither map, and refuses the reader.
    if (this.#idle.get(key) === entry) {
      this.#idle.delete(key)
      this.#open.set(key, entry)
    }
    entry.streams++
    try {
      yield* events
    } finally {
      // Its client may be back in a second, so it counts as used now.
      if (--entry.streams === 0 && this.#open.get(key) === entry) {
        this.#open.delete(key)
        this.#keepIdle(key, entry)
      }
    }
  }

  /** The log of `key`, made when there is none, as the one that was used last. */
  #use(key: string): KeyedLog<T> {
    if (typeof key !== 'string' || key === '') {
      throw new Error('hino: EventLogs: the key is empty. It names whose events these are, such as a tenant.')
    }
    const open = this.#open.get(key)
    if (open) return open
    const entry = this.#idle.get(key) ?? { log: new EventLog<T>({ size: this.#size }), streams: 0, kept: 0 }
    this.#keepIdle(key, entry)
    return entry
  }

  #keepIdle(key: string, entry: KeyedLog<T>): void {
    this.#idle.delete(key)
    this.#idle.set(key, entry)
    if (this.#idle.size <= this.#maxLogs) {
      // An iterator that stands still keeps all that the map has thrown away since. A new one
      // passes what was taken out once, so not each time.
      if (++this.#still > this.#idle.size) {
        this.#oldest = this.#idle.entries()
        this.#still = 0
      }
      return
    }
    this.#still = 0
    const [oldest, dropped] = this.#oldest.next().value!
    this.#idle.delete(oldest)
    dropped.log._close()
    this.#measure(dropped)
  }

  /** Counts the events that the log keeps now. */
  #measure(entry: KeyedLog<T>): void {
    const { kept: before, log } = entry
    const now = log._kept
    if (now === before) return
    entry.kept = now
    this.#events += now - before
    const from = this.#byLength.get(before)
    from?.delete(entry)
    if (from?.size === 0) this.#byLength.delete(before)
    if (now === 0) return
    const to = this.#byLength.get(now)
    if (to) to.add(entry)
    else this.#byLength.set(now, new Set([entry]))
    if (now > this.#longest) this.#longest = now
  }

  /** Takes the oldest event of the longest log. `false` when no log has more than one. */
  #shorten(): boolean {
    while (this.#longest > 1 && !this.#byLength.has(this.#longest)) this.#longest--
    if (this.#longest <= 1) return false
    const [longest] = this.#byLength.get(this.#longest)!
    longest!.log._forgetOldest()
    this.#measure(longest!)
    return true
  }
}
