// SQLite's one writer, and the one connection of a file or a memory database: who has it, and who waits.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Logger } from '../logger.js'
import { isBusy } from './sqlite-codes.js'

/** How long a statement or a transaction waits for its turn before it is refused, in milliseconds. */
const WAIT = 10_000

/**
 * The database was not free in time: a transaction of this process had it, or another process wrote to the
 * file. Nothing was done, except by `executeMultiple()` or `sync()` of a libSQL client, where the message says
 * that a part may be stored. `databaseErrors()` turns it into a 503.
 */
export class DatabaseBusyError extends Error {
  override name = 'DatabaseBusyError'
  readonly code = 'SQLITE_BUSY'
}

interface Waiter {
  resolve(): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

export interface GateOptions {
  /** A small query past the queue, for the health check. */
  probe: () => unknown
  /** Done before the first work, by whoever comes first, and again when it failed. */
  first?: () => unknown
  /** After the driver has refused something with a busy code, while nothing else has the database. */
  refused?: () => unknown
  /** After a transaction, however it ended. What it returns is wrong with the connection, for the log. */
  left?: () => string | undefined
}

/**
 * One at a time, in the order of asking: a statement for as long as it runs, a transaction until it has
 * ended. A statement that ran beside a transaction on its connection would be a part of it, and would be
 * rolled back with it after its caller was told that it is stored.
 */
export class Gate {
  /** Where a slow transaction and a broken connection are reported. */
  #log: Pick<Logger, 'warn' | 'error'> | undefined
  readonly #options: GateOptions
  #wait = WAIT
  readonly #waiting = new Set<Waiter>()
  /** The transaction that the code runs in, as far as the context has not been lost on the way. */
  readonly #inside = new AsyncLocalStorage<{ open: boolean }>()
  #held = false
  /** When the transaction that has the database began. */
  #since: number | undefined
  #isReady = false
  #isClosed = false

  constructor(options: GateOptions) {
    this.#options = options
  }

  /** Of the application: who may wait for how long, and where it is told. */
  use(log: Pick<Logger, 'warn' | 'error'>, wait = WAIT): void {
    if (!(wait > 0 && wait < 2 ** 31)) throw new Error('hino: `wait` is a number of milliseconds above 0.')
    this.#log = log
    this.#wait = wait
  }

  /** Whether the code runs in a transaction that has the database. */
  get inside(): boolean {
    return this.#inside.getStore()?.open === true
  }

  /** One statement. A busy driver has done nothing, so the statement is tried again when its turn comes again. */
  run<T>(work: () => T | PromiseLike<T>): Promise<T> {
    return this.#take(work, isBusy)
  }

  /** Work of several steps, each stored by itself: `run` would do again what the driver did before it was busy. */
  once<T>(name: string, work: () => T | PromiseLike<T>): Promise<T> {
    let hasBegun = false
    const steps = async () => {
      hasBegun = true
      try {
        return await work()
      } catch (error) {
        if (!isBusy(error)) throw error
        await this.#refused()
        throw new DatabaseBusyError(
          `hino: another process had the SQLite database during ${name}(). What came before that may be ` +
            'stored, so it was not done again.',
          { cause: error },
        )
      }
    }
    return this.#take(steps, (error) => !hasBegun && isBusy(error))
  }

