// The part that runs inside the server: it answers the measuring process over the channel between
// them, so no request is needed for it and none is counted.
import { Session } from 'node:inspector/promises'
import { monitorEventLoopDelay } from 'node:perf_hooks'

/** What the server spent since `begin`. */
export interface Cost {
  /** Milliseconds of all its threads. */
  cpu: number
  /** Bytes, now. */
  rss: number
  heapUsed: number
  /** Milliseconds that a timer of 10 ms came late. Windows adds up to 15 of its own. */
  eventLoopDelay: { mean: number; p99: number; max: number }
  /** The share of the time in which the event loop worked. */
  utilization: number
  /** What the server counts itself, such as SQL statements. */
  counters: Record<string, number>
}

export type ProbeMessage = { ask: string }
export type ProbeAnswer = { url: string } | { answer: unknown } | { failed: string }

const RESOLUTION = 10

export interface ProbeOptions {
  /** Where the server listens. */
  url: string
  /** Closes the server. */
  stop: () => Promise<unknown>
  /** Numbers that only go up. */
  counters?: () => Record<string, number>
  /** More questions that this server answers. */
  answers?: Record<string, () => unknown>
}

/** Call it when the server listens. Without a parent process it does nothing. */
export function serveProbe({ url, stop, counters = () => ({}), answers = {} }: ProbeOptions): void {
  if (!process.send) return
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION })
  let start = { cpu: process.cpuUsage(), loop: performance.eventLoopUtilization(), counters: counters() }
  let session: Session | undefined

  const read = (): Cost => {
    const cpu = process.cpuUsage(start.cpu)
    const { rss, heapUsed } = process.memoryUsage()
    const late = (nanoseconds: number) => Math.max(0, (nanoseconds || 0) / 1e6 - RESOLUTION)
    return {
      cpu: (cpu.user + cpu.system) / 1000,
      rss,
      heapUsed,
      eventLoopDelay: { mean: late(delay.mean), p99: late(delay.percentile(99)), max: late(delay.max) },
      utilization: performance.eventLoopUtilization(start.loop).utilization,
      counters: Object.fromEntries(
        Object.entries(counters()).map(([name, value]) => [name, value - (start.counters[name] ?? 0)]),
      ),
    }
  }

  const known: Record<string, () => unknown> = {
    begin() {
      delay.reset()
      delay.enable()
      start = { cpu: process.cpuUsage(), loop: performance.eventLoopUtilization(), counters: counters() }
    },
    read,
    /** Reads for the last time. The timer of the delays would go on in a server that has nothing to do. */
    end(): Cost {
      const cost = read()
      delay.disable()
      return cost
    },
    async startProfile() {
      session = new Session()
      session.connect()
      await session.post('Profiler.enable')
      await session.post('Profiler.setSamplingInterval', { interval: 250 }) // microseconds
      await session.post('Profiler.start')
    },
    async stopProfile() {
      const { profile } = await session!.post('Profiler.stop')
      session!.disconnect()
      return profile
    },
    async stop() {
      delay.disable()
      await stop()
    },
    ...answers,
  }

  process.on('message', async ({ ask }: ProbeMessage) => {
    let message: ProbeAnswer
    try {
      if (!known[ask]) throw new Error(`The server does not know "${ask}"`)
      message = { answer: await known[ask]() }
    } catch (error) {
      message = { failed: String(error) }
    }
    // After `stop` the measuring process ends this one: see server.ts.
    process.send!(message)
  })
  // The measuring process has died, so nobody else would end this one.
  process.on('disconnect', () => process.exit())
  process.send({ url } satisfies ProbeAnswer)
}
