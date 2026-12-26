/**
 * How long a store may take to answer. A client that waits for a server that is down would
 * otherwise hold the caller until the server is back.
 */
export const STORE_WAIT = 1_000

/** So many calls in a row without an answer mean that the store hangs, and not one call. */
const MOST_LATE = 3
/** How long a store that hangs is left alone. */
const REST = 1_000

/** @internal */
export class LateError extends Error {}

/** @internal The store was not asked, so there is nothing to take back. */
export class StoreRestsError extends Error {}

/** @internal What a store answers, or an error when it takes longer than `ms`. */
export async function answerOf<T>(answer: T | PromiseLike<T>, ms = STORE_WAIT): Promise<T> {
  // The stores in memory answer at once.
  if (typeof (answer as PromiseLike<T> | undefined)?.then !== 'function') return answer
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new LateError(`The store did not answer in ${Math.round(ms)} ms`)),
          ms,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @internal The one call that tries a store which was left to rest, while the others do not wait. One that
 * runs for longer than a store may take is lost, and the next may try: Cloudflare can end a request in the
 * middle of it, and nothing after its `await` runs then.
 */
export class Probe {
  #running: { since: number } | undefined

  get runs(): boolean {
    return this.#running !== undefined && performance.now() - this.#running.since <= STORE_WAIT
  }

  /** Call what this returns at its end. One that was lost does not end a later one. */
  begin(): () => void {
    const mine = { since: performance.now() }
    this.#running = mine
    return () => {
      if (this.#running === mine) this.#running = undefined
    }
  }
}

/**
 * @internal Asks a store for what nobody may go on without: when it hangs, callers are refused at
 * once, and not each after a second, and their commands do not pile up in its client. It never
 * answers in the store's place. Not for what must be tried in any case, such as giving a lock back.
 */
export class StoreGate {
  #late = 0
  #restsUntil: number | undefined
  readonly #probe = new Probe()

  async ask<T>(call: () => T | PromiseLike<T>): Promise<T> {
    const rests = this.#restsUntil !== undefined
    // By a clock that nobody sets back: it would refuse for as long.
    if (rests && (this.#probe.runs || performance.now() < this.#restsUntil!)) {
      throw new StoreRestsError('The store has not answered lately, and was not asked')
    }
    const end = rests ? this.#probe.begin() : undefined
    let late = false
    try {
      return await answerOf(call())
    } catch (error) {
      late = error instanceof LateError
      throw error
    } finally {
      end?.()
      // An error is an answer too, and holds nobody.
      this.#late = late ? this.#late + 1 : 0
      this.#restsUntil = this.#late >= MOST_LATE ? performance.now() + REST : undefined
    }
  }
}

/** @internal The one command of a Redis client that the stores use. An ioredis instance fits. */
export interface RedisScripts {
  eval(script: string, keys: number, ...keysAndArguments: Array<string | number>): Promise<unknown>
}
