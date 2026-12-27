// For a call that leaves the process: how long it may take, whether it is made again, and when it is not
// made at all. Functions around a call, and no decorators: one on a method would hide which of its calls
// are made again.
import { type ErrorMapper, GatewayTimeoutException, ServiceUnavailableException } from '../http/exceptions.js'
import { Circuit, type CircuitState, type Outcome } from './circuit.js'
import { repeat } from './repeat.js'
import { watching } from './watch.js'

export type { CircuitState } from './circuit.js'

/** The time of {@link timeout} or the `total` of {@link retry} is over. The call may have been carried out. */
export class TimeoutError extends Error {
  override name = 'TimeoutError'
  constructor(
    /** The time that was over, in milliseconds. */
    readonly ms: number,
    options?: ErrorOptions,
  ) {
    super(`The call did not end in ${ms} ms`, options)
  }
}

/** A {@link circuitBreaker} is open. The call was not made. */
export class CircuitOpenError extends Error {
  override name = 'CircuitOpenError'
  constructor(
    /** The name of the circuit breaker. */
    readonly circuit: string,
    /** For how many milliseconds it stays open. 0 while another call tries whether it goes well again. */
    readonly retryAfter: number,
  ) {
    super(`The circuit "${circuit}" is open, and the call was not made`)
  }
}

/** The longest time of a timer. Node runs a longer one after 1 ms. */
const LONGEST = 2_147_483_647

function check(where: string, name: string, value: number, least: number, most = LONGEST): void {
  if (!Number.isInteger(value) || value < least || value > most) {
    throw new Error(
      `hino: ${where}: \`${name}\` is ${value}. It is a whole number, from ${least} to ${most}.`,
    )
  }
}

/**
 * Runs `call` with a signal that aborts after `ms`, or with `signal`. Then this rejects at once, also when
 * the call goes on.
 */
async function bounded<T>(
  call: (signal: AbortSignal) => T | PromiseLike<T>,
  ms: number | undefined,
  signal: AbortSignal | undefined,
  late: (ms: number) => TimeoutError,
): Promise<T> {
  signal?.throwIfAborted()
  const controller = new AbortController()
  // Before the call adds listeners of its own, so that this is the error, and not what it makes of the abort.
  const ended = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
  })
  // The call may throw at once, and nobody waits for this one then.
  ended.catch(() => {})
  const follow = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', follow, { once: true })
  const timer = ms === undefined ? undefined : setTimeout(() => controller.abort(late(ms)), ms)
  try {
    return await Promise.race([call(controller.signal), ended])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', follow)
  }
}

/**
 * Whether the caller broke the call off, which says nothing about the other side. By the signal and not by
 * the error: an `AbortError` may be a time limit of the call's own. A time that is over is a failure here too.
 */
function brokenOff(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && (signal.reason as { name?: unknown } | null)?.name !== 'TimeoutError'
}

/** The statuses of the 4xx that another attempt may change: too slow, too early, too many. */
const PASSING = new Set([408, 425, 429])

/** Whether the next attempt may go better. What is thrown need not be an `Error`, but may be `{ status: 503 }`. */
function mayPass(error: unknown): boolean {
  if (error instanceof CircuitOpenError) return false
  const status = (error as { status?: unknown } | null | undefined)?.status
  return typeof status !== 'number' || status < 400 || status >= 500 || PASSING.has(status)
}

export interface TimeoutOptions {
  /** Ends the call too, with its own reason. Pass a request's signal, or the one that `retry` gives. */
  signal?: AbortSignal
}

/**
 * Gives a call `ms` milliseconds: `timeout(2_000, (signal) => fetch(url, { signal }))`. After that the
 * signal aborts, which ends a call that listens to it, and this rejects with a {@link TimeoutError}. A call
 * that ignores the signal goes on, and nobody waits for it.
 *
 * It ends when the call does. So read the body of a response inside it.
 */
