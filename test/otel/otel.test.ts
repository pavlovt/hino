import { context, diag, metrics, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { CompositePropagator, W3CBaggagePropagator, W3CTraceContextPropagator } from '@opentelemetry/core'
import { ParentBasedSampler, SamplingDecision } from '@opentelemetry/sdk-trace'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { createEvent, EventBus, events, memoryTransport, OnEvent } from '../../src/events/index.js'
import {
  All,
  App,
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type LogFields,
  Logger,
  NotFoundException,
  type OnRequestEnd,
  Post,
  Scope,
  ServiceUnavailableException,
  Sse,
  UseGuards,
  Version,
} from '../../src/index.js'
import { mcp, Tool } from '../../src/mcp/index.js'
import { otel } from '../../src/otel/index.js'
import {
  Consume,
  createQueue,
  memoryQueue,
  type QueueAdapter,
  Queues,
  queues,
  UnrecoverableJobError,
} from '../../src/queue/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'
import { Cron, type ScheduleAdapter, Scheduler, schedule } from '../../src/schedule/index.js'
import { idOf, parentOf, startSdk, traceOf } from './sdk.js'

let sdk: ReturnType<typeof startSdk>
beforeEach(() => {
  sdk = startSdk()
})
afterEach(() => sdk.stop())

const start = (options: AppOptions) =>
  createApp({ logger: false, ...options, plugins: [otel(), ...(options.plugins ?? [])] })

/** A logger that keeps its lines. */
function lines() {
  const written: Array<{ message: string; fields: LogFields }> = []
  const write = (message: string, fields: LogFields = {}) => void written.push({ message, fields })
  return { written, logger: { debug: write, info: write, warn: write, error: write } }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** A span as the application makes one. */
const step = <T>(name: string, run: () => Promise<T> | T) =>
  trace.getTracer('test').startActiveSpan(name, async (span) => {
    try {
      return await run()
    } finally {
      span.end()
    }
  })

describe('what a request brings along', () => {
  const TRACE = '0af7651916cd43dd8448eb211c80319c'
  const headers = { traceparent: `00-${TRACE}-b7ad6b7169203331-01`, baggage: 'user=evil' }

  @Controller()
  class Out {
    /** What a call of another service would send. */
    @Get('/out') out() {
      const sent: Record<string, string> = {}
      propagation.inject(context.active(), sent)
      return sent
    }
  }
  const sentBy = async (options?: Parameters<typeof otel>[0], around = <T>(run: () => T) => run()) => {
    propagation.disable()
    propagation.setGlobalPropagator(
      new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }),
    )
    const app = await createApp({ logger: false, controllers: [Out], plugins: [otel(options)] })
    const answer = await around(() => app.request('/out', { headers }))
    return (await answer.json()) as { traceparent: string; baggage?: string }
  }

  test('its trace and no baggage, unless the app says otherwise', async () => {
    const usual = await sentBy()
    expect(usual.traceparent).toContain(TRACE)
    expect(usual.baggage).toBeUndefined()

    for (const trustCaller of [true, () => true]) {
      const all = await sentBy({ trustCaller })
      expect(all.traceparent).toContain(TRACE)
      expect(all.baggage).toBe('user=evil')
    }
    for (const trustCaller of [false, () => false]) {
      const none = await sentBy({ trustCaller })
      expect(none.traceparent).toMatch(/^00-/)
      expect(none.traceparent).not.toContain(TRACE)
      expect(none.baggage).toBeUndefined()
    }
  })

  test('baggage of the process itself stays', async () => {
    const own = propagation.setBaggage(
      context.active(),
      propagation.createBaggage({ app: { value: 'mine' } }),
    )
    expect((await sentBy({}, (run) => context.with(own, run))).baggage).toBe('app=mine')
  })

  test('nor baggage that an instrumentation in front of the app has read', async () => {
    const span = trace.getTracer('http').startSpan('GET', { kind: SpanKind.SERVER })
    const outside = propagation.setBaggage(
      trace.setSpan(context.active(), span),
      propagation.createBaggage({ user: { value: 'evil' } }),
    )
    expect((await sentBy({}, (run) => context.with(outside, run))).baggage).toBeUndefined()
    expect((await sentBy({ trustCaller: true }, (run) => context.with(outside, run))).baggage).toBe(
      'user=evil',
    )
    span.end()
  })
})

