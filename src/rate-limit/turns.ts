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

  /**
   * Whoever gives a turn on only settles a promise. The timer and the listener are of the request that
   * waits, which begins and ends them by itself: Cloudflare lets no other request touch them.
   */
  async #wait(place: Place, client: AbortSignal): Promise<Turn | undefined> {
    if (client.aborted) return undefined
    let resolve!: (turn: Turn | undefined) => void
    const given = new Promise<Turn | undefined>((settle) => (resolve = settle))
    const waiter: Waiter = {
      since: performance.now(),
      settle(turn) {
        place.waiting.delete(waiter)
        resolve(turn)
      },
    }
    let timer: ReturnType<typeof setTimeout>
    // Looks again when the oldest turn, or this wait, is over.
    const watch = () => {
      const [turn] = place.running
      const first = Math.min(turn?.since ?? waiter.since, waiter.since)
      timer = setTimeout(
        () => {
          this.#expire(place)
          if (!place.waiting.has(waiter)) return
          if (performance.now() - waiter.since >= LONGEST) waiter.settle(undefined)
          else watch()
        },
        Math.max(1, first + LONGEST - performance.now()),
      )
    }
    const leaves = () => waiter.settle(undefined)
    client.addEventListener('abort', leaves)
    place.waiting.add(waiter)
    watch()
    try {
      return await given
    } finally {
      clearTimeout(timer!)
      client.removeEventListener('abort', leaves)
    }
  }
}
