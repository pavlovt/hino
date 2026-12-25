/** Errors that whoever threw them has logged, or left out of the log on purpose. */
const LOGGED = new WeakSet<object>()

/** @internal For an error that would otherwise be logged for each request of a flood. */
export function alreadyLogged<T extends Error>(error: T): T {
  LOGGED.add(error)
  return error
}

/** @internal */
export const isLogged = (error: Error): boolean => LOGGED.has(error)
