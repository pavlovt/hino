import { createRequire } from 'node:module'
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Controller, createApp, Get, inject, Logger, Sse } from '../../src/index.js'
import { type Listening, listen } from '../../src/node/index.js'
import { otel } from '../../src/otel/index.js'
import { idOf, parentOf, startSdk, traceOf } from './sdk.js'

// A real server, with and without the instrumentation of `node:http` in front of the app.

@Controller('users')
class Users {
  private log = inject(Logger)

  @Get(':id')
  find() {
    this.log.info('found')
    return trace.getTracer('test').startActiveSpan('load user', (span) => {
      span.end()
      return { ok: true }
    })
  }

  @Get(':id/broken')
  broken() {
    throw new Error('broken')
  }

  @Get(':id/events')
  @Sse()
  async *events() {
    for (let n = 0; ; n++) {
      yield n
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
  }
}

let sdk: ReturnType<typeof startSdk>
let instrumentation: HttpInstrumentation | undefined
let server: Listening
let url: string
const logged: unknown[] = []

beforeEach(() => {
  sdk = startSdk()
  logged.length = 0
})
afterEach(async () => {
  await server.close()
  instrumentation?.disable()
  instrumentation = undefined
  await sdk.stop()
})

async function serve() {
  const write = (_message: string, fields: object = {}) => void logged.push(fields)
  const app = await createApp({
    controllers: [Users],
    plugins: [otel()],
    logger: { debug: write, info: write, warn: write, error: write },
  })
  server = await listen(app, { port: 0, signals: false, hostname: '127.0.0.1' })
  url = `http://127.0.0.1:${server.port}`
}

/** Patches `http.Server` for this process, as a process does that loads its SDK first. */
function instrument() {
  instrumentation = new HttpInstrumentation({ disableOutgoingRequestInstrumentation: true })
  createRequire(import.meta.url)('node:http')
}

const traceparent = `00-${'a'.repeat(32)}-00000000000000ab-01`

async function leaveStream() {
  const leaving = new AbortController()
  const response = await fetch(`${url}/users/1/events`, { signal: leaving.signal })
  await response.body!.getReader().read()
  expect(sdk.spans()).toEqual([])
  leaving.abort()
  await expect.poll(() => sdk.spans().length).toBe(1)
  const span = sdk.span('GET /users/:id/events')
  expect(span.kind).toBe(SpanKind.SERVER)
  expect(span.status.code).toBe(SpanStatusCode.UNSET)
}

test('over a connection that is kept alive, each request has its own trace', async () => {
  await serve()
  for (let i = 0; i < 3; i++) await (await fetch(`${url}/users/${i}`)).json()
  const requests = sdk.spans().filter((span) => span.name === 'GET /users/:id')
  expect(requests.map((span) => span.parentSpanContext)).toEqual([undefined, undefined, undefined])
  expect(new Set(requests.map(traceOf)).size).toBe(3)
})

test('a client that leaves a stream ends its span', async () => {
  await serve()
  await leaveStream()
})

test('a server span of the HTTP instrumentation gets the route, and there is no second one', async () => {
  instrument()
  await serve()
  await (await fetch(`${url}/users/1`, { headers: { traceparent } })).json()
  await (await fetch(`${url}/users/1/broken`)).text()
  await expect.poll(() => sdk.spans().length).toBe(3)

  const request = sdk.span('GET /users/:id')
  expect(request.instrumentationScope.name).toBe('@opentelemetry/instrumentation-http')
  expect(request.attributes['http.route']).toBe('/users/:id')
  expect(parentOf(request)).toBe('00000000000000ab')
  expect(parentOf(sdk.span('load user'))).toBe(idOf(request))
  expect(logged).toContainEqual({ trace_id: traceOf(request), span_id: idOf(request) })
  expect(sdk.span('GET /users/:id/broken').status.code).toBe(SpanStatusCode.ERROR)

  // Counted once, by the instrumentation, and by route.
  const points = await sdk.points('http.server.request.duration')
  expect(points.map((point) => [point.attributes['http.route'], point.count])).toEqual([
    ['/users/:id', 1],
    ['/users/:id/broken', 1],
  ])
})

test('with the HTTP instrumentation, a stream ends its span too', async () => {
  instrument()
  await serve()
  await leaveStream()
})
