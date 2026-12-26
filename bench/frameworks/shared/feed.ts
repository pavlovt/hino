// The source of `GET /feed`, the server-sent events. An event is sent when the measuring process asks for
// it (`ask('publish')`), so it decides when 1,000 clients are to be served, and no timer runs beside.

export interface FeedEvent {
  id: number
  event: 'ready' | 'price'
  data: { price: number }
}

export class Feed {
  #last = 0
  readonly #readers = new Set<Reader>()

  get readers(): number {
    return this.#readers.size
  }

  /** To everybody who listens. Returns to how many. */
  publish(): number {
    const id = ++this.#last
    for (const reader of this.#readers) reader.push({ id, event: 'price', data: { price: 100 + id } })
    return this.#readers.size
  }

  /**
   * Begins with an event `ready`, so that every variant sends its headers at once. It ends with the
   * signal, or with `return()`, which is what leaving a `for await` calls.
   */
  subscribe(signal?: AbortSignal): AsyncIterableIterator<FeedEvent, undefined> {
    const reader = new Reader(() => this.#readers.delete(reader))
    this.#readers.add(reader)
    reader.push({ id: this.#last, event: 'ready', data: { price: 100 + this.#last } })
    if (signal?.aborted) reader.return()
    else signal?.addEventListener('abort', () => reader.return(), { once: true })
    return reader
  }
}

class Reader implements AsyncIterableIterator<FeedEvent, undefined> {
  #waiting: ((result: IteratorResult<FeedEvent, undefined>) => void) | undefined
  #ended = false
  readonly #queue: FeedEvent[] = []
  readonly #left: () => void

  constructor(left: () => void) {
    this.#left = left
  }

  push(event: FeedEvent): void {
    if (!this.#waiting) {
      this.#queue.push(event)
      return
    }
    this.#waiting({ done: false, value: event })
    this.#waiting = undefined
  }

  async next(): Promise<IteratorResult<FeedEvent, undefined>> {
    if (this.#ended) return { done: true, value: undefined }
    const value = this.#queue.shift()
    if (value) return { done: false, value }
    return new Promise((resolve) => {
      this.#waiting = resolve
    })
  }

  async return(): Promise<IteratorResult<FeedEvent, undefined>> {
    if (!this.#ended) {
      this.#ended = true
      this.#left()
      this.#waiting?.({ done: true, value: undefined })
    }
    return { done: true, value: undefined }
  }

  [Symbol.asyncIterator]() {
    return this
  }
}
