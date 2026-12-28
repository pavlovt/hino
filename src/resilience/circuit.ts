/**
 * @internal The one call that tries what was left to rest, while the others do not wait. One that runs for
 * longer than `patience` is lost, and the next may try: Cloudflare can end a request in the middle of it,
 * and nothing after its `await` runs then.
 */
export class Probe {
  readonly #patience: number
  #running: { since: number } | undefined

  constructor(patience: number) {
    this.#patience = patience
  }

  get runs(): boolean {
    return this.#running !== undefined && performance.now() - this.#running.since <= this.#patience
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
 * `closed`: calls go through. `open`: they are refused. `half-open`: the rest is over, and one call at a
 * time tries whether it goes well again.
 */
export type CircuitState = 'closed' | 'open' | 'half-open'

/**
 * @internal What a call has shown. `unknown` says nothing, such as one that its caller has broken off.
 * `refused` is an error that came in time: an answer, unless the call began before the circuit last opened.
 * Then it may be the connection that broke, and says nothing about how it is now.
 */
export type Outcome = 'answered' | 'refused' | 'failed' | 'unknown'

/**
 * @internal The counting of a circuit breaker, without its errors: `circuitBreaker` and the `StoreGate` of
 * the stores are made of it. After `most` failures in a row nobody calls for `rest` milliseconds.
 */
export class Circuit {
  readonly #most: number
  readonly #rest: number
  readonly #probe: Probe
  readonly #forgetsOld: boolean
  #failures = 0
  /** How often it has opened. */
  #opened = 0
  // By a clock that nobody sets back: it would refuse for as long.
  #restsUntil: number | undefined

  /**
   * `patience` is how long the one call that tries keeps the others away. With `forgetsOld`, a call that began
   * before the circuit last opened says nothing when it ends: many were on their way then, and one slow
   * answer would close it, and each late failure make the rest longer.
   */
  constructor(most: number, rest: number, patience: number, forgetsOld = false) {
    this.#most = most
    this.#rest = rest
    this.#probe = new Probe(patience)
    this.#forgetsOld = forgetsOld
  }

  get state(): CircuitState {
    if (this.#restsUntil === undefined) return 'closed'
    return performance.now() < this.#restsUntil ? 'open' : 'half-open'
  }

  /**
   * `undefined` when a call may go through, and else for how many milliseconds none may. 0 while another
   * call tries, since nobody knows when that ends.
   */
  refuses(): number | undefined {
    if (this.#restsUntil === undefined) return undefined
    const left = this.#restsUntil - performance.now()
    if (left > 0) return left
    return this.#probe.runs ? 0 : undefined
  }

  /** For a call that `refuses` lets through. Tell what this returns how it ended. */
  begin(): (outcome: Outcome) => void {
    const end = this.#restsUntil === undefined ? undefined : this.#probe.begin()
    const opened = this.#opened
    return (outcome) => {
      end?.()
      const isOld = opened !== this.#opened
      if (outcome === 'unknown' || (isOld && (this.#forgetsOld || outcome === 'refused'))) return
      this.#failures = outcome === 'failed' ? this.#failures + 1 : 0
      const opens = this.#failures >= this.#most
      if (opens) this.#opened++
      this.#restsUntil = opens ? performance.now() + this.#rest : undefined
    }
  }
}