export async function timeout<T>(
  ms: number,
  call: (signal: AbortSignal) => T | PromiseLike<T>,
  options: TimeoutOptions = {},
): Promise<T> {
  check('timeout()', 'ms', ms, 1)
  return bounded(call, ms, options.signal, (after) => new TimeoutError(after))
}

/** What an attempt of {@link retry} is given. */
export interface Attempt {
  /** 1 for the first. */
  readonly attempt: number
  /** Aborts when `total` is over, and with the `signal` of the options. Pass it on. */
  readonly signal: AbortSignal
}

export interface RetryOptions {
  /** How many attempts in all, with the first. Default 3. */
  attempts?: number
  /**
   * The longest wait before the second attempt, in milliseconds. It doubles for each one after that, up to
   * `maxBackoff`, and the wait itself is a random part of it. Default 100.
   */
  backoff?: number
  /** The longest wait between two attempts, in milliseconds. Default 10000. */
  maxBackoff?: number
  /**
   * How long all attempts and the waits between them may take, in milliseconds. After that the attempt that
   * runs is ended, and `retry` rejects with a {@link TimeoutError}, whose `cause` is the error before it.
   * Default: no limit, so give each attempt a `timeout` or set this.
   */
  total?: number
  /**
   * After which errors to try again. Default: after all but those that would come again, which are an error
   * with a `status` of 4xx other than 408, 425 and 429, and an open circuit. Not asked once `signal` has
   * aborted: there is no other attempt then.
   */
  when?: (error: unknown) => boolean
  /** Ends the attempt that runs and the waits, with its own reason. Pass a request's signal. */
  signal?: AbortSignal
  /** What the attempts are called in a trace of `hinojs/otel`. A fixed name and no id. Default `call`. */
  name?: string
}

/** For a call that does no harm when it is made twice. */
export interface SafeRetryOptions extends RetryOptions {
  /**
   * Says that the call may be made again, though the one before it may have been carried out: it reads, or
   * it does the same the second time. With a `when` of your own: that it may after those errors.
   */
  safe: true
}

/** For a call that the other side does once for each key. */
export interface KeyedRetryOptions extends RetryOptions {
  /** The same key for each attempt, which the call is given and must send. */
  idempotencyKey: string
}

/**
 * Makes a call again when it fails: `retry(({ signal }) => load(id, signal), { safe: true })`. An attempt that
 * failed may have been carried out, with its answer lost. So say that the call is `safe` to make twice, or
 * give an `idempotencyKey` with which the other side does it once. Rejects with the error of the last attempt.
 */
export function retry<T>(
  call: (attempt: Attempt & { readonly idempotencyKey: string }) => T | PromiseLike<T>,
  options: KeyedRetryOptions,
): Promise<T>
export function retry<T>(
  call: (attempt: Attempt) => T | PromiseLike<T>,
  options: SafeRetryOptions,
): Promise<T>
export async function retry<T>(
  call: (attempt: any) => T | PromiseLike<T>,
  options: RetryOptions & { safe?: true; idempotencyKey?: string },
): Promise<T> {
  const { safe, idempotencyKey, attempts = 3, backoff = 100, maxBackoff = 10_000, total, signal } = options
  const { when = mayPass, name = 'call' } = options
  if (safe !== true && (typeof idempotencyKey !== 'string' || idempotencyKey === '')) {
    throw new Error(
      'hino: retry(): an attempt that failed may have been carried out. Say `safe: true` when the call may ' +
        'be made twice, or give an `idempotencyKey`, and send it.',
    )
  }
  check('retry()', 'attempts', attempts, 1)
  check('retry()', 'backoff', backoff, 0)
  check('retry()', 'maxBackoff', maxBackoff, 0)
  if (total !== undefined) check('retry()', 'total', total, 1)

  const began = performance.now()
  let last: { error: unknown } | undefined
  return bounded(
    (inner) => {
      const given = { signal: inner, ...(idempotencyKey === undefined ? {} : { idempotencyKey }) }
      return repeat(
        (attempt) => {
          const run = async (): Promise<T> => call({ attempt, ...given })
          return watching()?.attempt(name, attempt, run) ?? run()
        },
        {
          attempts,
          backoff,
          maxBackoff,
          signal: inner,
          when: (error) => {
            last = { error }
            return when(error)
          },
          ...(total === undefined ? {} : { left: () => total - (performance.now() - began) }),
        },
      )
    },
    total,
    signal,
    (after) => new TimeoutError(after, last && { cause: last.error }),
  )
}

