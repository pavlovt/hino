import type { Plugin } from '../app.js'
import { inject } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import { ConflictException, ServiceUnavailableException } from '../http/exceptions.js'
import { Logger } from '../logger.js'
import { answerOf, STORE_WAIT, StoreGate, StoreRestsError } from '../store-call.js'
import { type LockStore, memoryStore } from './store.js'

export { type LockStore, memoryStore, type RedisStoreClient, redisStore } from './store.js'

/** Another has the lock, and still had it when the `wait` was over. The work did not run. */
export class LockHeldError extends Error {
  override name = 'LockHeldError'
  constructor(readonly lock: string) {
    super(`The lock "${lock}" is held by another`)
  }
}

/** The store of the locks failed or did not answer, so nobody knows who has the lock. The work did not run. */
export class LockUnavailableError extends Error {
  override name = 'LockUnavailableError'
  constructor(
    readonly lock: string,
    options?: ErrorOptions,
  ) {
    super(`The lock "${lock}" could not be taken: its store failed`, options)
  }
}

/** The lock was lost while the work ran. Another may have run at the same time. */
export class LockLostError extends Error {
  override name = 'LockLostError'
  constructor(
    readonly lock: string,
    options?: ErrorOptions,
  ) {
    super(`The lock "${lock}" was lost while the work ran`, options)
  }
}

/** What the work under a lock is given. */
export interface HeldLock {
  /** Aborts when the lock is lost, with a {@link LockLostError} as its reason. Stop the work then. */
  readonly signal: AbortSignal
  /**
   * The fencing token: a number that is higher each time a lock is taken. Write it with the
   * data, and let the database refuse a write whose number is lower than the one that is there.
   */
  readonly fence: number
}

export interface LockOptions {
  /** How long to wait for a lock that another has, in milliseconds. Default 0: give up at once. */
  wait?: number
  /**
   * How long the lock outlives a process that dies, in milliseconds. Default 30000. Work may take
   * longer: the lock is extended while it runs.
   */
  lifetime?: number
}

/**
 * The fencing token that a store gave. A database may hand a `bigint` on as text. One that a number
 * cannot hold exactly could be equal to the next one, and what is no number says nothing about who
 * has the lock: `null`, `false` and `NaN` are not `undefined` either.
 */
function fenceOf(answer: unknown): number | undefined {
  if (answer === undefined) return undefined
  if (typeof answer === 'number' && Number.isFinite(answer)) return answer
  if (typeof answer === 'bigint' || (typeof answer === 'string' && /^\d+$/.test(answer))) {
    const fence = Number(answer)
    if (Number.isSafeInteger(fence)) return fence
  }
  throw new Error('The store answered without a fencing token that is a number')
}

/** The longest time of a timer. Node runs a longer one after 1 ms. */
const LONGEST = 2_147_483_647
/** The time between two attempts to take a lock that another has: it doubles, up to the second. */
const RETRY = [25, 250] as const
/** The longest time between two attempts to extend a lock, after one that failed. */
const EXTEND_AGAIN = 1_000

function check(name: string, value: number, least: number): void {
  if (!Number.isInteger(value) || value < least || value > LONGEST) {
    throw new Error(
      `hino: Locks.run(): \`${name}\` is ${value}. It is a whole number of milliseconds, from ${least}.`,
    )
  }
}

/**
 * Milliseconds since now, by the clock that has moved further. One stands still while the machine
 * sleeps, and the other may be set back. Too long a time only gives a lock up too early.
 */
