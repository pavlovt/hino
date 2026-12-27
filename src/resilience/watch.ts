import type { CircuitState } from './circuit.js'

/** @internal Who is told of the attempts and the circuits: `otel()`, which puts them into the trace. */
export interface CallWatcher {
  /** Runs an attempt of `retry` once, and returns or throws what it does. */
  attempt<T>(name: string, attempt: number, run: () => Promise<T>): Promise<T>
  /** The state of a circuit has changed. */
  circuit(name: string, state: CircuitState): void
}

// Not of one app: `retry` is a function, and does not know in which app it runs.
const watchers: CallWatcher[] = []

/** @internal The one who came last, since each would tell the same. Without one, this is all that it costs. */
export const watching = (): CallWatcher | undefined => watchers.at(-1)

/** @internal Watches until the function that is returned is called. */
export function watchCalls(watcher: CallWatcher): () => void {
  watchers.push(watcher)
  return () => {
    const at = watchers.indexOf(watcher)
    if (at >= 0) watchers.splice(at, 1)
  }
}