describe('requests', () => {
  const byId = { params: z.object({ id: z.string() }) }

  @Controller('users')
  class Users {
    @Get(':id', byId)
    async find({ params }: Input<typeof byId>) {
      return step('load user', async () => {
        await pause(params.id === 'slow' ? 20 : 1)
        return { id: params.id }
      })
    }

    @Get(':id/missing')
    missing() {
      throw new NotFoundException()
    }

    @Get(':id/broken')
    broken() {
      throw new RangeError('ada@example.com is out of range')
    }

    @Get(':id/unavailable')
    unavailable() {
      throw new ServiceUnavailableException()
    }

    @Get(':id/secret')
    @UseGuards(() => step('guard', () => false))
    secret() {
      return 'never'
    }

    @Post(':id', byId)
    create() {
      return new Response('busy', { status: 502 })
    }
  }

  test('a span for each request, named by its route, with the spans of the handler under it', async () => {
    const app = await start({ controllers: [Users], prefix: 'api' })
    await app.request('/api/users/42?token=secret', { headers: { 'user-agent': 'test' } })

    const request = sdk.span('GET /api/users/:id')
    expect(request.kind).toBe(SpanKind.SERVER)
    expect(request.status.code).toBe(SpanStatusCode.UNSET)
    // Nothing of the path, the query or the headers.
    expect(request.attributes).toEqual({
      'http.request.method': 'GET',
      'http.route': '/api/users/:id',
      'url.scheme': 'http',
      'http.response.status_code': 200,
    })
    expect(parentOf(sdk.span('load user'))).toBe(idOf(request))
    await app.close()
  })

  test('an incoming traceparent is the parent, and requests at once do not mix', async () => {
    const app = await start({ controllers: [Users] })
    const traceId = (n: number) => String(n).padStart(32, 'a')
    await Promise.all(
      Array.from({ length: 20 }, (_, n) =>
        app.request(`/users/${n % 2 ? 'slow' : 'fast'}`, {
          headers: { traceparent: `00-${traceId(n)}-00000000000000ab-01` },
        }),
      ),
    )
    const requests = sdk.spans().filter((span) => span.kind === SpanKind.SERVER)
    expect(requests.map(traceOf).sort()).toEqual(Array.from({ length: 20 }, (_, n) => traceId(n)).sort())
    for (const request of requests) {
      expect(parentOf(request)).toBe('00000000000000ab')
      const inner = sdk
        .spans()
        .filter((span) => span.name === 'load user' && traceOf(span) === traceOf(request))
      expect(inner.map(parentOf)).toEqual([idOf(request)])
    }
    await app.close()
  })

  test('5xx is an error with its class and without its message, and 4xx is not', async () => {
    const app = await start({ controllers: [Users] })
    for (const path of ['missing', 'broken', 'unavailable']) await app.request(`/users/7/${path}`)
    await app.request('/users/7', { method: 'POST' })

    const missing = sdk.span('GET /users/:id/missing')
    expect(missing.status.code).toBe(SpanStatusCode.UNSET)
    expect(missing.attributes).toMatchObject({ 'http.response.status_code': 404 })
    expect(missing.attributes).not.toHaveProperty('error.type')
    const errors = [
      ['GET /users/:id/broken', 500, 'RangeError'],
      ['GET /users/:id/unavailable', 503, 'ServiceUnavailableException'],
      ['POST /users/:id', 502, '502'], // nothing was thrown
    ] as const
    for (const [name, status, type] of errors) {
      const span = sdk.span(name)
      expect(span.status).toEqual({ code: SpanStatusCode.ERROR })
      expect(span.attributes).toMatchObject({ 'http.response.status_code': status, 'error.type': type })
      expect(span.events).toEqual([])
    }
    await app.close()
  })

  test('a guard that refuses, middleware that answers, and paths without a route', async () => {
    const app = await start({
      controllers: [Users],
      health: true,
      middleware: [
        async (c, next) => (c.req.header('x-stop') ? c.text('stopped', 403) : next()),
        async (_c, next) => step('middleware', next),
      ],
    })
    app.hono.get('/plain/:x', (c) => c.text('plain'))
    await app.request('/users/7/secret')
    const refused = sdk.span('GET /users/:id/secret')
    expect(refused.attributes['http.response.status_code']).toBe(403)
    expect(refused.status.code).toBe(SpanStatusCode.UNSET)
    expect(traceOf(sdk.span('guard'))).toBe(traceOf(refused))
    expect(parentOf(sdk.span('middleware'))).toBe(idOf(refused))

    await app.request('/users/7', { headers: { 'x-stop': '1' } })
    expect(sdk.span('GET /users/:id').attributes['http.response.status_code']).toBe(403)

    await app.request('/nothing/here')
    const none = sdk.span('GET')
    expect(none.attributes).not.toHaveProperty('http.route')
    expect(none.attributes['http.response.status_code']).toBe(404)

    await app.request('/plain/5')
    sdk.span('GET /plain/:x')
    await app.request('/health')
    sdk.span('GET /health')
    await app.request('/users/7', { method: 'BREW' })
    expect(sdk.span('HTTP').attributes['http.request.method']).toBe('_OTHER')
    await app.close()
  })

  test('mounted routers, with and without guards', async () => {
    const router = new Hono().use('*', (_c, next) => next())
    router.get('/files/:name', (c) => c.text(c.req.param('name')))
    router.on(['GET', 'POST'], '/any/*', (c) => c.text('any'))
    const app = await start({
      prefix: 'v1',
      mount: [
        { path: 'open', router, public: true },
        { path: 'closed', router, guards: [() => false] },
      ],
    })
    await app.request('/v1/open/files/a.txt')
    sdk.span('GET /v1/open/files/:name')
    await app.request('/v1/open/any/thing')
    sdk.span('GET /v1/open/any/*')
    await app.request('/v1/closed/files/a.txt')
    expect(sdk.span('GET /v1/closed/files/:name').attributes['http.response.status_code']).toBe(403)
    await app.request('/v1/open/nothing')
    expect(sdk.span('GET').attributes['http.response.status_code']).toBe(404)
    await app.close()
  })

  test('the route is the one that answers: a version in a header, and @All with a wildcard', async () => {
    @Controller()
    class Versions {
      @Get('posts/:slug')
      @Version('2')
      second() {
        return 'second'
      }

      @Get('posts/feed')
      feed() {
        return 'feed'
      }

      @All('files/*')
      files() {
        return 'files'
      }
    }
    const app = await start({ controllers: [Versions], versioning: { type: 'header', header: 'x-version' } })
    await app.request('/posts/feed', { headers: { 'x-version': '2' } })
    sdk.span('GET /posts/:slug')
    await app.request('/posts/feed')
    sdk.span('GET /posts/feed')
    await app.request('/files/a/b')
    sdk.span('GET /files/*')
    await app.close()
  })

  test('the end of the request scope is inside the span, also without any middleware', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class Transaction implements OnRequestEnd {
      onRequestEnd() {
        return step('commit', () => {})
      }
    }
    for (const plugins of [[], [rateLimit({ limit: 100, window: 1000 })]]) {
      const app = await start({ providers: [Transaction], plugins })
      app.hono.get('/plain', (c) => {
        app.resolve(Transaction, c)
        return c.text('ok')
      })
      const before = sdk.spans().length
      await app.request('/plain')
      const [commit, request] = sdk.spans().slice(before)
      expect([commit!.name, request!.name]).toEqual(['commit', 'GET /plain'])
      expect(parentOf(commit!)).toBe(idOf(request!))
      await app.close()
    }
  })

  test('the route is known to a sampler, and what is not sampled still runs', async () => {
    await sdk.stop()
    sdk = startSdk({
      sampler: new ParentBasedSampler({
        root: {
          shouldSample: (_context, _traceId, _name, _kind, attributes) => ({
            decision:
              attributes['http.route'] === '/health'
                ? SamplingDecision.NOT_RECORD
                : SamplingDecision.RECORD_AND_SAMPLED,
          }),
          toString: () => 'without health',
        },
      }),
    })
    @Injectable()
    class Database {
      checkHealth() {
        return step('select 1', () => true)
      }
    }
    const app = await start({ controllers: [Users], providers: [Database], health: true })
    expect((await app.request('/health')).status).toBe(200)
    await app.request('/users/1')
    expect(sdk.spans().map((span) => span.name)).toEqual(['load user', 'GET /users/:id'])
    await app.close()
  })

  test("the client's address only when it is asked for", async () => {
    const env = { incoming: { socket: { remoteAddress: '203.0.113.9' } } }
    for (const [options, expected] of [
      [undefined, undefined],
      [{ clientAddress: true }, '203.0.113.9'],
    ] as const) {
      const app = await createApp({ logger: false, controllers: [Users], plugins: [otel(options)] })
      const before = sdk.spans().length
      await app.request('/users/1', undefined, env)
      expect(sdk.spans().slice(before).at(-1)!.attributes['client.address']).toBe(expected)
      await app.close()
    }
  })

  test('the duration is measured, with few values in its attributes', async () => {
    const app = await start({ controllers: [Users] })
    for (const path of ['/users/1', '/users/2?q=1', '/users/3/broken', '/nothing']) await app.request(path)
    const points = await sdk.points('http.server.request.duration')
    const base = { 'http.request.method': 'GET', 'url.scheme': 'http' }
    expect(points).toEqual([
      { attributes: { ...base, 'http.route': '/users/:id', 'http.response.status_code': 200 }, count: 2 },
      {
        attributes: {
          ...base,
          'http.route': '/users/:id/broken',
          'http.response.status_code': 500,
          'error.type': 'RangeError',
        },
        count: 1,
      },
      { attributes: { ...base, 'http.response.status_code': 404 }, count: 1 },
    ])
    await app.close()
  })

  test('an MCP tool call is a step of the request that made it', async () => {
    @Controller('users')
    class Tools {
      @Get(':id', byId)
      @Tool({ name: 'find_user', description: 'Finds a user' })
      find({ params }: Input<typeof byId>) {
        return step('load user', () => ({ id: params.id }))
      }
    }
    const app = await start({ controllers: [Tools], plugins: [mcp({ name: 'test', version: '1.0.0' })] })
    const response = await app.request('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'find_user', arguments: { id: '7' } },
      }),
    })
    expect(response.status).toBe(200)
    const outer = sdk.span('POST /mcp')
    const inner = sdk.span('GET /users/:id')
    expect(outer.kind).toBe(SpanKind.SERVER)
    expect(inner.kind).toBe(SpanKind.INTERNAL)
    expect(parentOf(inner)).toBe(idOf(outer))
    expect(parentOf(sdk.span('load user'))).toBe(idOf(inner))
    // One request arrived.
    expect((await sdk.points('http.server.request.duration')).map((point) => point.count)).toEqual([1])
    await app.close()
  })
})

