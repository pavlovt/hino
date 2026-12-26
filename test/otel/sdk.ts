import { context, metrics, propagation, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics'
import {
  InMemorySpanExporter,
  type ReadableSpan,
  type Sampler,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace'

/**
 * Registers an SDK that keeps what it gets in memory. Call `stop` when the test is over. With
 * `delta` an export has only what was measured for it; by default a gauge that nobody measured has
 * its last number again, as it is with OTLP and Prometheus.
 */
export function startSdk(options: { sampler?: Sampler; delta?: boolean } = {}) {
  const exporter = new InMemorySpanExporter()
  const measured = new InMemoryMetricExporter(
    options.delta ? AggregationTemporality.DELTA : AggregationTemporality.CUMULATIVE,
  )
  const meters = new MeterProvider({
    readers: [new PeriodicExportingMetricReader({ exporter: measured, exportIntervalMillis: 3_600_000 })],
  })
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
  trace.setGlobalTracerProvider(
    new TracerProvider({
      ...(options.sampler ? { sampler: options.sampler } : {}),
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    }),
  )
  metrics.setGlobalMeterProvider(meters)
  const spans = (): ReadableSpan[] => exporter.getFinishedSpans()
  /** Exports the metrics once, and gives the points of one of them in that export. */
  const collected = async (name: string) => {
    measured.reset()
    await meters.forceFlush()
    const metric = measured
      .getMetrics()
      .at(-1)
      ?.scopeMetrics.flatMap((scope) => scope.metrics)
      .find((one) => one.descriptor.name === name)
    return metric?.dataPoints ?? []
  }
  return {
    spans,
    /** The one span of that name. */
    span(name: string): ReadableSpan {
      const found = spans().filter((span) => span.name === name)
      if (found.length !== 1) {
        throw new Error(`${found.length} spans are named "${name}": ${spans().map((span) => span.name)}`)
      }
      return found[0]!
    },
    /** What a histogram has for each set of attributes. */
    async points(name: string) {
      return (await collected(name)).map(({ attributes, value }) => ({
        attributes,
        count: (value as { count: number }).count,
      }))
    },
    /** What a gauge has for each set of attributes. */
    async gauge(name: string) {
      return (await collected(name)).map(({ attributes, value }) => ({ attributes, value: value as number }))
    },
    async stop() {
      await meters.shutdown()
      context.disable()
      propagation.disable()
      trace.disable()
      metrics.disable()
    },
  }
}

export const parentOf = (span: ReadableSpan) => span.parentSpanContext?.spanId
export const traceOf = (span: ReadableSpan) => span.spanContext().traceId
export const idOf = (span: ReadableSpan) => span.spanContext().spanId
