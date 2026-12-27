/** @internal How often, and after what pauses, {@link repeat} calls again. */
export interface Repeats {
  /** How many calls in all, with the first. */
  attempts: number
  /** The longest pause before the second call, in milliseconds. It doubles for each one after that. */
  backoff: number
  /** What the pause does not grow beyond. */
  maxBackoff: number
  /** Whether an error is worth another call. */
  when: (error: unknown) => boolean
  /** Ends a pause, and there is no other call then. */
  signal?: AbortSignal
  /** The milliseconds that are left. A pause that does not fit is not begun. */
  left?: () => number
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/**
 * @internal Calls until it goes well, and throws the last error when it does not. Each pause is a random
 * part of its longest, so that callers that failed together do not come again together. `retry` is made
 * of it, and Hino's own repeated calls, which are not seen in a trace.
 */
export async function repeat<T>(call: (attempt: number) => T | PromiseLike<T>, repeats: Repeats): Promise<T> {
  const { attempts, backoff, maxBackoff, when, signal, left } = repeats
  for (let attempt = 1; ; attempt++) {
    try {
      return await call(attempt)
    } catch (error) {
      if (signal?.aborted || attempt >= attempts || !when(error)) throw error
      const pause = Math.random() * Math.min(backoff * 2 ** (attempt - 1), maxBackoff)
      if (left && left() <= pause) throw error
      await sleep(pause, signal)
    }
  }
}