describe('streams', () => {
  let left = false
  @Controller('streams')
  class Feed {
    @Get('count')
    @Sse()
    async *count() {
      yield 1
      await step('second', () => pause(10))
      yield 2
    }

    @Get('broken')
    @Sse()
    async *broken() {
      yield 1
      throw new RangeError('no more')
    }

    @Get('endless')
    @Sse()
    async *endless({ signal }: Input) {
      try {
        for (let n = 0; ; n++) {
          signal.throwIfAborted()
          yield n
          await pause(2)
        }
      } finally {
        left = true
      }
    }
  }
  beforeEach(() => {
    left = false
  })

  test('the span ends with the stream, and what the generator does is in it', async () => {
    const app = await start({ controllers: [Feed] })
    const response = await app.request('/streams/count')
    expect(sdk.spans()).toEqual([])
    await response.text()
    const request = sdk.span('GET /streams/count')
    expect(parentOf(sdk.span('second'))).toBe(idOf(request))
    expect(request.status.code).toBe(SpanStatusCode.UNSET)
    await app.close()
  })

  test('a stream that fails is an error, though its status was 200', async () => {
    const app = await start({ controllers: [Feed] })
    await (await app.request('/streams/broken')).text()
    const span = sdk.span('GET /streams/broken')
    expect(span.status.code).toBe(SpanStatusCode.ERROR)
    expect(span.attributes).toMatchObject({ 'http.response.status_code': 200, 'error.type': 'RangeError' })
    await app.close()
  })

  test('a client that leaves ends the span, and it is no error', async () => {
    const app = await start({ controllers: [Feed] })
    const response = await app.request('/streams/endless')
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await expect.poll(() => sdk.spans().length).toBe(1)
    await expect.poll(() => left).toBe(true)
    expect(sdk.span('GET /streams/endless').status.code).toBe(SpanStatusCode.UNSET)
    await app.close()
  })

  test('closing the app ends the span of an open stream, also of one that nobody reads', async () => {
    const app = await start({ controllers: [Feed], streamGrace: 20 })
    const response = await app.request('/streams/endless')
    await response.body!.getReader().read()
    await app.request('/streams/endless') // never read
    await app.close()
    expect(sdk.spans()).toHaveLength(2)
  })

  test('a HEAD request to a stream ends at once, and closing the app does not wait for it', async () => {
    const app = await start({ controllers: [Feed], streamGrace: 20 })
    await app.request('/streams/endless', { method: 'HEAD' })
    expect(sdk.span('HEAD /streams/endless').attributes['http.response.status_code']).toBe(200)
    await app.close()
  })
})

