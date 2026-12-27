# Retries, timeouts and circuit breakers

A call to another service can hang, fail once, or fail for an hour. `hinojs/resilience` has a function
for each: `timeout`, `retry` and `circuitBreaker`. They wrap one call, and can be put into each other.

```ts
import { createApp, Injectable } from 'hinojs'
import { circuitBreaker, resilienceErrors, retry, timeout } from 'hinojs/resilience'

@Injectable()
export class Rates {
  private bank = circuitBreaker('bank')

  of(currency: string, signal: AbortSignal) {
    return retry(
      (attempt) =>
        this.bank.run(
          () =>
            timeout(
              2_000,
              async (ending) => {
                const response = await fetch(`https://bank.example/rates/${currency}`, { signal: ending })
                if (!response.ok) throw new BankError(response.status)
                return response.json()
              },
              { signal: attempt.signal },
            ),
          { signal: attempt.signal },
        ),
      { safe: true, signal },
    )
  }
}

const app = await createApp({ controllers, mapError: resilienceErrors() })
```

Read it from the inside: one attempt takes two seconds at most, the circuit breaker counts the attempts,
and the retry makes three of them. There is no plugin and no decorator. A decorator on a method would hide
which of its calls are made again.

- **`fetch` does not throw for a `503`.** Throw an error yourself when `response.ok` is false, or nothing is
  tried again and nothing is counted. Give the error the `status` as a field: both look at it.
- **For work that may wait, use a [queue](queues.md).** Its attempts outlive the process, and nobody waits
  for them. A retry here is for a caller that needs the answer now.

## A time limit

```ts
import { timeout } from 'hinojs/resilience'

const report = await timeout(5_000, async (signal) => {
  const response = await fetch(url, { signal })
  return response.json()
})
```

After five seconds the signal aborts, which ends the request, and `timeout` rejects with a `TimeoutError`.

- **Pass the signal on.** Most clients take one. A call that ignores it is left behind: nobody waits for it
  any more, and it goes on, with its connection and what it changes.
- **The other side may have done it.** A timeout says that no answer came, and not that nothing happened.
- **Read the body inside.** `timeout` is over when the function returns. `fetch` returns with the headers,
  and a body that is read afterwards has no time limit.
- `{ signal }` as the third argument ends the call too, with that signal's own reason. Pass the
  `signal` of the handler's input, so that nothing goes on for a client that has gone.

For a limit on a whole route there is [`timeout()` of `hono/timeout`](middleware.md), which is
middleware.

## Trying again

An attempt that failed may have been carried out, with only its answer lost. So `retry` does not start
before you have said why a second attempt does no harm:

```ts
import { retry, timeout } from 'hinojs/resilience'

// It reads, or does the same the second time.
const user = await retry(({ signal }) => loadUser(id, signal), { safe: true })

// The other side does it once for each key.
const receipt = await retry(
  ({ signal, idempotencyKey }) =>
    timeout(5_000, (ending) => sendTransfer(transfer, { idempotencyKey, signal: ending }), { signal }),
  { idempotencyKey: `transfer-${transfer.id}`, total: 20_000 },
)
```

**Make the key from the data**, as here, and send it: `retry` gives it to each attempt and cannot see
whether it arrives. A key that is made up on the spot is another one when a job or a client starts the whole
thing again. A route of your own takes such keys with [`@Idempotent()`](idempotency.md).

| Option | Default | |
|---|---|---|
| `safe: true` or `idempotencyKey` | none | one of them must be there |
| `attempts` | 3 | in all, with the first |
| `backoff` | 100 | the longest wait before the second attempt, in ms. It doubles for each one after that |
| `maxBackoff` | 10 000 | the wait does not grow beyond it |
| `total` | no limit | how long all of it may take, in ms. The attempt that runs is then ended, and the error is a `TimeoutError` with the last error as its `cause` |
| `when` | see below | `(error) => boolean`: whether to try again after this error |
| `signal` | none | ends the attempt and the waits, with its own reason |
| `name` | `call` | what the attempts are called in a [trace](#in-the-trace) |

- **The wait is random**, between nothing and the longest. Callers that failed together would otherwise
  all come back together, to a service that has just got up.
- **An attempt has no time limit of its own.** Put a `timeout` into it, or set `total`. With neither, the first
  attempt that hangs is the last one.
- **What is tried again**, unless `when` says otherwise: every error but one that would come again. That
  is an error with a `status` from 400 to 499, except 408, 425 and 429, and an open circuit. The
  errors of Hino and of the [typed client](client.md) have a `status`. What is thrown need not be an `Error`:
  `{ status: 503 }` is tried again too.
- **Give `retry` the signal that ends the call.** Once it has aborted there is no other attempt. A signal that
  only the call knows is invisible to `retry`: an `AbortError` from it looks like any error and is tried again,
  which is right for a time limit of the call's own and pointless for a client that has left.
- **`safe` with a `when`** says that the call is safe to repeat after those errors. For one that must not be
  made twice and takes no key, that is only an error that says that it was not made, such as
  `ECONNREFUSED`.
- When no attempt went well, `retry` rejects with the error of the last one.

**Try again in one place.** Three attempts in a service that calls a service with three attempts are nine
calls to the last one, at the moment when it can bear them least. Many clients have a retry of their own:
turn one of the two off. A database transaction has [its own `retry`](concurrency.md#a-transaction-that-is-run-again).

## A circuit breaker

When a service is down, every call to it waits for its timeout, and the requests pile up behind it. A
circuit breaker stops calling:

```ts
import { circuitBreaker } from 'hinojs/resilience'

