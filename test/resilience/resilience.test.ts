import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Controller, createApp, Get, HttpException, type Input } from '../../src/index.js'
import {
  type CircuitBreakerOptions,
  CircuitOpenError,
  circuitBreaker,
  resilienceErrors,
  retry,
  TimeoutError,
  timeout,
} from '../../src/resilience/index.js'
import { repeat } from '../../src/resilience/repeat.js'

beforeEach(() => {
  vi.useFakeTimers()
  // The longest wait there is, so that the times below are known.
  vi.spyOn(Math, 'random').mockReturnValue(1)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const hangs = () => new Promise<never>(() => {})
/** What a promise rejected with. Attached at once, so that no rejection is without a handler. */
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    (value) => {
      throw new Error(`It went well: ${String(value)}`)
    },
    (error: unknown) => error,
  )
const withStatus = (status: number) => Object.assign(new Error(`status ${status}`), { status })

describe('timeout', () => {
  test('gives back what the call returns, and leaves no timer', async () => {
    expect(await timeout(1_000, async () => 'answer')).toBe('answer')
    expect(await timeout(1_000, () => 7)).toBe(7)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('a call that hangs ends at its time, and its signal is aborted', async () => {
    let given: AbortSignal | undefined
    const late = errorOf(
      timeout(1_000, (signal) => {
        given = signal
        return hangs()
      }),
    )
    await vi.advanceTimersByTimeAsync(999)
    expect(given!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const error = await late
    expect(error).toBeInstanceOf(TimeoutError)
    expect(error).toMatchObject({ name: 'TimeoutError', ms: 1_000 })
    expect(given!.reason).toBe(error)
  })

  test('the error is the timeout, whatever the call makes of the abort', async () => {
    const late = errorOf(
      timeout(
        1_000,
        (signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('wrapped')))
          }),
      ),
    )
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await late).toBeInstanceOf(TimeoutError)
  })

  test('an error of the call is thrown on, also one that is thrown at once', async () => {
    const wrong = new Error('wrong')
    expect(await errorOf(timeout(1_000, () => Promise.reject(wrong)))).toBe(wrong)
    const atOnce = timeout(1_000, () => {
      throw wrong
    })
    expect(await errorOf(atOnce)).toBe(wrong)
    expect(vi.getTimerCount()).toBe(0)
  })

  test("the caller's signal ends it with its own reason", async () => {
    const caller = new AbortController()
    let given: AbortSignal | undefined
    const ended = errorOf(
      timeout(
        1_000,
        (signal) => {
          given = signal
          return hangs()
        },
        { signal: caller.signal },
      ),
    )
    caller.abort('gone')
    expect(await ended).toBe('gone')
    expect(given!.reason).toBe('gone')
    expect(vi.getTimerCount()).toBe(0)
  })

  test('with a signal that has aborted already, the call is not made', async () => {
    const call = vi.fn()
    expect(await errorOf(timeout(1_000, call, { signal: AbortSignal.abort('gone') }))).toBe('gone')
    expect(call).not.toHaveBeenCalled()
  })

  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])('refuses %s ms', async (ms) => {
    await expect(timeout(ms, () => 1)).rejects.toThrow('hino: timeout(): `ms`')
  })
})