function stopwatch(): () => number {
  const steady = performance.now()
  const wall = Date.now()
  return () => Math.max(performance.now() - steady, Date.now() - wall)
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs work that one caller at a time may do, over all instances that share the store. Comes from
 * the {@link locks} plugin: `private locks = inject(Locks)`.
 */
export class Locks {
  readonly #store: LockStore
  readonly #logger: Logger
  readonly #gate = new StoreGate()

  constructor(store: LockStore, logger: Logger) {
    this.#store = store
    this.#logger = logger
  }

  /**
   * Runs `work` while it holds the lock `name`, and gives back what it returns:
   * `locks.run('invoice:42', ({ signal }) => send(42, signal))`. The lock is extended while the
   * work runs, and given back when it ends.
   *
   * Rejects without running the work with a {@link LockHeldError} when another has the lock, and
   * with a {@link LockUnavailableError} when the store fails. When the lock is lost, `signal`
   * aborts, and once the work has ended this rejects with a {@link LockLostError}, also when the
   * work itself went well.
   */
  async run<T>(
    name: string,
    work: (lock: HeldLock) => T | Promise<T>,
    options: LockOptions = {},
  ): Promise<T> {
    const { wait = 0, lifetime = 30_000 } = options
    if (!name) throw new Error('hino: Locks.run(): the name of the lock is empty.')
    check('wait', wait, 0)
    check('lifetime', lifetime, 100)

    const token = crypto.randomUUID()
    const { fence, since } = await this.#acquire(name, token, lifetime, wait)
    const hold = this.#hold(name, token, lifetime, since)
    let result: T
    try {
      result = await work({ signal: hold.signal, fence })
    } catch (error) {
      await hold.end()
      throw error
    }
    const lost = await hold.end()
    if (lost) throw lost
    return result
  }

  async #acquire(name: string, token: string, lifetime: number, wait: number) {
    const waited = stopwatch()
    for (let pause: number = RETRY[0]; ; pause = Math.min(pause * 2, RETRY[1])) {
      // From before the question: the store's time starts later, so ours is over first.
      const since = stopwatch()
      let fence: number | undefined
      try {
        fence = fenceOf(await this.#gate.ask(() => this.#store.acquire(name, token, lifetime)))
        if (fence !== undefined && since() >= lifetime) throw new Error('The store answered too late')
      } catch (cause) {
        // The lock may have been taken all the same, or be taken once the store is back.
        if (!(cause instanceof StoreRestsError)) void this.#release(name, token).catch(() => {})
        throw new LockUnavailableError(name, { cause })
      }
      if (fence !== undefined) return { fence, since }
      const left = wait - waited()
      if (left <= 0) throw new LockHeldError(name)
      // Not all at the same moment.
      await sleep(Math.min(left, pause * (0.5 + Math.random() / 2)))
    }
  }

  /** Asynchronous, so that a store that throws at once is a rejection too. */
  async #release(name: string, token: string): Promise<boolean> {
    return answerOf(this.#store.release(name, token))
  }

  /** Extends the lock until `end` is called, which gives it back and says whether it was lost. */
  #hold(name: string, token: string, lifetime: number, taken: () => number) {
    const controller = new AbortController()
    const { signal } = controller
    let since = taken
    let ended = false
    let failure: unknown
    let extending: ReturnType<typeof setTimeout> | undefined
    let ending: ReturnType<typeof setTimeout> | undefined

    const over = () => ended || signal.aborted
    const stop = () => {
      clearTimeout(extending)
      clearTimeout(ending)
    }
    const lose = () => {
      if (over()) return
      stop()
      const lost = new LockLostError(name, failure === undefined ? undefined : { cause: failure })
      this.#logger.error('A lock was lost while the work under it ran', { lock: name, error: forLog(lost) })
      controller.abort(lost)
    }
    /** Without an extension the lock is taken for lost when its time is over, whatever the store says later. */
    const watch = () => {
      clearTimeout(ending)
      ending = setTimeout(lose, Math.max(0, lifetime - since()))
    }
    const extend = async () => {
      const asked = stopwatch()
      if (since() >= lifetime) return lose()
      try {
        const extended = await answerOf(
          this.#store.extend(name, token, lifetime),
          Math.min(STORE_WAIT, lifetime / 3, Math.max(1, lifetime - since())),
        )
        if (over()) return
        if (!extended || since() >= lifetime) return lose()
        failure = undefined
        since = asked
        watch()
        extending = setTimeout(extend, lifetime / 3)
      } catch (error) {
        failure = error
        // Again while there is time, and sooner: another third later it may be over.
        if (!over()) extending = setTimeout(extend, Math.min(EXTEND_AGAIN, lifetime / 10))
      }
    }
    watch()
    extending = setTimeout(extend, lifetime / 3)

    return {
      signal,
      end: async (): Promise<LockLostError | undefined> => {
        ended = true
        stop()
        try {
          const released = await this.#release(name, token)
          if (signal.aborted) return signal.reason
          return released ? undefined : new LockLostError(name)
        } catch (error) {
          this.#logger.warn('A lock could not be given back. It ends with its lifetime', {
            lock: name,
            error: forLog(error),
          })
          if (signal.aborted) return signal.reason
          return since() < lifetime ? undefined : new LockLostError(name, { cause: error })
        }
      },
    }
  }
}

export interface LocksOptions {
  /**
   * Where the locks are kept. Default: `memoryStore()`, which one process sees. With more
   * than one instance, pass a store they share: `redisStore(redis)`.
   */
  store?: LockStore
}

/**
 * Gives services a lock: `createApp({ plugins: [locks({ store: redisStore(redis) })] })`, then
 * `inject(Locks).run(name, work)`. In a request, a lock that another has is a `409`, and a store
 * that fails a `503`.
 */
export function locks(options: LocksOptions = {}): Plugin {
  return {
    name: 'locks',
    providers: [
      {
        provide: Locks,
        useFactory: () => new Locks(options.store ?? memoryStore(), inject(Logger)),
      },
    ],
    // The name of the lock is not told: it may say what another caller is doing.
    mapError(error) {
      if (error instanceof LockHeldError)
        return new ConflictException('This is being worked on. Try again later')
      if (error instanceof LockUnavailableError) return new ServiceUnavailableException()
      return undefined
    },
    start(app) {
      if (options.store) return
      app.logger.warn(
        'Locks are in memory, which this process alone sees. With more than one instance, ' +
          'pass locks({ store: redisStore(redis) }).',
      )
    },
  }
}
