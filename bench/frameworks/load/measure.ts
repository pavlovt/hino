// One measurement each. What a measurement says about itself, and whether it counts, is decided here.
import { type ClientRequest, get } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import {
  type Cost,
  type LoadRequest,
  type LoadResult,
  type MeasuredServer,
  problemsOf,
  type ReadyLoad,
  startLoad,
  startServer,
} from '../../load/index.js'
import { send } from '../contract/client.js'
import { SECRET } from '../contract/tokens.js'
import { entry } from '../contract/variants.js'
import type { Group } from '../shared/run.js'
import type { Pinning } from './cores.js'

export interface Measurement {
  values: Record<string, number>
  problems: string[]
}

/** Starts the servers, each on the cores for servers. */
export type Start = (variant: string, group: Group, database?: string) => Promise<StartedServer>
export interface StartedServer {
  server: MeasuredServer
  /** When the process was started. */
  began: number
}

export const starter =
  (pinning: Pinning): Start =>
  (variant, group, database = '') =>
    pinning.asServer(async () => {
      const began = performance.now()
      const env = { BENCH_GROUP: group, JWT_SECRET: SECRET, DATABASE_URL: database }
      return { server: await startServer(entry(variant), { env }), began }
    })

/** Asks for the memory while something else runs. Returns the most. */
async function peakWhile<T>(server: MeasuredServer, work: Promise<T>): Promise<[T, number]> {
  let done = false
  let peak = 0
  const watched = work.finally(() => {
    done = true
  })
  watched.catch(() => {}) // it is awaited below
  while (!done) {
    peak = Math.max(peak, (await server.read()).rss)
    await Promise.race([wait(100), watched.catch(() => {})])
  }
  return [await watched, peak]
}

export interface LoadSettings {
  connections: number
  /** Seconds. */
  duration: number
  rate?: number
  seed: number
  /** SQL statements that one request takes, when it is one kind of request. */
  statements?: number
}

/** A server that works all the time is the limit. */
const FULL = 0.9
/** Milliseconds. A new process is slow at first, and with a rate that would look like a slow server. */
const LEAD_IN = 1000
const GENERATOR_FULL = 0.85

export async function load(
  server: MeasuredServer,
  requests: LoadRequest[],
  { connections, duration, rate, seed, statements }: LoadSettings,
): Promise<Measurement> {
  // One process that sends is hardly faster than a server that does nothing. With a rate one is
  // enough, and it can say how late it was.
  const processes = rate === undefined && connections >= 64 ? 2 : 1
  const loads: ReadyLoad[] = []
  const prepared = await Promise.allSettled(
    Array.from({ length: processes }, async (_, index) => {
      loads.push(
        await startLoad({
          url: server.url,
          requests,
          connections: connections / processes,
          duration: duration * 1000,
          ...(rate !== undefined && { rate, leadIn: LEAD_IN * Math.min(1, duration) }),
          seed: seed * 10 + index,
        }),
      )
    }),
  )
  let results: LoadResult[]
  let peak: number
  let cost: Cost
  let window: number
  try {
    const failed = prepared.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    // All are connected, so they send at the same time, and only that is in the cost.
    await server.begin()
    const began = performance.now()
    ;[results, peak] = await peakWhile(server, Promise.all(loads.map((ready) => ready.go())))
    cost = await server.end()
    window = performance.now() - began
  } finally {
    for (const ready of loads) ready.stop()
  }

  const sum = (of: (result: LoadResult) => number) => results.reduce((total, result) => total + of(result), 0)
  const count = sum(({ total }) => total.count)
  const longest = Math.max(...results.map((result) => result.duration))
  // The question at the end comes a little after the last answer.
  const utilization = Math.min(1, (cost.utilization * window) / longest)
  const busy = Math.max(...results.map(({ generator }) => generator.busy))
  const problems = results.flatMap(problemsOf)
  if (count === 0) problems.push('No request was answered')
  if (rate === undefined && connections > 4 && busy > GENERATOR_FULL && utilization < FULL) {
    problems.push(
      `The load generator was the limit: it was ${Math.round(busy * 100)}% busy, and the server ${Math.round(utilization * 100)}%`,
    )
  }
  const answered = count + sum(({ uncounted = 0 }) => uncounted)
  const perRequest = (value = 0) => (answered ? value / answered : 0)
  const made = perRequest(cost.counters.statements)
  if (statements !== undefined && Math.abs(made - statements) > statements * 0.05) {
    problems.push(`${made.toFixed(2)} SQL statements for a request and not ${statements}`)
  }
  const [{ total }] = results as [LoadResult]
  return {
    problems,
    values: {
      count,
      rps: sum(({ total }) => total.rps),
      /** Milliseconds of the processor for one request. */
      cpu: perRequest(cost.cpu),
      mean: results.reduce((all, { total }) => all + total.latency.mean * total.count, 0) / (count || 1),
      // Percentiles of two processes cannot be put together, and with a rate there is one.
      ...(processes === 1 && {
        p50: total.latency.p50,
        p95: total.latency.p95,
        p99: total.latency.p99,
        max: total.latency.max,
      }),
      ...(rate !== undefined && { rate }),
      statements: made,
      /** Milliseconds that one request waited for the database. Only with one connection it means that. */
      waited: perRequest(cost.counters.waited),
      utilization,
      generatorBusy: busy,
      peak,
    },
  }
}