describe('retry', () => {
  /** Fails with these errors, one after another, and then answers. */
  const failing = (...errors: unknown[]) =>
    vi.fn(async () => {
      if (errors.length > 0) throw errors.shift()
      return 'answer'
    })

  test('a call that fails twice and then answers is made three times', async () => {
    const call = failing(new Error('one'), new Error('two'))
    const answer = retry(call, { safe: true })
    await vi.advanceTimersByTimeAsync(99)
    expect(call).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(call).toHaveBeenCalledTimes(2)
    // The wait doubles.
    await vi.advanceTimersByTimeAsync(199)
    expect(call).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(await answer).toBe('answer')
    expect(call).toHaveBeenCalledTimes(3)
  })

  test('after the last attempt its error is thrown', async () => {
    const call = failing(new Error('one'), new Error('two'), new Error('three'))
    const error = errorOf(retry(call, { safe: true, attempts: 2 }))
    await vi.advanceTimersByTimeAsync(100)
    expect(await error).toMatchObject({ message: 'two' })
    expect(call).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('the wait is a random part of the longest, which stops growing', async () => {
    const waits: number[] = []
    vi.mocked(Math.random).mockReturnValue(0.5)
    let before = performance.now()
    const call = vi.fn(async () => {
      waits.push(performance.now() - before)
      before = performance.now()
      throw new Error('no')
    })
    const error = errorOf(retry(call, { safe: true, attempts: 5, backoff: 100, maxBackoff: 300 }))
    await vi.runAllTimersAsync()
    await error
    expect(waits.map(Math.round)).toEqual([0, 50, 100, 150, 150])
  })

  test('without a word that the call may be made twice, it is not made at all', async () => {
    const call = vi.fn()
    // @ts-expect-error: neither `safe` nor an `idempotencyKey`
    await expect(retry(call, {})).rejects.toThrow('hino: retry(): an attempt that failed')
    await expect(retry(call, { idempotencyKey: '' })).rejects.toThrow('hino: retry()')
    expect(call).not.toHaveBeenCalled()
  })

  test('each attempt is given the same key, and its number', async () => {
    const seen: unknown[] = []
    const answer = retry(
      ({ attempt, idempotencyKey }) => {
        seen.push([attempt, idempotencyKey])
        if (attempt === 1) throw new Error('lost')
        return idempotencyKey
      },
      { idempotencyKey: 'order-7' },
    )
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toBe('order-7')
    expect(seen).toEqual([
      [1, 'order-7'],
      [2, 'order-7'],
    ])
  })

  test.each([400, 401, 404, 409, 422])('a %s would come again, and is not tried again', async (status) => {
    const call = failing(withStatus(status))
    expect(await errorOf(retry(call, { safe: true }))).toMatchObject({ status })
    expect(call).toHaveBeenCalledTimes(1)
  })

  test.each([408, 425, 429, 500, 503])('a %s may pass, and is tried again', async (status) => {
    const answer = retry(failing(withStatus(status)), { safe: true })
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toBe('answer')
  })

  test.each([
    ['a time limit of its own', new DOMException('aborted', 'AbortError')],
    ['an object', { status: 503 }],
    ['a text', 'no'],
    ['nothing', undefined],
  ])('a call that fails with %s is tried again', async (_what, thrown) => {
    const call = failing(thrown)
    const answer = retry(call, { safe: true, signal: new AbortController().signal })
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toBe('answer')
    expect(call).toHaveBeenCalledTimes(2)
  })

  test('an object with a 4xx is not', async () => {
    const call = failing({ status: 404 })
    expect(await errorOf(retry(call, { safe: true }))).toEqual({ status: 404 })
    expect(call).toHaveBeenCalledTimes(1)
  })

  test('`when` decides in the place of that', async () => {
    const when = vi.fn((error: unknown) => (error as Error).message === 'again')
    const call = failing(new Error('again'), new Error('stop'))
    const error = errorOf(retry(call, { safe: true, attempts: 5, when }))
    await vi.advanceTimersByTimeAsync(100)
    expect(await error).toMatchObject({ message: 'stop' })
    expect(call).toHaveBeenCalledTimes(2)
  })

  test('`total` ends the attempt that runs, and tells the error before it', async () => {
    let given: AbortSignal | undefined
    const error = errorOf(
      retry(
        ({ attempt, signal }) => {
          given = signal
          if (attempt === 1) throw new Error('first')
          return hangs()
        },
        { safe: true, total: 1_000 },
      ),
    )
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await error).toMatchObject({ name: 'TimeoutError', ms: 1_000, cause: { message: 'first' } })
    expect(given!.aborted).toBe(true)
  })

  test('a wait that is longer than what is left of `total` is not begun', async () => {
    const call = failing(new Error('one'), new Error('two'))
    const error = errorOf(retry(call, { safe: true, total: 250 }))
    await vi.advanceTimersByTimeAsync(100)
    expect(await error).toMatchObject({ message: 'two' })
    expect(vi.getTimerCount()).toBe(0)
  })

  test("the caller's signal ends the wait, and there is no other attempt", async () => {
    const caller = new AbortController()
    const call = failing(new Error('one'))
    const error = errorOf(retry(call, { safe: true, signal: caller.signal }))
    await vi.advanceTimersByTimeAsync(50)
    caller.abort('gone')
    expect(await error).toBe('gone')
    await vi.runAllTimersAsync()
    expect(call).toHaveBeenCalledTimes(1)
  })

  test('a call that ignores the signal is not made again when it fails later', async () => {
    const caller = new AbortController()
    let fail = (_: Error) => {}
    const call = vi.fn(() => new Promise<never>((_resolve, reject) => (fail = reject)))
    const error = errorOf(retry(call, { safe: true, signal: caller.signal }))
    caller.abort('gone')
    expect(await error).toBe('gone')
    fail(new Error('late'))
    await vi.runAllTimersAsync()
    expect(call).toHaveBeenCalledTimes(1)
  })

  test('each attempt has a time of its own with `timeout` in it', async () => {
    let calls = 0
    const answer = retry(
      ({ signal }) => timeout(1_000, () => (++calls === 1 ? hangs() : 'answer'), { signal }),
      { safe: true },
    )
    await vi.advanceTimersByTimeAsync(1_100)
    expect(await answer).toBe('answer')
    expect(calls).toBe(2)
  })

  test.each([
    ['attempts', { attempts: 0 }],
    ['backoff', { backoff: -1 }],
    ['maxBackoff', { maxBackoff: 0.5 }],
    ['total', { total: 0 }],
  ])('refuses a wrong `%s`', async (name, options) => {
    await expect(retry(() => 1, { safe: true, ...options })).rejects.toThrow(`hino: retry(): \`${name}\``)
  })
})

describe('circuitBreaker', () => {
  const down = () => Promise.reject(new Error('down'))
  const fail = async (breaker: ReturnType<typeof circuitBreaker>, times: number) => {
    for (let i = 0; i < times; i++) await errorOf(breaker.run(down))
  }
  const opened = async (options: CircuitBreakerOptions = {}) => {
    const breaker = circuitBreaker('bank', { failures: 3, rest: 1_000, ...options })
    await fail(breaker, 3)
    expect(breaker.state).toBe('open')
    return breaker
  }

  test('an open one refuses without calling, and says for how long', async () => {
    const breaker = await opened()
    const call = vi.fn()
    await vi.advanceTimersByTimeAsync(400)
    const error = await errorOf(breaker.run(call))
    expect(error).toBeInstanceOf(CircuitOpenError)
    expect(error).toMatchObject({ name: 'CircuitOpenError', circuit: 'bank' })
    expect((error as CircuitOpenError).retryAfter).toBeCloseTo(600)
    expect(call).not.toHaveBeenCalled()
  })

  test('after its rest it lets one call through, and closes when that goes well', async () => {
    const breaker = await opened()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(breaker.state).toBe('half-open')
    let answer = (_: string) => {}
    const trying = breaker.run(() => new Promise<string>((resolve) => (answer = resolve)))
    const call = vi.fn()
    expect(await errorOf(breaker.run(call))).toMatchObject({ name: 'CircuitOpenError', retryAfter: 0 })
    expect(call).not.toHaveBeenCalled()
    answer('back')
    expect(await trying).toBe('back')
    expect(breaker.state).toBe('closed')
    expect(await breaker.run(() => 1)).toBe(1)
  })

  test('it rests again when that call fails', async () => {
    const breaker = await opened()
    await vi.advanceTimersByTimeAsync(1_000)
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await breaker.run(() => 1)).toBe(1)
  })

  test('a call that tries and never ends keeps the others away for one rest', async () => {
    const breaker = await opened()
    await vi.advanceTimersByTimeAsync(1_000)
    void breaker.run(hangs)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await errorOf(breaker.run(() => 1))).toBeInstanceOf(CircuitOpenError)
    await vi.advanceTimersByTimeAsync(1)
    expect(await breaker.run(() => 1)).toBe(1)
  })

  test('only failures in a row count', async () => {
    const breaker = circuitBreaker('bank', { failures: 3 })
    await fail(breaker, 2)
    await breaker.run(() => 1)
    await fail(breaker, 2)
    expect(breaker.state).toBe('closed')
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
  })

  test('a 4xx is an answer, and a 429 is not', async () => {
    const breaker = circuitBreaker('bank', { failures: 2 })
    for (let i = 0; i < 5; i++) await errorOf(breaker.run(() => Promise.reject(withStatus(404))))
    expect(breaker.state).toBe('closed')
    for (let i = 0; i < 2; i++) await errorOf(breaker.run(() => Promise.reject(withStatus(429))))
    expect(breaker.state).toBe('open')
  })

  test('clients that go away do not open it, nor do they close it', async () => {
    const breaker = circuitBreaker('bank', { failures: 3, rest: 1_000 })
    // Without a reason, and as the signal of a request on Node.
    const signals = [AbortSignal.abort(), AbortSignal.abort('Client connection prematurely closed.')]
    const leave = async () => {
      for (const signal of signals) {
        const call = () => Promise.reject(signal.reason)
        expect(await errorOf(breaker.run(call, { signal }))).toBe(signal.reason)
      }
    }
    await leave()
    await leave()
    expect(breaker.state).toBe('closed')
    await fail(breaker, 2)
    // They do not stand between two failures either.
    await leave()
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
    await vi.advanceTimersByTimeAsync(1_000)
    await leave()
    // Nobody knows yet, and the next one may try at once.
    expect(breaker.state).toBe('half-open')
    expect(await breaker.run(() => 1)).toBe(1)
  })

  test.each([
    ['a time limit of its own', new DOMException('aborted', 'AbortError')],
    ['an object', { status: 503 }],
    ['a text', 'no'],
  ])('a call that fails with %s is a failure while the signal has not aborted', async (_what, thrown) => {
    const breaker = circuitBreaker('bank', { failures: 2 })
    const { signal } = new AbortController()
    await errorOf(breaker.run(() => Promise.reject(thrown), { signal }))
    await errorOf(breaker.run(() => Promise.reject(thrown)))
    expect(breaker.state).toBe('open')
  })

  test('a signal that aborted because a time was over is a failure', async () => {
    const breaker = circuitBreaker('bank', { failures: 1 })
    const late = errorOf(
      retry(({ signal }) => breaker.run(() => timeout(5_000, hangs, { signal }), { signal }), {
        safe: true,
        total: 1_000,
      }),
    )
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await late).toBeInstanceOf(TimeoutError)
    expect(breaker.state).toBe('open')
  })

  test('a call that began before it opened does not change it when it ends', async () => {
    const breaker = circuitBreaker('bank', { failures: 3, rest: 1_000 })
    let answer = (_: string) => {}
    let refuse = (_: Error) => {}
    const slow = breaker.run(() => new Promise<string>((resolve) => (answer = resolve)))
    const bad = errorOf(breaker.run(() => new Promise((_resolve, reject) => (refuse = reject))))
    await fail(breaker, 3)
    await vi.advanceTimersByTimeAsync(500)

    // The answer reaches its caller, and does not close the circuit.
    answer('late')
    expect(await slow).toBe('late')
    expect(breaker.state).toBe('open')
    // The failure does not make the rest longer.
    refuse(new Error('late'))
    await bad
    await vi.advanceTimersByTimeAsync(500)
    expect(breaker.state).toBe('half-open')
    expect(await breaker.run(() => 1)).toBe(1)
    expect(breaker.state).toBe('closed')
  })

  test('`counts` decides what a failure is', async () => {
    const breaker = circuitBreaker('bank', { failures: 1, counts: (error) => error instanceof TypeError })
    await fail(breaker, 3)
    expect(breaker.state).toBe('closed')
    await errorOf(breaker.run(() => Promise.reject(new TypeError('fetch failed'))))
    expect(breaker.state).toBe('open')
  })

  test('a retry does not wait for one that is open', async () => {
    const breaker = circuitBreaker('bank', { failures: 2 })
    const call = vi.fn(down)
    const error = errorOf(retry(() => breaker.run(call), { safe: true, attempts: 10 }))
    await vi.runAllTimersAsync()
    expect(await error).toBeInstanceOf(CircuitOpenError)
    expect(call).toHaveBeenCalledTimes(2)
  })

  test('refuses wrong options', () => {
    expect(() => circuitBreaker('')).toThrow('the name is empty')
    expect(() => circuitBreaker('bank', { failures: 0 })).toThrow('hino: circuitBreaker(): `failures`')
    expect(() => circuitBreaker('bank', { rest: 0 })).toThrow('hino: circuitBreaker(): `rest`')
  })
})

