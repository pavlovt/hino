/**
 * Resilience: call another service that is sometimes slow or away, with a time limit for each
 * attempt, a retry that does nothing twice, and a circuit breaker that stops asking for a while.
 *
 * Guide: docs/resilience.md
 *
 * Not like Nest: no decorator on a method and no interceptor around it. `timeout`, `retry` and
 * `circuitBreaker` are functions around one call, so the code says what is made again.
 */

import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Public,
} from 'hinojs'
import {
  CircuitOpenError,
  circuitBreaker,
  resilienceErrors,
  retry,
  TimeoutError,
  timeout,
} from 'hinojs/resilience'
import { z } from 'zod'

/** What reaches the bank: `fetch` with its address in production, a function in the test. */
export type Send = (path: string, init: RequestInit) => Promise<Response>

/** The bank answered with an error. `retry` and the circuit breaker look at the `status`. */
export class BankError extends Error {
  constructor(readonly status: number) {
    super(`The bank answered ${status}`)
  }
}

export class Bank {
  /** One for the whole process, so that all calls to the bank count together. */
  readonly circuit = circuitBreaker('bank', { failures: 5, rest: 10_000 })

  constructor(private readonly send: Send) {}

  /** One attempt: a second at most, with the body, and none at all while the circuit is open. */
  ask<T>(path: string, answer: z.ZodType<T>, signal: AbortSignal, init: RequestInit = {}): Promise<T> {
    return this.circuit.run(
      () =>
        timeout(
          1_000,
          async (ending) => {
            const response = await this.send(path, { ...init, signal: ending })
            // `fetch` does not throw for a 503, and only what throws is tried again.
            if (!response.ok) throw new BankError(response.status)
            return answer.parse(await response.json())
          },
          { signal },
        ),
      // So that a client that leaves is not taken for a failure of the bank.
      { signal },
    )
  }
}

const Rate = z.object({ currency: z.string(), rate: z.number() })
const Receipt = z.object({ receipt: z.string() })

@Injectable()
export class Rates {
  private bank = inject(Bank)

  /** Reads, so it is safe to ask again. `signal` ends it when the client has gone. */
  of(currency: string, signal: AbortSignal) {
    return retry((attempt) => this.bank.ask(`/rates/${currency}`, Rate, attempt.signal), {
      safe: true,
      backoff: 50,
      total: 3_000,
      signal,
      name: 'bank rates',
    })
  }
}

export interface Transfer {
  id: string
  amount: number
}

@Injectable()
export class Transfers {
  private bank = inject(Bank)

  /** Moves money. An answer that was lost must not move it twice, so the bank gets a key. */
  send({ id, amount }: Transfer) {
    return retry(
      ({ signal, idempotencyKey }) =>
        this.bank.ask('/transfers', Receipt, signal, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
          body: JSON.stringify({ amount }),
        }),
      // From the transfer and not made up here: a run tomorrow has the same key.
      { idempotencyKey: `transfer-${id}`, backoff: 50, total: 3_000, name: 'bank transfer' },
    )
  }

  /**
   * For a job that runs every hour, and no route: who may move money is not what this example is
   * about. After `later` the transfer may have been made. The next run sends the same key.
   */
  async settle(transfer: Transfer): Promise<'sent' | 'later'> {
    try {
      await this.send(transfer)
      return 'sent'
    } catch (error) {
      if (error instanceof TimeoutError || error instanceof CircuitOpenError) return 'later'
      throw error
    }
  }
}

const ofCurrency = { params: z.object({ currency: z.string().regex(/^[A-Z]{3}$/) }), response: Rate }

@Public()
@Controller('rates')
export class RateController {
  private rates = inject(Rates)

  @Get(':currency', ofCurrency)
  find({ params, signal }: Input<typeof ofCurrency>) {
    return this.rates.of(params.currency, signal)
  }
}

export const options = (send: Send) =>
  ({
    controllers: [RateController],
    providers: [{ provide: Bank, useValue: new Bank(send) }],
    requireGuards: true,
    // A timeout is a 504, and an open circuit a 503 with Retry-After.
    mapError: [
      resilienceErrors(),
      (error) =>
        error instanceof BankError && error.status === 404
          ? new NotFoundException('The bank does not know this currency')
          : undefined,
    ],
  }) satisfies AppOptions

export const buildApp = (send: Send) => createApp(options(send))
