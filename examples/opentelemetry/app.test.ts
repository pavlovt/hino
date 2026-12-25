import { context, propagation, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { otel } from 'hinojs/otel'
import { memoryQueue, queues } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { options } from './app.js'

// The parts of an SDK that a test needs, with an exporter that keeps the spans in memory.
const exporter = new InMemorySpanExporter()
beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
  trace.setGlobalTracerProvider(
    new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] }),
  )
})
afterEach(() => exporter.reset())

const span = (name: string) => exporter.getFinishedSpans().find((one) => one.name === name)!

test('the request, the payment and the job are one trace', async () => {
  const adapter = memoryQueue()
  const app = await createTestApp({ ...options, plugins: [otel(), queues({ adapter })] })
  expect((await app.request('/orders/42/pay', { method: 'POST' })).status).toBe(202)
  await adapter.idle()

  const names = ['POST /orders/:order/pay', 'charge card', 'send receipts', 'process receipts']
  const traces = names.map((name) => span(name).spanContext().traceId)
  expect(new Set(traces).size).toBe(1)
  await app.close()
})

test('a payment that fails is an error in the trace', async () => {
  const app = await createTestApp(options)
  expect((await app.request('/orders/declined/pay', { method: 'POST' })).status).toBe(500)
  expect(span('POST /orders/:order/pay').attributes).toMatchObject({
    'http.route': '/orders/:order/pay',
    'http.response.status_code': 500,
    'error.type': 'Error',
  })
  await app.close()
})
