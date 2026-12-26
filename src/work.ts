import { forLog } from './error-for-log.js'
import type { Logger } from './logger.js'

/**
 * A piece of work that a plugin runs for the application: a job of a queue, a tick of a
 * schedule, an event's listener, a message of a socket. What {@link Plugin.aroundWork} is told about it.
 */
export interface Work {
  /**
   * What it is: `queue.add` (a job is stored), `queue.job` (a consumer runs one),
   * `schedule.run`, `event.listener`, `event.emit` (an event is written to the outbox),
   * `socket.message` or `task` (a task of `hinojs/tasks`). More may come.
   */
  readonly kind: string
  /**
   * The name of the queue, the scheduled job or the event; for a message the route's pattern and
   * the event. From the code, so there are few.
   */
  readonly name: string
  /**
   * True for work that a timer or a message started. It has nothing to do with the code that
   * happens to run just before it, so whatever that code left in an `AsyncLocalStorage` is not
   * about this work.
   */
  readonly detached: boolean
  /**
   * Strings that travel beside a job, from `queue.add` to its `queue.job`, and beside an event of
   * the outbox, from `event.emit` to its `event.listener`. In the first a plugin adds to them; in
   * the second it finds what was added there. The payload does not have them.
   */
  readonly headers?: Record<string, string> | undefined
  /** What else is known, such as the job's `id` and `attempt`. May have many values. */
  readonly details?: Readonly<Record<string, string | number | undefined>>
}

/**
 * Runs `run` once and returns what it returns; an error of `run` is thrown on. The work and its
 * result do not depend on it: when it fails, or does not call `run`, Hino logs that and runs the
 * work itself, and a second call of `run` is refused.
 */
export type AroundWork = <T>(work: Work, run: () => Promise<T>) => Promise<T>

/**
 * @internal Runs `run` once, inside `call`, which is a plugin's. The outcome is always that of
 * `run`: whatever `call` does wrong is logged as the fault of `who`.
 */
export async function runInside<T>(
  who: string,
  logger: Logger,
  call: (run: () => Promise<T>) => unknown,
  run: () => Promise<T>,
): Promise<T> {
  const state: { running?: Promise<T>; refusal?: Error } = {}
  const once = (): Promise<T> => {
    // Neither promise may be left without a handler: the plugin may not look at what it got.
    if (state.running) {
      // Once in the log, however often it is called.
      if (!state.refusal) {
        state.refusal = new Error('run() was called a second time, which is refused')
        logger.error(`${who} failed`, { error: forLog(state.refusal) })
      }
      const refused = Promise.reject<T>(state.refusal)
      refused.catch(() => {})
      return refused
    }
    state.running = (async () => run())()
    state.running.catch(() => {})
    return state.running
  }

  let failure: { error: unknown } | undefined
  try {
    await call(once)
    if (!state.running) failure = { error: new Error('It returned without calling run()') }
  } catch (error) {
    // The refusal is in the log already.
    if (error !== state.refusal || !state.refusal) failure = { error }
  }
  if (failure && !state.running) {
    logger.error(`${who} failed`, { error: forLog(failure.error) })
    failure = undefined
  }
  try {
    return await (state.running ?? once())
  } catch (error) {
    if (failure?.error === error) failure = undefined
    throw error
  } finally {
    if (failure) logger.error(`${who} failed`, { error: forLog(failure.error) })
  }
}
