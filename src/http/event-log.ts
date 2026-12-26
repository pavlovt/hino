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
    this.#events.delete(this.#last - this.#size)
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
    // The oldest one that is kept is `#last - #size + 1`.
    const check = () => {
      if (position < 0 || next <= this.#last - this.#size) {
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
