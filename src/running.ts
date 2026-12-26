/**
 * How long a closing app waits for requests that nobody waits for any more. It leaves the other
 * half of `closeTimeout`, by default, to the queue consumers and the shutdown hooks.
 */
const DRAIN = 5_000

/**
 * @internal The requests that are between the claim of a key in a store and the end of their work. A
 * server waits for connections, and a client that has left has none, so the app waits for these.
 */
export class Running {
  /** The key of each, by owner. */
  readonly #keys = new Map<string, string>()
  /** Called when none is left. Set once the app closes. */
  #drained: (() => void) | undefined

  /** `false` once the app closes: the request must not start. */
  begin(owner: string, key: string): boolean {
    if (this.#drained) return false
    this.#keys.set(owner, key)
    return true
  }

  end(owner: string): void {
    this.#keys.delete(owner)
    if (this.#keys.size === 0) this.#drained?.()
  }

  /** Lets none begin from now on, and waits for the rest. Returns the keys of those that did not end. */
  async drain(): Promise<string[]> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((resolve) => {
      this.#drained = resolve
      if (this.#keys.size === 0) return resolve()
      timer = setTimeout(resolve, DRAIN)
    })
    clearTimeout(timer)
    return [...this.#keys.values()]
  }
}