/** A new process: its start, its memory at rest, and its memory under load. */
export async function lifeOf(
  start: Start,
  variant: string,
  group: Group,
  request: LoadRequest,
  duration: number,
): Promise<Measurement> {
  const { server, began } = await start(variant, group)
  try {
    await send(server.url, request.variants[0]!)
    const first = performance.now() - began
    await wait(Math.min(1000, duration * 1000))
    const { rss, heapUsed } = await server.read()
    const { values, problems } = await load(server, [request], { connections: 64, duration, seed: 1 })
    return { values: { start: first, rest: rss, heap: heapUsed, peak: values.peak! }, problems }
  } finally {
    await server.stop()
  }
}

/**
 * Server-sent events. The clients are in this process, which has nothing else to do, so the time until the last
 * of them has an event has their work in it, the same for every variant. The time of the processor is only the server's.
 */
export async function eventsOf(
  start: Start,
  variant: string,
  clients: number,
  events: number,
): Promise<Measurement> {
  const { server } = await start(variant, 'equal')
  const requests: ClientRequest[] = []
  let received = 0
  let wanted = 0
  let arrived = () => {}
  const open = () =>
    new Promise<void>((resolve, reject) => {
      const request = get(
        `${server.url}/feed`,
        { agent: false, headers: { accept: 'text/event-stream' } },
        (response) => {
          // An event ends with an empty line, which may come in two pieces.
          let last = ''
          response.setEncoding('latin1').on('data', (text: string) => {
            received += (last + text).split('\n\n').length - 1
            last = text.endsWith('\n') ? '\n' : ''
            if (received >= wanted) arrived()
          })
          response.on('error', () => {})
          resolve()
        },
      )
      request.on('error', reject)
      requests.push(request)
    })
  const until = (count: number) =>
    new Promise<void>((resolve, reject) => {
      wanted = count
      const late = setTimeout(
        () => reject(new Error(`${received} of ${wanted} events in 20 seconds`)),
        20_000,
      )
      arrived = () => {
        clearTimeout(late)
        arrived = () => {}
        resolve()
      }
      if (received >= wanted) arrived()
    })

  try {
    // The first client loads what the others then share.
    await open()
    await until(1)
    const before = await server.read()
    while (requests.length < clients) {
      await Promise.all(Array.from({ length: Math.min(100, clients - requests.length) }, open))
    }
    await until(clients)
    await wait(200)
    const connected = await server.read()
    await server.begin()
    const times: number[] = []
    for (let event = 1; event <= events; event++) {
      const from = performance.now()
      const all = until(clients * (event + 1))
      const readers = await server.ask<number>('publish')
      if (readers !== clients) throw new Error(`${readers} clients listen and not ${clients}`)
      await all
      times.push(performance.now() - from)
    }
    const cost = await server.end()
    times.sort((a, b) => a - b)
    return {
      problems:
        received === clients * (events + 1) ? [] : [`${received} events and not ${clients * (events + 1)}`],
      values: {
        /** Milliseconds until the last client has an event. */
        delivery: times[Math.floor(times.length / 2)]!,
        slowest: times.at(-1)!,
        /** Milliseconds of the processor for one event to all. */
        cpu: cost.cpu / events,
        /** Bytes for one open client. */
        client: (connected.rss - before.rss) / (clients - 1),
      },
    }
  } finally {
    // Cut off, or thousands of closed connections would keep their ports.
    for (const request of requests) request.socket?.resetAndDestroy()
    await server.stop()
  }
}
