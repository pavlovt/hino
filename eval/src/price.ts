// What a call costs, and the limit that no run can pass.
import { appendFileSync } from 'node:fs'
import type { Usage as ApiUsage } from '@anthropic-ai/sdk/resources/messages'

/** USD for a million tokens. */
interface Rates {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
}
export interface Price extends Rates {
  /** Other rates for the whole call when its prompt, with what came from the cache, is longer. */
  long?: { over: number } & Rates
}

/** Read from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-26. */
const PRICES = new Map<string, Price>([
  ['claude-sonnet-5-6', { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 }],
  [
    'claude-haiku-5-5',
    {
      ...{ input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
      long: { over: 100_000, input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 },
    },
  ],
])
export function priceOf(model: string): Price {
  const price = PRICES.get(model)
  if (!price) throw new Error(`no price for the model \`${model}\`: add it to eval/src/price.ts`)
  return price
}

export interface Usage {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
}
export const NO_USAGE: Usage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
export const usageOf = (usage: ApiUsage): Usage => ({
  input: usage.input_tokens,
  cacheWrite: usage.cache_creation_input_tokens ?? 0,
  cacheRead: usage.cache_read_input_tokens ?? 0,
  output: usage.output_tokens,
})
export const plus = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output,
})

const ratesFor = (price: Price, prompt: number): Rates =>
  price.long && prompt > price.long.over ? price.long : price

export function costOf(price: Price, usage: Usage): number {
  const rates = ratesFor(price, usage.input + usage.cacheWrite + usage.cacheRead)
  return (
    (usage.input * rates.input +
      usage.cacheWrite * rates.cacheWrite +
      usage.cacheRead * rates.cacheRead +
      usage.output * rates.output) /
    1e6
  )
}

/** Tokens that the API adds to a prompt for tools. The pricing page says 285 and 286. */
const TOOL_TOKENS = 1_000
/**
 * The most that a call can cost: a token for each byte of the request, one for each token that the
 * model wrote before (its thinking may count again and is not in the request in full), nothing from
 * the cache, and every token of output.
 */
export function worstCase(price: Price, bytes: number, writtenBefore: number, maxTokens: number): number {
  const prompt = bytes + writtenBefore + TOOL_TOKENS
  const rates = ratesFor(price, prompt)
  return (prompt * Math.max(rates.input, rates.cacheWrite) + maxTokens * rates.output) / 1e6
}

/** What is spent and what the calls in flight may still cost. Together they never pass the limit. */
export class Budget {
  spent: number
  private held = new Map<number, number>()
  private ids = 0
  private waiting: (() => void)[] = []

  constructor(
    readonly limit: number,
    spent = 0,
    /** A file that gets a line before each call and one after it, for `--resume`. */
    private ledger?: string,
  ) {
    this.spent = spent
  }

  get reserved(): number {
    return [...this.held.values()].reduce((sum, amount) => sum + amount, 0)
  }

  private write(line: object) {
    if (this.ledger) appendFileSync(this.ledger, `${JSON.stringify(line)}\n`)
  }

  /**
   * Holds `amount` for a call. When only the calls in flight stand in the way, it waits for them,
   * for they mostly cost less than they hold. `undefined` when it does not fit without them either.
   */
  async reserve(
    amount: number,
    what: object,
  ): Promise<{ settle(cost: number, more?: object): void } | undefined> {
    while (this.spent + this.reserved + amount > this.limit) {
      if (this.held.size === 0 || this.spent + amount > this.limit) return undefined
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    const id = ++this.ids
    // The time makes the id one of its own in a ledger that a resumed run goes on with.
    const call = `${process.pid}-${Date.now()}-${id}`
    this.held.set(id, amount)
    this.write({ call, reserved: amount, ...what })
    return {
      settle: (cost, more = {}) => {
        if (!this.held.delete(id)) return
        this.spent += cost
        this.write({ call, cost, ...more })
        for (const wake of this.waiting.splice(0)) wake()
      },
    }
  }
}

/** What a ledger says was spent. A call that was never settled counts in full. */
export function spentIn(ledger: string): number {
  const calls = new Map<string, number>()
  for (const line of ledger.split('\n').filter(Boolean)) {
    let entry: { call: string; reserved?: number; cost?: number }
    try {
      entry = JSON.parse(line)
    } catch {
      continue // the process was stopped while it wrote the line; the reservation is in front of it
    }
    calls.set(entry.call, entry.cost ?? entry.reserved ?? 0)
  }
  return [...calls.values()].reduce((sum, amount) => sum + amount, 0)
}