describe('jobs, schedules and events', () => {
  const Emails = createQueue('emails', z.strictObject({ to: z.string() }), { attempts: 2, backoff: 1 })
  const add = { body: z.object({ to: z.string() }) }

  @Controller('invites')
  class Invites {
    private queues = inject(Queues)

    @Post('', add)
    async create({ body }: Input<typeof add>) {
      return this.queues.add(Emails, { to: body.to })
    }
  }

  const seen: unknown[] = []
  @Injectable()
  class Mailer {
    @Consume(Emails, { concurrency: 4 })
    send(...args: unknown[]) {
      seen.push(...args)
      const { to } = args[0] as { to: string }
      return step(`smtp ${to}`, async () => {
        await pause(2)
        if (to === 'flaky' && (args[1] as { attempt: number }).attempt === 1) throw new RangeError('later')
        if (to === 'never') throw new UnrecoverableJobError('blocked')
      })
    }
  }
  beforeEach(() => {
    seen.length = 0
  })

  const invite = (to: string) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to }),
  })

  test('one trace from the request through the queue to the consumer', async () => {
    const adapter = memoryQueue()
    const app = await start({
      controllers: [Invites],
      providers: [Mailer],
      plugins: [queues({ adapter })],
    })
    await app.request('/invites', invite('ada'))
    await adapter.idle()

    const request = sdk.span('POST /invites')
    const send = sdk.span('send emails')
    const process = sdk.span('process emails')
    const smtp = sdk.span('smtp ada')
    expect([send, process, smtp].map(traceOf)).toEqual(Array(3).fill(traceOf(request)))
    expect([send, process, smtp].map(parentOf)).toEqual([request, send, process].map(idOf))
    expect([send.kind, process.kind]).toEqual([SpanKind.PRODUCER, SpanKind.CONSUMER])
    expect(send.attributes).toEqual({
      'messaging.system.name': 'memory',
      'messaging.destination.name': 'emails',
      'messaging.operation.name': 'send',
      'messaging.operation.type': 'send',
    })
    expect(process.attributes).toEqual({
      'messaging.system.name': 'memory',
      'messaging.destination.name': 'emails',
      'messaging.operation.name': 'process',
      'messaging.operation.type': 'process',
      'messaging.message.id': '1',
      'hino.job.attempt': 1,
    })
    // The consumer sees what it saw before: the payload and the job, without the headers.
    expect(seen).toEqual([{ to: 'ada' }, { id: '1', queue: 'emails', attempt: 1, attempts: 2 }])
    await app.close()
  })

  test('jobs at once keep to their own trace, and each attempt is a span', async () => {
    const adapter = memoryQueue()
    const app = await start({
      controllers: [Invites],
      providers: [Mailer],
      plugins: [queues({ adapter })],
    })
    const names = [...Array.from({ length: 12 }, (_, n) => `user${n}`), 'flaky', 'never']
    await Promise.all(names.map((name) => app.request('/invites', invite(name))))
    await adapter.idle()
    const by = new Map(sdk.spans().map((span) => [idOf(span), span]))
    for (const name of names) {
      for (const smtp of sdk.spans().filter((span) => span.name === `smtp ${name}`)) {
        const chain = [smtp]
        while (by.has(parentOf(chain.at(-1)!)!)) chain.push(by.get(parentOf(chain.at(-1)!)!)!)
        expect(chain.map((span) => span.name)).toEqual([
          `smtp ${name}`,
          'process emails',
          'send emails',
          'POST /invites',
        ])
      }
    }
    // Fourteen requests are fourteen traces, though the consumers ran one after another.
    expect(new Set(sdk.spans().map(traceOf)).size).toBe(14)
    const failed = sdk.spans().filter((span) => span.name === 'process emails' && span.status.code)
    expect(failed.map((span) => span.attributes['error.type']).sort()).toEqual([
      'RangeError',
      'UnrecoverableJobError',
    ])
    const labels = {
      'messaging.system.name': 'memory',
      'messaging.destination.name': 'emails',
      'messaging.operation.name': 'process',
    }
    const points = await sdk.points('messaging.process.duration')
    expect(points).toHaveLength(3)
    expect(points).toEqual(
      expect.arrayContaining([
        { attributes: labels, count: 13 },
        { attributes: { ...labels, 'error.type': 'RangeError' }, count: 1 },
        { attributes: { ...labels, 'error.type': 'UnrecoverableJobError' }, count: 1 },
      ]),
    )
    await app.close()
  })

  test('a job without headers, as an older version or another adapter leaves it, starts a trace', async () => {
    let give:
      | ((job: { id: string; payload: unknown; attempt: number; attempts: number }) => Promise<void>)
      | undefined
    const adapter: QueueAdapter = {
      add: async () => ({ id: '1' }),
      consume: async (_queue, _options, handler) => {
        give = handler
        return async () => {}
      },
    }
    const app = await start({ providers: [Mailer], plugins: [queues({ adapter })] })
    await step('whatever runs here', () =>
      give!({ id: '9', payload: { to: 'old' }, attempt: 1, attempts: 1 }),
    )
    const process = sdk.span('process emails')
    expect(process.parentSpanContext).toBeUndefined()
    expect(process.attributes['messaging.system.name']).toBe('hino')
    expect(parentOf(sdk.span('smtp old'))).toBe(idOf(process))
    await app.close()
  })

  test('a tick starts a trace, a run by hand joins one, and a failure is an error', async () => {
    @Injectable()
    class Jobs {
      private log = inject(Logger)

      @Cron('0 3 * * *', { name: 'cleanup' })
      cleanup() {
        this.log.info('cleaning')
        throw new RangeError('disk full')
      }
    }
    let tick: (() => void) | undefined
    const adapter: ScheduleAdapter = {
      cron: (_expression, _options, call) => {
        tick = call
        return () => {}
      },
      interval: () => () => {},
      timeout: () => () => {},
    }
    const { written, logger } = lines()
    const app = await start({ providers: [Jobs], plugins: [schedule({ adapter })], logger })
    await step('timer', () => tick!())
    await expect.poll(() => sdk.spans().length).toBe(2)
    const run = sdk.span('cron cleanup')
    expect(run.parentSpanContext).toBeUndefined()
    expect(run.status.code).toBe(SpanStatusCode.ERROR)
    expect(run.attributes).toEqual({ 'hino.schedule.name': 'cleanup', 'error.type': 'RangeError' })
    // Hino's own line about the failure has the span too.
    expect(written.map(({ message, fields }) => [message, fields.span_id])).toEqual([
      ['cleaning', idOf(run)],
      ['Scheduled job failed', idOf(run)],
    ])
    expect(app.get(Scheduler).jobs()[0]).toMatchObject({ runs: 1, running: false })

    await step('by hand', () => app.get(Scheduler).run('cleanup'))
    const byHand = sdk.spans().find((span) => span.name === 'cron cleanup' && span !== run)!
    expect(parentOf(byHand)).toBe(idOf(sdk.span('by hand')))
    expect(await sdk.points('hino.schedule.run.duration')).toEqual([
      { attributes: { 'hino.schedule.name': 'cleanup', 'error.type': 'RangeError' }, count: 2 },
    ])
    await app.close()
  })

  test('a listener is a child of what emitted, and of nothing when another instance did', async () => {
    const Created = createEvent<{ id: number }>('user.created')
    @Injectable()
    class Welcome {
      @OnEvent(Created)
      greet() {
        return step('greet', () => {})
      }

      @OnEvent(Created)
      count() {
        throw new RangeError('no')
      }
    }
    const transport = memoryTransport()
    const options = { providers: [Welcome], plugins: [events({ transport })] }
    const app = await start(options)
    await step('request', () => app.get(EventBus).emit(Created, { id: 1 }))
    const [failed, greeted] = ['Welcome.count', 'Welcome.greet'].map(
      (name) => sdk.spans().find((span) => span.attributes['code.function.name'] === name)!,
    )
    expect(greeted!.name).toBe('on user.created')
    expect(greeted!.attributes).toEqual({
      'hino.event.name': 'user.created',
      'code.function.name': 'Welcome.greet',
    })
    expect([failed, greeted].map((span) => parentOf(span!))).toEqual(Array(2).fill(idOf(sdk.span('request'))))
    expect(failed!.attributes['error.type']).toBe('RangeError')
    expect(greeted!.status.code).toBe(SpanStatusCode.UNSET)
    await app.close()

    const other = await start({ providers: [Welcome], plugins: [events({ transport })] })
    const sender = await createApp({ logger: false, plugins: [events({ transport })] })
    const before = sdk.spans().length
    await step('broadcast', () => sender.get(EventBus).broadcast(Created, { id: 2 }))
    await expect.poll(() => sdk.spans().length).toBe(before + 4)
    const heard = sdk
      .spans()
      .slice(before)
      .filter((span) => span.name === 'on user.created')
    expect(heard.map((span) => span.parentSpanContext)).toEqual([undefined, undefined])
    await Promise.all([other.close(), sender.close()])
  })
})

