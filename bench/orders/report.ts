// From the rounds of one kind of request to one line.
import { type Cost, type LoadResult, problemsOf } from '../load/index.js'

export interface Round {
  load: LoadResult
  /** When the load ended. */
  atEnd: Cost
  /** When its jobs were done too. The same for requests that write nothing. */
  cost: Cost
  /** Milliseconds from the last answer until the outbox and the queue were empty. */
  drain?: number
  /** Jobs that were given up. */
  failedJobs?: number
}

/** The median of the rounds, and the lowest and the highest. */
export interface Value {
  median: number
  min: number
  max: number
}

export interface Row {
  name: string
  rps: Value
  p50: Value
  p95: Value
  p99: Value
  /** Milliseconds of CPU for a request, with the jobs that it causes. */
  cpu: Value
  /** Bytes. */
  rss: Value
  /** Milliseconds, the 99th percentile. */
  eventLoopDelay: Value
  /** SQL statements for a request, with those of the outbox and the jobs. */
  statements: Value
  /** Milliseconds. */
  drain?: Value
  /** The most of all rounds, from 0 to 1. */
  generatorBusy: number
  /** With a rate: how late the generator sent, in milliseconds. The most of all rounds. */
  generatorLate?: { p99: number; max: number }
}

/** Why a round does not count. */
export function problemsOfRound({ load, failedJobs = 0 }: Round): string[] {
  return [...problemsOf(load), ...(failedJobs > 0 ? [`${failedJobs} jobs failed for good`] : [])]
}

export function valueFrom(values: number[]): Value {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length / 2
  const median = Number.isInteger(middle)
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[Math.floor(middle)]!
  return { median, min: sorted[0]!, max: sorted.at(-1)! }
}

export function rowOf(name: string, rounds: Round[]): Row {
  const over = (get: (round: Round) => number) => valueFrom(rounds.map(get))
  const perRequest = (total: number, { load }: Round) => (load.total.count ? total / load.total.count : 0)
  const late = rounds.flatMap(({ load }) => load.generator.schedule?.late ?? [])
  return {
    name,
    rps: over(({ load }) => load.total.rps),
    p50: over(({ load }) => load.total.latency.p50),
    p95: over(({ load }) => load.total.latency.p95),
    p99: over(({ load }) => load.total.latency.p99),
    cpu: over((round) => perRequest(round.cost.cpu, round)),
    rss: over(({ atEnd }) => atEnd.rss),
    eventLoopDelay: over(({ atEnd }) => atEnd.eventLoopDelay.p99),
    statements: over((round) => perRequest(round.cost.counters.statements ?? 0, round)),
    ...(rounds.some(({ drain }) => drain !== undefined) && { drain: over(({ drain = 0 }) => drain) }),
    generatorBusy: Math.max(...rounds.map(({ load }) => load.generator.busy)),
    ...(late.length > 0 && {
      generatorLate: {
        p99: Math.max(...late.map(({ p99 }) => p99)),
        max: Math.max(...late.map(({ max }) => max)),
      },
    }),
  }
}

/** `1234 ±5%`: half of the way from the lowest round to the highest. A smaller difference is none. */
function show({ median, min, max }: Value, digits: number, divide = 1): string {
  if (min === max) return (median / divide).toFixed(digits)
  const spread = median ? ((max - min) / 2 / median) * 100 : 0
  return `${(median / divide).toFixed(digits)} ±${spread.toFixed(0)}%`
}

/** `own` are the statements inside of one request, without those of the outbox and the jobs. */
export function table(rows: Row[], own: Record<string, string[]>): string {
  const head = [
    'request',
    'req/s',
    'p50 ms',
    'p95 ms',
    'p99 ms',
    'CPU ms/req',
    'RSS MB',
    'loop p99 ms',
    'SQL',
    'SQL all',
    'drain s',
  ]
  const lines = rows.map((row) => [
    row.name,
    show(row.rps, 0),
    show(row.p50, 2),
    show(row.p95, 2),
    show(row.p99, 2),
    show(row.cpu, 3),
    show(row.rss, 0, 1024 * 1024),
    show(row.eventLoopDelay, 1),
    own[row.name]?.length.toString() ?? '-',
    row.statements.median.toFixed(2),
    row.drain ? show(row.drain, 1, 1000) : '-',
  ])
  const widths = head.map((title, i) => Math.max(title.length, ...lines.map((line) => line[i]!.length)))
  return [head, ...lines]
    .map((line) =>
      line.map((cell, i) => (i ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!))).join('  '),
    )
    .join('\n')
}
