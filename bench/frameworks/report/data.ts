// What a result says, and what it does not say: a difference inside the spread is a tie.
import type { Description } from '../contract/variants.js'

export interface Result {
  name: string
  doubts: string[]
  date: string
  end: string
  settings: {
    mix: number
    duration: number
    latencyDuration: number
    warmup: number
    clients: number
    events: number
  }
  machine: {
    cpu: string
    cores: number
    hybrid: boolean
    masks?: { servers: string; generators: string }
    memory: number
    system: string
    node: string
  }
  code: { commit: string; changed: boolean }
  database?: { orders: number; storage: string; version: string }
  rates: Record<string, { rate: number }>
  variants: Record<
    string,
    Description & { versions: Record<string, string>; size: { bytes: number; packages: number } }
  >
  parts: Array<{
    group: string
    request: string
    variant: string
    kind: string
    rounds: Array<{ values: Record<string, number> }>
    discarded: unknown[]
  }>
}

/** The middle of the rounds, and the lowest and the highest. */
export interface Cell {
  value: number
  low: number
  high: number
}

export class Results {
  readonly #parts: Map<string, Result['parts'][number]>

  constructor(readonly result: Result) {
    this.#parts = new Map(
      result.parts.map((part) => [[part.group, part.request, part.variant, part.kind].join(), part]),
    )
  }

  /** In the order of the tables. */
  variants(...tables: Array<Description['table']>): string[] {
    return Object.keys(this.result.variants)
      .filter((name) => tables.includes(this.result.variants[name]!.table))
      .sort((a, b) => this.result.variants[a]!.order - this.result.variants[b]!.order)
  }

  /** `of`: the name of a value, or how to get a number from all of them. */
  cell(
    at: { group: string; request: string; variant: string; kind: string },
    of: string | ((values: Record<string, number>) => number),
  ): Cell | undefined {
    const part = this.#parts.get([at.group, at.request, at.variant, at.kind].join())
    const numbers = (part?.rounds ?? [])
      .map(({ values }) => (typeof of === 'string' ? values[of] : of(values)))
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => a - b)
    if (numbers.length === 0) return undefined
    const middle = numbers.length / 2
    const value = (numbers[Math.floor(middle)]! + numbers[Math.ceil(middle) - 1]!) / 2
    return { value, low: numbers[0]!, high: numbers.at(-1)! }
  }
}

/** Which of them is the best, and which cannot be told from it: their rounds overlap. */
export function bestOf(cells: Array<Cell | undefined>, better: 'more' | 'less'): boolean[] {
  const there = cells.filter((cell) => cell !== undefined)
  if (there.length === 0) return cells.map(() => false)
  const best = there.reduce((a, b) => ((better === 'more' ? b.value > a.value : b.value < a.value) ? b : a))
  return cells.map((cell) => cell !== undefined && cell.low <= best.high && cell.high >= best.low)
}

/** `a - b`, and whether all of the difference is inside the spread. */
export function difference(a: Cell, b: Cell): Cell & { tie: boolean } {
  return {
    value: a.value - b.value,
    low: a.low - b.high,
    high: a.high - b.low,
    tie: a.low <= b.high && a.high >= b.low,
  }
}

export function number(value: number): string {
  const digits = Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
/** Half of the distance between the lowest and the highest, in percent. */
export const spread = ({ value, low, high }: Cell) => (value ? (high - low) / 2 / Math.abs(value) : 0) * 100