describe('logs', () => {
  @Controller()
  class Logs {
    private log = inject(Logger)
    private child = inject(Logger).child({ part: 'logs' })

    @Get('log/:id')
    write() {
      this.log.info('plain')
      this.child.info('child', { trace_id: 'mine' })
      throw new Error('broken')
    }
  }

  test('each line written in a span has its ids, the access log and errors included', async () => {
    const { written, logger } = lines()
    const app = await start({ controllers: [Logs], logger, accessLog: true })
    app.logger.info('outside')
    await app.request('/log/1')
    const request = sdk.span('GET /log/:id')
    const ids = { trace_id: traceOf(request), span_id: idOf(request) }
    expect(written.map(({ message, fields }) => [message, fields])).toEqual([
      ['outside', {}],
      ['plain', ids],
      ['child', { ...ids, part: 'logs', trace_id: 'mine' }],
      ['Unhandled error', { ...ids, error: expect.any(Error), method: 'GET', path: '/log/1' }],
      ['Request', { ...ids, method: 'GET', path: '/log/1', status: 500, duration: expect.any(Number) }],
    ])
    await app.close()
  })

  test('a logger with children of its own keeps them', async () => {
    const written: LogFields[] = []
    class Library extends Logger {
      constructor(readonly native: LogFields = {}) {
        super()
      }
      debug() {}
      info(_message: string, fields?: LogFields) {
        written.push({ native: this.native, ...fields })
      }
      warn() {}
      error() {}
      override child(fields: LogFields) {
        return new Library({ ...this.native, ...fields })
      }
    }
    const app = await start({ logger: new Library() })
    await step('work', () => app.logger.child({ a: 1 }).child({ b: 2 }).info('line'))
    expect(written).toEqual([
      { native: { a: 1, b: 2 }, trace_id: expect.any(String), span_id: expect.any(String) },
    ])
    await app.close()
  })
})

