import type { Attributes, BatchObservableResult, Meter, ObservableGauge } from '@opentelemetry/api'
import type { App } from '../app.js'
import type { Backlog } from '../backlog.js'
import { bare } from '../error-for-log.js'

/** How long an export of the metrics waits for a store, in milliseconds. The other metrics wait too. */
const PATIENCE = 2_000
/** A store that fails now and then is logged once in this time. */
const QUIET = 60_000

type Observe = (gauge: ObservableGauge, value: number, attributes: Attributes) => void

const STATES = ['waiting', 'delayed', 'active', 'failed'] as const

/** The apps of the process that report through a meter, with what adds one and takes it away. */
const reporters = new WeakMap<Meter, Reporter>()
interface Reporter {
  readonly apps: Set<App>
  end(): void
}

interface Asked {
  /** The question that has no answer yet. */
  running: Promise<unknown> | undefined
  /** A line in the log told of this outage. */
  told: boolean
  warned: number
}

/**
 * Reports what waits in the queues and the outbox of an app as gauges. The stores are asked when
 * the SDK collects the metrics. Returns what ends it.
 */
export function reportBacklogs(meter: Meter, app: App): () => void {
  const reporter = reporters.get(meter) ?? startReporter(meter)
  reporters.set(meter, reporter)
  reporter.apps.add(app)
  return () => {
    reporter.apps.delete(app)
    if (reporter.apps.size > 0 || reporters.get(meter) !== reporter) return
    reporters.delete(meter)
    reporter.end()
  }
}

/** One for all apps of the process: of two numbers for the same attributes the SDK keeps the last. */
function startReporter(meter: Meter): Reporter {
  const apps = new Set<App>()
  // Gauges and no up-down counters: every process that shares the store sees the same number, and
  // a backend would add those up.
  const jobs = meter.createObservableGauge('hino.queue.job.count', {
    unit: '{job}',
    description:
      'Jobs in the queue, by state. Every process that consumes the queue reports the same number.',
  })
  const messages = meter.createObservableGauge('hino.outbox.message.count', {
    unit: '{message}',
    description: 'Messages in the outbox that are not sent yet. Every instance reports the same number.',
  })
  const oldest = meter.createObservableGauge('hino.outbox.message.oldest_age', {
    unit: 's',
    description: 'Age of the oldest message in the outbox that is not sent yet.',
  })
  const asked = new WeakMap<Backlog, Asked>()

  /** What the store answers, or `undefined` when it does not: then nothing is measured this time. */
  const answer = async <T>(app: App, backlog: Backlog, read: () => Promise<T>): Promise<T | undefined> => {
    const state = asked.get(backlog) ?? { running: undefined, told: false, warned: -QUIET }
    asked.set(backlog, state)
    // One question at a time. Two exporters share the answer, and a store that hangs is not asked
    // again with each export.
    state.running ??= (async () => read())().finally(() => {
      state.running = undefined
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const found = await Promise.race([
        state.running as Promise<T>,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`No answer in ${PATIENCE} ms`)), PATIENCE)
        }),
      ])
      state.told = false
      return found
    } catch (error) {
      // Once for each outage: one that begins in the quiet time is told after it, if it lasts. And
      // not when the app has closed the store in the meantime.
      const now = performance.now()
      if (!state.told && now - state.warned >= QUIET && app._backlogs.has(backlog)) {
        state.told = true
        state.warned = now
        app.logger.warn('Metrics: what waits could not be read, so its gauge is out of date', {
          ...(backlog.kind === 'queue' ? { queue: backlog.name } : { outbox: true }),
          error: bare(error),
        })
      }
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  const measure = async (app: App, backlog: Backlog, observe: Observe): Promise<void> => {
    if (backlog.kind === 'outbox') {
      for (const { kind, waiting, age } of (await answer(app, backlog, () => backlog.read())) ?? []) {
        observe(messages, waiting, { 'hino.outbox.message.kind': kind })
        observe(oldest, age, { 'hino.outbox.message.kind': kind })
      }
      return
    }
    const counts = await answer(app, backlog, () => backlog.read())
    for (const state of STATES) {
      const count = counts?.[state]
      // An adapter need not know every state.
      if (typeof count !== 'number' || !Number.isFinite(count)) continue
      observe(jobs, count, {
        'messaging.system.name': backlog.system,
        'messaging.destination.name': backlog.name,
        'hino.queue.job.state': state,
      })
    }
  }

  const gauges = [jobs, messages, oldest]
  const collect = async (result: BatchObservableResult) => {
    // The largest for each set of attributes, as one takes it over the processes too. Otherwise an
    // empty outbox could hide the one of another app that is stuck.
    const largest = new Map<ObservableGauge, Map<string, { value: number; attributes: Attributes }>>()
    const observe: Observe = (gauge, value, attributes) => {
      const points = largest.get(gauge) ?? new Map()
      largest.set(gauge, points)
      const key = JSON.stringify(attributes)
      if (value > (points.get(key)?.value ?? Number.NEGATIVE_INFINITY)) points.set(key, { value, attributes })
    }
    await Promise.all(
      [...apps].flatMap((app) => [...app._backlogs].map((backlog) => measure(app, backlog, observe))),
    )
    for (const [gauge, points] of largest) {
      for (const { value, attributes } of points.values()) result.observe(gauge, value, attributes)
    }
  }
  meter.addBatchObservableCallback(collect, gauges)
  return { apps, end: () => meter.removeBatchObservableCallback(collect, gauges) }
}