export interface CircuitBreakerOptions {
  /** After how many failures in a row it opens. Default 5. */
  failures?: number
  /** How long it then refuses calls before it lets one through, in milliseconds. Default 10000. */
  rest?: number
  /**
   * Which errors are failures of the other side. Default: all but those with a `status` of 4xx other than
   * 408, 425 and 429, which are answers. Not asked about a call that the `signal` of `run` broke off, nor
   * about the open circuit of another breaker: both count as nothing.
   */
  counts?: (error: unknown) => boolean
}

export interface CircuitRunOptions {
  /**
   * The signal with which the caller breaks the call off, such as that of a request. The breaker only looks at
   * it: pass it to the call too. A call that fails once it has aborted counts as nothing, unless its reason is a
   * timeout. Without it a client that leaves cannot be told from a service that fails, and is counted.
   */
  signal?: AbortSignal
}

/** Comes from {@link circuitBreaker}. */
export interface CircuitBreaker {
  readonly name: string
  readonly state: CircuitState
  /** Makes the call, or rejects with a {@link CircuitOpenError} without making it. */
  run<T>(call: () => T | PromiseLike<T>, options?: CircuitRunOptions): Promise<T>
}

/**
 * Stops calling what keeps failing: `const payments = circuitBreaker('payments')`, then
 * `payments.run(() => charge(order))`. After `failures` in a row it is open, and refuses at once for `rest`
 * milliseconds. Then one call tries: when it goes well the breaker closes, and else it rests again. How a call
 * ends that began before the breaker opened changes nothing any more.
 *
 * Make one for each service that is called, and keep it: at the top of a module, or in a field of a
 * singleton. It counts for this process alone.
 */
export function circuitBreaker(name: string, options: CircuitBreakerOptions = {}): CircuitBreaker {
  const { failures = 5, rest = 10_000, counts = mayPass } = options
  if (!name) throw new Error('hino: circuitBreaker(): the name is empty.')
  check('circuitBreaker()', 'failures', failures, 1)
  check('circuitBreaker()', 'rest', rest, 1)
  // A call that tries for longer than the rest does not keep the others away any more.
  const circuit = new Circuit(failures, rest, rest, true)

  return {
    name,
    get state() {
      return circuit.state
    },
    async run<T>(call: () => T | PromiseLike<T>, { signal }: CircuitRunOptions = {}): Promise<T> {
      const left = circuit.refuses()
      if (left !== undefined) throw new CircuitOpenError(name, left)
      if (circuit.state === 'half-open') watching()?.circuit(name, 'half-open')
      const end = circuit.begin()
      let outcome: Outcome = 'answered'
      try {
        return await call()
      } catch (error) {
        if (brokenOff(signal) || error instanceof CircuitOpenError) outcome = 'unknown'
        else if (counts(error)) outcome = 'failed'
        throw error
      } finally {
        const before = circuit.state
        end(outcome)
        if (outcome !== 'unknown' && circuit.state !== before) watching()?.circuit(name, circuit.state)
      }
    },
  }
}

/**
 * An error mapper for `createApp({ mapError: resilienceErrors() })`. A {@link TimeoutError} becomes a `504`,
 * and a {@link CircuitOpenError} a `503` with `Retry-After`. The answer does not name the service.
 */
export function resilienceErrors(): ErrorMapper {
  return (error) => {
    if (error instanceof TimeoutError) return new GatewayTimeoutException()
    if (error instanceof CircuitOpenError) {
      const seconds = Math.max(1, Math.ceil(error.retryAfter / 1_000))
      return new ServiceUnavailableException(undefined, { headers: { 'retry-after': String(seconds) } })
    }
    return undefined
  }
}