describe('when OpenTelemetry itself fails', () => {
  const Tasks = createQueue<number>('tasks')
  let ran: string[] = []
  @Controller()
  class Work {
    private queues = inject(Queues)
    private bus = inject(EventBus)

    @Post('tasks')
    async create() {
      ran.push('handler')
      await this.queues.add(Tasks, 1)
      await this.bus.emit('made')
      return 'made'
    }

    @Consume(Tasks)
    consume() {
      ran.push('consumer')
    }

    @OnEvent('made')
    made() {
      ran.push('listener')
    }
  }
  const no = () => {
    throw new Error('telemetry failed')
  }
  const span = () => ({
    spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }),
    setAttribute: no,
    setStatus: no,
    end: no,
  })
  const faults: Array<[string, () => void]> = [
    ['startSpan', () => trace.setGlobalTracerProvider({ getTracer: () => ({ startSpan: no }) } as never)],
    ['a span', () => trace.setGlobalTracerProvider({ getTracer: () => ({ startSpan: span }) } as never)],
    [
      'a propagator',
      () => void propagation.setGlobalPropagator({ inject: no, extract: no, fields: () => ['traceparent'] }),
    ],
    ['getMeter', () => void metrics.setGlobalMeterProvider({ getMeter: no })],
    [
      'record',
      () =>
        void metrics.setGlobalMeterProvider({
          getMeter: () => ({ createHistogram: () => ({ record: no }) }),
        } as never),
    ],
  ]

  test.each(faults)('%s that throws: all work runs once, and it is reported', async (_, breakIt) => {
    trace.disable()
    propagation.disable()
    metrics.disable()
    breakIt()
    const reported: unknown[][] = []
    const none = () => {}
    diag.setLogger({
      error: (...line) => void reported.push(line),
      warn: none,
      info: none,
      debug: none,
      verbose: none,
    })
    ran = []
    const { written, logger } = lines()
    const adapter = memoryQueue()
    const app = await start({ controllers: [Work], plugins: [queues({ adapter }), events()], logger })
    const response = await app.request('/tasks', { method: 'POST' })
    expect([response.status, await response.text()]).toEqual([201, 'made'])
    await adapter.idle()
    await app.close()
    diag.disable()
    expect(ran.sort()).toEqual(['consumer', 'handler', 'listener'])
    expect(reported.length).toBeGreaterThan(0)
    // In OpenTelemetry's log and not as failures of the application's work.
    expect(written).toEqual([])
  })
})