export const search = circuitBreaker('search', { failures: 5, rest: 10_000 })

export const find = (words: string) => search.run(() => querySearch(words))
```

| State | |
|---|---|
| `closed` | calls go through. After `failures` in a row, 5 by default, it opens |
| `open` | `run` rejects at once with a `CircuitOpenError`, without the call. For `rest` milliseconds, 10 000 by default |
| `half-open` | the rest is over. One call goes through and the others are refused. When it goes well the circuit closes, and when it fails it rests again |

- **One for each service, and keep it**: at the top of a module, or in a field of a singleton. One that is
  made for each request, also in a service with [request scope](dependency-injection.md#scopes), has nothing to
  count.
- **It counts for this process alone.** With several instances each has its own count, and each finds out for
  itself: with five instances and `failures: 5` it takes 25 failures until all have stopped. On Cloudflare each
  isolate counts. There is no count that the instances share.
- **Put a `timeout` inside `run`.** A call that hangs is no failure until it ends.
- **What counts as a failure**: every error, except one with a `status` from 400 to 499 other than 408, 425
  and 429. That is an answer, and an answer starts the count again. `counts: (error) => boolean` decides in
  its place.
- **Give `run` the signal of the caller**, `run(call, { signal })`, and the call too. A call that fails once it has
  aborted counts as nothing, so clients that leave do not open the circuit. **Without it the breaker cannot
  tell them from failures**: an `AbortError` counts, as it may be a time limit of the call's own, and five clients
  that leave in a row open the circuit for all. A signal that aborted because a time was over, as with `total`
  or `AbortSignal.timeout()`, is a failure all the same.
- **A call that began before the circuit opened changes nothing when it ends.** Neither does its late answer
  close the circuit, nor its late failure make the rest longer. Only the call that tries decides.
- It counts failures in a row, and no percentage. A service that fails every second time does not
  open it.
- `search.state` says how it stands, for a page of your own. Think twice before you use it in the
  [readiness check](lifecycle.md): every instance would leave the load balancer because of a
  service that only some of the routes need.

Do something in its place where that is possible: `CircuitOpenError` is a good moment for the last value from the
[cache](cache.md), or for a page without the search.

## In a request

`mapError: resilienceErrors()` gives the errors a status. Without it they are a `500`, as any error that the
app does not know. Beside a mapper of your own: `mapError: [resilienceErrors(), myErrors]`.

| Error | Answer |
|---|---|
| `TimeoutError` | `504` |
| `CircuitOpenError` | `503` with `Retry-After`: the seconds that are left of the rest, or 1 while another call tries |
| the error of the last attempt | what your own mapper makes of it, else `500` |

The answer does not name the circuit; the log does. A `signal` that aborts rejects with its own reason and
with neither of these errors.

## In the trace

With [`otel()`](opentelemetry.md) in the plugins, each attempt of a `retry` is a span, `attempt bank rates` for
`name: 'bank rates'`, with `hino.retry.name` and `hino.retry.attempt`. An attempt that failed is an error, with
its `error.type`. A circuit that changes its state adds the event `hino.circuit` to the span that is active, with
`hino.circuit.name` and `hino.circuit.state`. The names become names of spans, so keep ids out of them.

An attempt that ignores its signal ends its span when it ends, and not when `retry` gave up. Without `otel()` or
without an SDK nothing of this is made.

## Testing

Pass a function that fails in place of `fetch`, and move the time instead of waiting for it:

```ts
import { retry, timeout } from 'hinojs/resilience'
import { expect, test, vi } from 'vitest'

test('a call that hangs is ended, and made again', async () => {
  vi.useFakeTimers()
  let calls = 0
  const load = () => (++calls === 1 ? new Promise<never>(() => {}) : 'answer')
  const answer = retry(({ signal }) => timeout(1_000, load, { signal }), { safe: true })
  await vi.advanceTimersByTimeAsync(1_100)
  expect(await answer).toBe('answer')
  vi.useRealTimers()
})
```

A circuit breaker at the top of a module keeps its count from one test to the next. In a field of a service each
test app has its own.

The [resilience example](../examples/resilience/app.ts) reads from a bank that fails, moves money once though the
answer was lost, and stops asking when the bank is away.
