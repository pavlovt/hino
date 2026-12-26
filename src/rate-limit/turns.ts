/**
 * How long a request may be at the guards before its turn goes to the next one, and how long one
 * waits for a turn. The same time for both, so that the first who wait always get one.
 */
const LONGEST = 10_000
/** How many may wait at one key. */
const MOST_WAITING = 1_000

/** A request that is at the guards. */
export interface Turn {
  readonly place: Place
  readonly since: number
  /** The guards are done with it. A turn that was given on is over, and not decided. */
  decided: boolean
}

interface Waiter {
  readonly since: number
  /** Without a turn it is told to come again. */
  settle(turn: Turn | undefined): void
}

interface Place {
  readonly key: string
  readonly most: number
  /** Both with the oldest first. */
  readonly running: Set<Turn>
  readonly waiting: Set<Waiter>
  /** Only while somebody waits: a request that finds a free turn costs no timer. */
  timer?: ReturnType<typeof setTimeout> | undefined
}

/** Lets so many requests of one key be at the guards at a time, and the others wait. */
export class Turns {
  /** Those where a request is at the guards now. */
  readonly #places = new Map<string, Place>()

  /**
   * A turn, or the wait for one. `undefined` when there is none: too many wait, the wait was too
   * long, or the client has left.
   */
  enter(key: string, most: number, client: () => AbortSignal): Turn | Promise<Turn | undefined> | undefined {
    let place = this.#places.get(key)
    if (!place) {
      place = { key, most, running: new Set(), waiting: new Set() }
      this.#places.set(key, place)
    }
    if (place.running.size >= most) this.#expire(place)
    if (place.running.size < most) return this.#give(place)
    if (place.waiting.size >= MOST_WAITING) return undefined
    return this.#wait(place, client())
  }

  /** The turn is over, if it was not given on before. */
  leave(turn: Turn): void {
    const { place } = turn
    if (!place.running.delete(turn)) return
    this.#next(place)
    if (place.running.size === 0) this.#places.delete(place.key)
  }

  #give(place: Place): Turn {
    const turn = { place, since: performance.now(), decided: false }
    place.running.add(turn)
    return turn
  }

  #next(place: Place): void {
    for (const waiter of place.waiting) {
      if (place.running.size >= place.most) return
      waiter.settle(this.#give(place))
    }
  }

  /** Gives on the turns that are too old: their guards may never end. */
  #expire(place: Place): void {
    const now = performance.now()
    for (const turn of place.running) {
      if (now - turn.since < LONGEST) break
      place.running.delete(turn)
    }
    this.#next(place)
  }

  #wait(place: Place, client: AbortSignal): Promise<Turn | undefined> | undefined {
    if (client.aborted) return undefined
    return new Promise((resolve) => {
      const leaves = () => waiter.settle(undefined)
      const waiter: Waiter = {
        since: performance.now(),
        settle(turn) {
          place.waiting.delete(waiter)
          client.removeEventListener('abort', leaves)
          if (place.waiting.size === 0) {
            clearTimeout(place.timer)
            place.timer = undefined
          }
          resolve(turn)
        },
      }
      client.addEventListener('abort', leaves)
      place.waiting.add(waiter)
      if (!place.timer) this.#watch(place)
    })
  }

  /** Looks again when the oldest turn, or the longest wait, is over. */
  #watch(place: Place): void {
    const [turn] = place.running
    const [waiter] = place.waiting
    const first = Math.min(turn!.since, waiter!.since)
    place.timer = setTimeout(
      () => {
        place.timer = undefined
        this.#expire(place)
        const now = performance.now()
        for (const waiting of place.waiting) {
          if (now - waiting.since < LONGEST) break
          waiting.settle(undefined)
        }
        if (place.waiting.size > 0) this.#watch(place)
      },
      Math.max(1, first + LONGEST - performance.now()),
    )
  }
}
