import { SpanStatusCode, trace } from '@opentelemetry/api'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Controller, createApp, Get } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { circuitBreaker, retry } from '../../src/resilience/index.js'
import { watching } from '../../src/resilience/watch.js'
import { idOf, parentOf, startSdk } from '../otel/sdk.js'

let sdk: ReturnType<typeof startSdk>
beforeEach(() => {
  sdk = startSdk()
})
afterEach(() => sdk.stop())

test('the attempts and the changes of a circuit are in the trace of the request', async () => {
  const breaker = circuitBreaker('bank', { failures: 2 })
  let calls = 0
  @Controller()
  class Rates {
    @Get('/rates') list() {
      return retry(
        () =>
          breaker.run(() => {
            calls++
            trace.getActiveSpan()?.setAttribute('test.call', calls)
            throw new TypeError('fetch failed')
          }),
        { safe: true, backoff: 1, name: 'bank rates' },
      )
    }
  }
  const app = await createApp({ logger: false, controllers: [Rates], plugins: [otel()] })
  await app.request('/rates')
  await app.close()

  const attempts = sdk.spans().filter((span) => span.name === 'attempt bank rates')
  expect(attempts.map((span) => span.attributes)).toEqual([
    { 'hino.retry.name': 'bank rates', 'hino.retry.attempt': 1, 'test.call': 1, 'error.type': 'TypeError' },
    { 'hino.retry.name': 'bank rates', 'hino.retry.attempt': 2, 'test.call': 2, 'error.type': 'TypeError' },
    // The third found the circuit open.
    { 'hino.retry.name': 'bank rates', 'hino.retry.attempt': 3, 'error.type': 'CircuitOpenError' },
  ])
  const request = sdk.span('GET /rates')
  for (const span of attempts) {
    expect(parentOf(span)).toBe(idOf(request))
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
  }
  expect(attempts.map((span) => span.events.map((event) => [event.name, event.attributes]))).toEqual([
    [],
    [['hino.circuit', { 'hino.circuit.name': 'bank', 'hino.circuit.state': 'open' }]],
    [],
  ])
})

test('an attempt that goes well is a span without an error', async () => {
  const app = await createApp({ logger: false, plugins: [otel()] })
  expect(await retry(() => 'answer', { safe: true })).toBe('answer')
  await app.close()
  const span = sdk.span('attempt call')
  expect(span.status.code).toBe(SpanStatusCode.UNSET)
  expect(span.attributes).toEqual({ 'hino.retry.name': 'call', 'hino.retry.attempt': 1 })
})

test('nobody watches without otel(), nor after its app has closed', async () => {
  expect(watching()).toBeUndefined()
  const one = await createApp({ logger: false, plugins: [otel()] })
  const two = await createApp({ logger: false, plugins: [otel()] })
  await one.close()
  expect(watching()).toBeDefined()
  await two.close()
  expect(watching()).toBeUndefined()
  expect(await retry(() => 'answer', { safe: true })).toBe('answer')
  expect(sdk.spans()).toEqual([])
})
