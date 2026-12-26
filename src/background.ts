/** How the platform is told of work that goes on after the answer. Without one the process stays. */
let keep: ((work: Promise<unknown>) => void) | undefined
let running: () => object | undefined = () => undefined

/**
 * @internal For the entry of a platform that stops what still runs once a request is answered, such as
 * Cloudflare Workers: `by` is given each piece of work that goes on, and it never rejects. `invocation`
 * is an object that stands for the call that runs.
 */
export function keepBackground(
  by: (work: Promise<unknown>) => void,
  invocation: () => object | undefined = () => undefined,
): void {
  keep = by
  running = invocation
}

/**
 * @internal The one call of the platform, a request or a job, in which this code runs, on a platform that
 * takes back with its end what was opened in it. `undefined` where a connection may be kept.
 */
export const invocation = (): object | undefined => running()

/**
 * @internal What `make` returns, made when it is first asked for: once for each invocation on such a
 * platform, and once in all elsewhere. For what holds a connection.
 */
export function onePerInvocation<T extends object>(make: () => T): { get(): T; made(): T | undefined } {
  const each = new WeakMap<object, T>()
  let one: T | undefined
  return {
    get() {
      const now = invocation()
      if (!now) {
        one ??= make()
        return one
      }
      let its = each.get(now)
      if (!its) {
        its = make()
        each.set(now, its)
      }
      return its
    },
    made: () => one,
  }
}

const over = () => {}

/** @internal Says that `work` goes on, though the request may not wait for it. Returns `work`. */
export function background<T>(work: Promise<T>): Promise<T> {
  keep?.(work.then(over, over))
  return work
}

/** @internal The same for work that has no promise of its own: call what this returns at its end. */
export function holdBackground(): (() => void) | undefined {
  if (!keep) return undefined
  let end: (() => void) | undefined
  keep(new Promise<void>((resolve) => (end = resolve)))
  return end
}