test('a request that nothing answers is a 500 in its span, and no response is made up for it', async () => {
  const hono = new Hono()
  const app = await start({ hono, middleware: [async () => {}] })
  const response = await app.request('/x')
  expect(response.status).toBe(500)
  const span = sdk.span('GET')
  expect(span.attributes).toMatchObject({ 'http.response.status_code': 500, 'error.type': '500' })
  expect(span.status.code).toBe(SpanStatusCode.ERROR)
  await app.close()
})

test('a job gets the trace of the request and not the baggage that its client sent', async () => {
  propagation.disable()
  propagation.setGlobalPropagator(
    new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }),
  )
  const Tasks = createQueue<number>('tasks')
  const seen: unknown[] = []
  @Controller()
  class Producer {
    private queues = inject(Queues)

    @Post('tasks')
    async create() {
      seen.push(propagation.getActiveBaggage()?.getEntry('user')?.value)
      await this.queues.add(Tasks, 1)
    }

    @Consume(Tasks)
    consume() {
      seen.push(propagation.getActiveBaggage()?.getEntry('user')?.value)
    }
  }
  const adapter = memoryQueue()
  const app = await createApp({
    logger: false,
    controllers: [Producer],
    plugins: [otel({ trustCaller: true }), queues({ adapter })],
  })
  await app.request('/tasks', { method: 'POST', headers: { baggage: 'user=ada' } })
  await adapter.idle()
  expect(seen).toEqual(['ada', undefined])
  expect(traceOf(sdk.span('process tasks'))).toBe(traceOf(sdk.span('POST /tasks')))
  await app.close()
})