  /** `open` begins the transaction and calls `begun`. From then on it is never repeated here. */
  transaction<T>(open: (begun: () => void) => Promise<T>): Promise<T> {
    let hasBegun = false
    const work = async () => {
      const holder = { open: true }
      // While there is still time to see it: at twice this, the others are refused.
      const ms = this.#wait / 2
      const long = setTimeout(() => {
        this.#log?.warn(
          'A transaction has had the SQLite database for a long time, and every other query waits for it',
          { ms },
        )
      }, ms)
      long.unref?.()
      this.#since = performance.now()
      try {
        return await this.#inside.run(holder, () =>
          open(() => {
            hasBegun = true
          }),
        )
      } finally {
        holder.open = false
        this.#since = undefined
        clearTimeout(long)
        const wrong = this.#options.left?.()
        if (wrong !== undefined) this.#log?.error(wrong)
      }
    }
    return this.#take(work, (error) => !hasBegun && isBusy(error))
  }

  /**
   * Never waits behind anyone. While the database is in use it is there; once a transaction has it for longer
   * than others wait, every query is refused, and that is not healthy.
   */
  async health(): Promise<void> {
    if (this.#since !== undefined && performance.now() - this.#since > this.#wait) {
      throw new DatabaseBusyError(`hino: a transaction has the database for more than ${this.#wait} ms.`)
    }
    // It has the queue in this same moment, so that no transaction can come in between.
    if (!this.#held) await this.run(this.#options.probe)
  }

  /** The connection is gone: whoever waits hears it now, and not after the time is up. */
  close(): void {
    this.#isClosed = true
    for (const { reject, timer } of this.#waiting) {
      clearTimeout(timer)
      reject(isClosed())
    }
    this.#waiting.clear()
  }

  async #take<T>(work: () => T | PromiseLike<T>, again: (error: unknown) => boolean): Promise<T> {
    if (this.inside) {
      throw new Error(
        'hino: `root` was used inside transaction(). SQLite has one connection, so this would wait for the ' +
          'transaction that it is called in. Use `db`.',
      )
    }
    const until = performance.now() + this.#wait
    for (let pause = 1; ; pause = Math.min(pause * 2, 50)) {
      const waited = await this.#enter(until)
      let refusal: unknown
      try {
        // `close()` may have come between the turn and now, when it was not among those that waited.
        if (waited && this.#isClosed) throw isClosed()
        if (!this.#isReady) {
          await this.#options.first?.()
          this.#isReady = true
        }
        return await work()
      } catch (error) {
        if (!again(error)) throw error
        refusal = error
        await this.#refused()
      } finally {
        this.#leave()
      }
      // Not in the driver, whose waiting would hold up the whole process.
      const ms = pause * (0.5 + Math.random() / 2)
      if (performance.now() + ms >= until) {
        throw new DatabaseBusyError(
          `hino: another process had the SQLite database for ${this.#wait} ms. Nothing was done.`,
          { cause: refusal },
        )
      }
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
  }

  async #refused(): Promise<void> {
    if (!this.#isClosed) await this.#options.refused?.()
  }

  /** Whether it had to wait for its turn. */
  async #enter(until: number): Promise<boolean> {
    if (this.#isClosed) throw isClosed()
    if (!this.#held) {
      this.#held = true
      return false
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(waiter)
        reject(
          new DatabaseBusyError(
            `hino: the SQLite database was not free for ${this.#wait} ms, because a transaction has it. ` +
              'Nothing was done. Keep what is slow and is not the database outside of transaction().',
          ),
        )
      }, until - performance.now())
      const waiter: Waiter = { resolve, reject, timer }
      this.#waiting.add(waiter)
    })
    return true
  }

  /** Gives the database to the one that has waited longest, so that nobody can come in between. */
  #leave(): void {
    const [next] = this.#waiting
    if (!next) {
      this.#held = false
      return
    }
    this.#waiting.delete(next)
    clearTimeout(next.timer)
    next.resolve()
  }
}

const isClosed = () => new Error('hino: the SQLite database is closed.')

/** Whether the queue refused it, so that it has waited already. Drizzle puts the errors of a query into its own. */
export function hasWaited(error: unknown): boolean {
  for (let at = error, depth = 0; at instanceof Error && depth < 6; at = at.cause, depth++) {
    if (at instanceof DatabaseBusyError) return true
  }
  return false
}

/** By the client, so that two databases on one client share it. */
export const gates = new WeakMap<object, Gate>()