test('in a request a timeout is a 504, and an open circuit a 503 with Retry-After', async () => {
  vi.useRealTimers()
  const errors: Record<string, Error> = {
    late: new TimeoutError(1_000),
    open: new CircuitOpenError('bank', 1_200),
    trying: new CircuitOpenError('bank', 0),
    other: new Error('other'),
    own: new HttpException('own', 418),
  }
  @Controller()
  class Errors {
    @Get('/:name') get({ params }: Input) {
      throw errors[params.name!]
    }
  }
  const app = await createApp({ controllers: [Errors], logger: false, mapError: resilienceErrors() })
  const answers = await Promise.all(
    Object.keys(errors).map(async (name) => {
      const response = await app.request(`/${name}`)
      return [name, response.status, response.headers.get('retry-after')]
    }),
  )
  expect(answers).toEqual([
    ['late', 504, null],
    ['open', 503, '2'],
    ['trying', 503, '1'],
    ['other', 500, null],
    ['own', 418, null],
  ])
  // Whose circuit it is stays in the log.
  expect(await (await app.request('/open')).text()).not.toContain('bank')
})

test('after more than a thousand attempts a pause is still a number, and is held against what is left', async () => {
  const waits = vi.spyOn(globalThis, 'setTimeout')
  const attempts = async (options: { backoff: number; maxBackoff: number; left?: () => number }) => {
    let calls = 0
    const work = repeat(
      () => {
        calls++
        throw new Error('down')
      },
      { attempts: 1_100, when: () => true, ...options },
    )
    const failed = expect(work).rejects.toThrow('down')
    await vi.runAllTimersAsync()
    await failed
    return calls
  }
  expect(await attempts({ backoff: 0, maxBackoff: 1_000 })).toBe(1_100)
  expect(new Set(waits.mock.calls.map(([, ms]) => ms))).toEqual(new Set([0]))
  waits.mockClear()
  expect(await attempts({ backoff: 1, maxBackoff: 4 })).toBe(1_100)
  expect(new Set(waits.mock.calls.map(([, ms]) => ms))).toEqual(new Set([1, 2, 4]))
  let asked = 0
  // Nothing is left after 1050 of them.
  expect(await attempts({ backoff: 0, maxBackoff: 1_000, left: () => (++asked < 1_050 ? 1 : 0) })).toBe(1_050)
})