test('an SDK that starts after the app is found, and a propagator alone gives the log its ids', async () => {
  await sdk.stop()
  @Controller()
  class Logs {
    private log = inject(Logger)

    @Get('log')
    write() {
      this.log.info('line')
    }
  }
  const { written, logger } = lines()
  const app = await start({ controllers: [Logs], logger })
  const traceparent = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`
  const ask = () => app.request('/log', { headers: { traceparent } })
  await ask()
  expect(written[0]?.fields).toEqual({})

  const contexts = new AsyncLocalStorageContextManager().enable()
  context.setGlobalContextManager(contexts)
  propagation.setGlobalPropagator(new W3CTraceContextPropagator())
  await ask()
  expect(written[1]?.fields).toEqual({ trace_id: 'a'.repeat(32), span_id: expect.any(String) })
  context.disable()
  propagation.disable()

  sdk = startSdk()
  await ask()
  expect(traceOf(sdk.span('GET /log'))).toBe('a'.repeat(32))
  await app.close()
})

test('without an SDK everything runs and nothing is recorded', async () => {
  await sdk.stop()
  const extract = vi.spyOn(propagation, 'extract')
  const setSpan = vi.spyOn(trace, 'setSpan')
  const { written, logger } = lines()
  const adapter = memoryQueue()
  const Tasks = createQueue<{ n: number }>('tasks')
  const ran: unknown[] = []
  @Controller()
  class Producer {
    private queues = inject(Queues)
    private log = inject(Logger)

    @Post('tasks')
    async create() {
      this.log.info('adding')
      expect(trace.getActiveSpan()?.isRecording() ?? false).toBe(false)
      return this.queues.add(Tasks, { n: 1 })
    }
  }
  @Injectable()
  class Consumer {
    @Consume(Tasks)
    run(payload: unknown) {
      ran.push(payload)
    }
  }
  const app = await start({
    controllers: [Producer],
    providers: [Consumer],
    plugins: [queues({ adapter })],
    logger,
  })
  expect((await app.request('/tasks', { method: 'POST' })).status).toBe(201)
  await adapter.idle()
  expect(ran).toEqual([{ n: 1 }])
  // Not even asked: a request then costs a check.
  expect(extract).not.toHaveBeenCalled()
  expect(setSpan).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  expect(written).toEqual([{ message: 'adding', fields: {} }])
  expect(context.active().getValue(Symbol.for('hino.request'))).toBeUndefined()
  expect(sdk.spans()).toEqual([])
  await app.close()
  expect(app).toBeInstanceOf(App)
})
