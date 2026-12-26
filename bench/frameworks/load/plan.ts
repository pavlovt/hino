// What is measured, and how long. A whole run has to fit into an evening, so not everything is measured in
// every way: the README says what was left out and why.

import type { Topic } from '../contract/requests.js'
import type { Description } from '../contract/variants.js'
import type { Group } from '../shared/run.js'

/**
 * - `throughput-<n>`: as many requests as the server takes, on n connections
 * - `latency`: at a fixed rate, the same for every variant
 * - `profile`: a CPU profile. Only when asked for
 */
export type Kind = 'throughput-1' | 'throughput-64' | 'throughput-256' | 'upload' | 'latency' | 'profile'

export const connectionsOf = (kind: Kind): number =>
  kind === 'throughput-1' ? 1 : kind === 'throughput-256' ? 256 : kind === 'upload' ? 4 : 64

/** One connection shows the way of one request, and how much of it is the wait for the database. */
const ALONE = [
  ...['json', 'body-small', 'guard'],
  ...['row', 'page', 'order', 'five-queries', 'insert', 'transaction'],
]
const MANY = ['json', 'body-small', 'guard', 'row', 'transaction']
export const LATENCY = ['json', 'body-small', 'guard', 'rows', 'row', 'order', 'transaction', 'mixed']

export interface Measured {
  name: string
  topic: Topic | 'mixed'
}

export function kindsOf(group: Group, { name, topic }: Measured, variant: Description): Kind[] {
  if (variant.without?.includes(name)) return []
  if (variant.requests && !variant.requests.includes(topic)) return []
  if (topic === 'files') return ['upload']
  if (group === 'bare' || variant.table !== 'main') return ['throughput-64']
  return [
    'throughput-64',
    ...(ALONE.includes(name) ? (['throughput-1'] as const) : []),
    ...(MANY.includes(name) ? (['throughput-256'] as const) : []),
    ...(LATENCY.includes(name) ? (['latency'] as const) : []),
  ]
}

/** Requests per second. Below it a latency takes longer, or its p99 would be a handful of requests. */
const SLOW = 500
export const latencyTime = ({ latencyDuration }: Settings, rate: number) =>
  rate < SLOW ? latencyDuration * 2.5 : latencyDuration

/** For a result to publish. */
export const ROUNDS = 5
/** Percent of the computer that other work may take. */
export const BUSY = 10

export interface Settings {
  rounds: number
  /** Seconds of one measurement, without the warm-up. */
  duration: number
  /** Percentiles need more requests than an average. */
  latencyDuration: number
  /** Seconds, once for each request in each process. */
  warmup: number
  /** Seconds of a mix of all requests, the same for each new process. */
  mix: number
  /** Orders in the database. */
  size: number
  /** Different rows that a request asks for. */
  samples: number
  /** Clients of the events, and events that each gets. */
  clients: number
  events: number
}

export const FULL: Settings = {
  rounds: ROUNDS,
  duration: 2,
  latencyDuration: 4,
  warmup: 1,
  mix: 2,
  size: 100_000,
  samples: 500,
  clients: 1000,
  events: 100,
}
/** To see that everything works. Its numbers say nothing. */
export const SHORT: Settings = {
  rounds: 1,
  duration: 0.25,
  latencyDuration: 0.25,
  warmup: 0.1,
  mix: 0.2,
  size: 1000,
  samples: 20,
  clients: 1000,
  events: 5,
}
