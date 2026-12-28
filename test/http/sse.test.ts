import { Validator } from '@seriousme/openapi-schema-validator'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { requestId } from 'hono/request-id'
import { describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { ClientError, createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  type App,
  Controller,
  createApp,
  Get,
  Header,
  Injectable,
  type Input,
  inject,
  type LoggerLike,
  NotFoundException,
  type OnRequestEnd,
  Post,
  Scope,
  Sse,
  sse,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

/** Lets a test decide when a generator goes on. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

function recordingLogger() {
  const errors: string[] = []
  const logger: LoggerLike = {
    debug() {},
    info() {},
    warn() {},
    error: (message) => void errors.push(message),
  }
  return { logger, errors }
}

const byId = { params: z.object({ id: z.coerce.number() }) }
const words = { ...byId, response: z.object({ text: z.string() }) }

let log: string[] = []

@Injectable({ scope: Scope.REQUEST })
class Session implements OnRequestEnd {
  onRequestEnd(error?: unknown) {
    log.push(`session ended${error ? ` with ${(error as Error).message}` : ''}`)
  }
}

@Controller({ path: 'posts', scope: Scope.REQUEST })
class PostController {
  private session = inject(Session)

  @Sse()
  @Get('count')
  async *count() {
    yield 1
    yield 'two'
    yield { three: 3 }
    yield sse({ event: 'done', id: 7, data: { total: 3 } })
  }

  @Sse()
  @Header('x-accel-buffering', 'no')
  @Post(':id/summary', words)
  async *summary({ params }: Input<typeof words>) {
    if (params.id === 404) throw new NotFoundException(`No post ${params.id}`)
    yield { text: 'first', secret: 'not sent' }
    if (params.id === 500) throw new Error('model went away')
    if (params.id === 409) throw new NotFoundException('gone meanwhile')
    if (params.id === 422) yield { text: 5 } as never
    yield { text: 'second' }
    log.push(`handler finished, session is ${this.session.constructor.name}`)
  }

  @Sse()
  @Get('empty')
  async *empty() {}

  @Sse()
  @Get('bad-event', { response: z.object({ text: z.string() }) })
  async *badEvent() {
    try {
      yield { text: 1 } as never
    } finally {
      log.push('generator released')
    }
  }

  @Sse()
  @Get('bad-first')
  async *badFirst(_input: Input, c: Context) {
    c.header('x-reached', 'yes')
    yield* [] as never[]
    throw new Error('before the first event')
  }

  @Sse()
  @Get('passthrough')
  async passthrough(_input: Input, c: Context) {
    return c.text('not a stream', 202)
  }

  @Sse()
  @Get('wrong')
  wrong() {
    return { not: 'iterable' } as never as AsyncIterable<unknown>
  }
}

async function build(options: { logger?: LoggerLike; streamGrace?: number } = {}) {
  log = []
  return createApp({
    controllers: [PostController],
    logger: options.logger ?? false,
    streamGrace: options.streamGrace,
  })
}

describe('@Sse', () => {
  test('each yielded value is one JSON event, and sse() names one', async () => {
    const app = await build()
    const response = await app.request('/posts/count')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(await response.text()).toBe(
      'data: 1\n\ndata: "two"\n\ndata: {"three":3}\n\nevent: done\ndata: {"total":3}\nid: 7\n\n',
    )
  })

  test('a POST that streams answers 200, with the input validated and @Header applied', async () => {
    const app = await build()
    const response = await app.request('/posts/1/summary', { method: 'POST' })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-accel-buffering')).toBe('no')
    const invalid = await app.request('/posts/abc/summary', { method: 'POST' })
    expect(invalid.status).toBe(400)
    expect(invalid.headers.get('content-type')).toBe('application/problem+json')
  })

  test('the response schema is applied to each event', async () => {
    const app = await build()
    const response = await app.request('/posts/1/summary', { method: 'POST' })
    expect(await response.text()).toBe('data: {"text":"first"}\n\ndata: {"text":"second"}\n\n')
  })

  test('an error before the first event is an ordinary HTTP error', async () => {
    const app = await build()
    const response = await app.request('/posts/404/summary', { method: 'POST' })
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({ status: 404, detail: 'No post 404' })
    expect(log).toEqual(['session ended with No post 404'])
  })

  test('an unknown error after the first event ends the stream with an error event and no detail', async () => {
    const { logger, errors } = recordingLogger()
    const app = await build({ logger })
    const response = await app.request('/posts/500/summary', { method: 'POST' })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(
      'data: {"text":"first"}\n\nevent: error\ndata: {"type":"about:blank","title":"Internal Server Error","status":500}\n\n',
    )
    expect(errors).toEqual(['Unhandled error'])
    expect(log).toEqual(['session ended with model went away'])
  })

  test('an HttpException after the first event is sent as its problem document', async () => {
    const app = await build()
    const text = await (await app.request('/posts/409/summary', { method: 'POST' })).text()
    expect(text).toContain(
      'event: error\ndata: {"type":"about:blank","title":"Not Found","status":404,"detail":"gone meanwhile"}\n\n',
    )
  })

  test('an event that does not match the schema ends the stream with a 500 error event', async () => {
    const { logger, errors } = recordingLogger()
    const app = await build({ logger })
    const text = await (await app.request('/posts/422/summary', { method: 'POST' })).text()
    expect(text).toBe(
      'data: {"text":"first"}\n\nevent: error\ndata: {"type":"about:blank","title":"Internal Server Error","status":500}\n\n',
    )
    expect(errors[0]).toBe('Event does not match the route schema')
  })

  test('a first event that does not match the schema is a 500, and the generator is released', async () => {
    const app = await build()
    const response = await app.request('/posts/bad-event')
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    await tick()
    expect(log).toEqual(['generator released', 'session ended with Internal Server Error'])
  })

  test('a value that JSON has no word for is sent as null', async () => {
    @Controller()
    class GapController {
      @Sse()
      @Get('gaps')
      async *gaps() {
        yield undefined
        yield sse({ event: 'ping', data: undefined })
      }
    }
    const app = await createApp({ controllers: [GapController], logger: false })
    expect(await (await app.request('/gaps')).text()).toBe('data: null\n\nevent: ping\ndata: null\n\n')
  })

  test('a response schema may validate asynchronously', async () => {
    const upper = {
      response: {
        '~standard': {
          version: 1,
          vendor: 'test',
          validate: async (value: unknown) =>
            typeof value === 'string'
              ? { value: value.toUpperCase() }
              : { issues: [{ message: 'not text' }] },
        },
      } satisfies StandardSchemaV1<unknown, string>,
    }
    @Controller()
    class ShoutController {
      @Sse()
      @Get('shout', upper)
      async *shout() {
        yield 'one'
        yield 'two'
        yield 3 as never
      }
    }
    const app = await createApp({ controllers: [ShoutController], logger: false })
    expect(await (await app.request('/shout')).text()).toBe(
      'data: "ONE"\n\ndata: "TWO"\n\nevent: error\ndata: {"type":"about:blank","title":"Internal Server Error","status":500}\n\n',
    )

    // `validateResponses: false` sends what the handler yields.
    const unchecked = await createApp({
      controllers: [ShoutController],
      logger: false,
      validateResponses: false,
    })
    expect(await (await unchecked.request('/shout')).text()).toBe('data: "one"\n\ndata: "two"\n\ndata: 3\n\n')
  })

  test('an error that mapError answers with a response of its own is a plain 500 inside a stream', async () => {
    class Teapot extends Error {}
    @Controller()
    class TeaController {
      @Sse()
      @Get('tea')
      async *tea() {
        yield 'pouring'
        throw new Teapot('short and stout')
      }

      @Get('cup')
      cup() {
        throw new Teapot('short and stout')
      }
    }
    const app = await createApp({
      controllers: [TeaController],
      logger: false,
      mapError: (error) => (error instanceof Teapot ? new Response('a teapot', { status: 418 }) : undefined),
    })
    // Outside a stream the response is sent as it is.
    expect((await app.request('/cup')).status).toBe(418)
    // Inside one the status is sent already, and an event carries a problem document.
    expect(await (await app.request('/tea')).text()).toBe(
      'data: "pouring"\n\nevent: error\ndata: {"type":"about:blank","title":"Internal Server Error","status":500}\n\n',
    )
  })

  test('a generator that yields nothing is an empty stream', async () => {
    const app = await build()
    const response = await app.request('/posts/empty')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })

  test('a generator that throws without yielding is a 500', async () => {
    const app = await build()
    const response = await app.request('/posts/bad-first')
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
  })

  test('a handler may still return a Response', async () => {
    const app = await build()
    const response = await app.request('/posts/passthrough')
    expect(response.status).toBe(202)
    expect(await response.text()).toBe('not a stream')
  })

  test('a handler that returns something else is a 500 whose log says what to return', async () => {
    const { logger, errors } = recordingLogger()
    const app = await build({ logger })
    expect((await app.request('/posts/wrong')).status).toBe(500)
    expect(errors).toEqual(['Unhandled error'])
  })

  test('the request ends when the stream does, not when the response is returned', async () => {
    const app = await build()
    const response = await app.request('/posts/1/summary', { method: 'POST' })
    expect(log).toEqual([])
    await response.text()
    await tick()
    expect(log).toEqual(['handler finished, session is Session', 'session ended'])
  })

  test('the route table says that the route streams', async () => {
    const app = await build()
    const route = app.routes().find((entry) => entry.path === '/posts/:id/summary')
    expect(route).toMatchObject({ kind: 'sse', status: 200, method: 'POST' })
    expect(app.routes().every((entry) => entry.kind === 'sse')).toBe(true)
  })
})

describe('a stream that is cut short', () => {
  function tickerApp(streamGrace?: number) {
    const state = { finallyRan: false, aborted: false, sent: 0, reason: '' }
    const hold = gate()

    @Controller()
    class TickerController {
      @Sse()
      @Get('ticks')
      async *ticks({ signal }: Input) {
        signal.addEventListener('abort', () => {
          state.aborted = true
        })
        try {
          while (true) {
            yield { tick: state.sent++ }
            await tick(5)
          }
        } finally {
          state.finallyRan = true
        }
      }

      @Sse()
      @Get('polite')
      async *polite({ signal }: Input) {
        yield 'started'
        // The signal may already be aborted when the handler gets here: an event that has fired
        // does not fire again for a late listener.
        if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve))
        yield 'last words'
        state.reason = 'finished by itself'
      }

      @Sse()
      @Get('stuck')
      async *stuck() {
        try {
          yield 'started'
          await hold.opened
        } finally {
          state.finallyRan = true
        }
      }

      @Sse()
      @Get('flood')
      async *flood() {
        const line = 'x'.repeat(64 * 1024)
        while (true) {
          yield line
          state.sent++
        }
      }

      @Sse()
      @Get('flood-fails')
      async *floodFails() {
        // The first event fills the stream of a client that does not read, so the error event
        // that follows has nowhere to go.
        yield 'x'.repeat(64 * 1024)
        throw new Error('after the client stopped reading')
      }

      @Get('plain')
      plain({ signal }: Input, c: Context) {
        return { same: signal === c.req.raw.signal }
      }
    }
    return { state, hold, app: createApp({ controllers: [TickerController], logger: false, streamGrace }) }
  }

  async function readOne(response: Response) {
    const reader = response.body!.getReader()
    const { value } = await reader.read()
    return { reader, text: new TextDecoder().decode(value) }
  }

  test('a client that stops reading ends the generator, whose finally runs', async () => {
    const { state, app } = tickerApp()
    const response = await (await app).request('/ticks')
    const { reader, text } = await readOne(response)
    expect(text).toBe('data: {"tick":0}\n\n')
    await reader.cancel()
    await tick(30)
    expect(state.aborted).toBe(true)
    expect(state.finallyRan).toBe(true)
    const sent = state.sent
    await tick(30)
    expect(state.sent).toBe(sent)
  })

  test('aborting the request ends the generator too', async () => {
    const { state, app } = tickerApp()
    const controller = new AbortController()
    const response = await (await app).request('/ticks', { signal: controller.signal })
    await readOne(response)
    controller.abort()
    await tick(30)
    expect(state.aborted).toBe(true)
    expect(state.finallyRan).toBe(true)
  })

  test('close() aborts the signal, and a handler that finishes by itself is not cut', async () => {
    const { state, app: building } = tickerApp(5_000)
    const app = await building
    const response = await app.request('/polite')
    const started = Date.now()
    const [text] = await Promise.all([response.text(), app.close()])
    expect(text).toBe('data: "started"\n\ndata: "last words"\n\n')
    expect(state.reason).toBe('finished by itself')
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  test('close() ends a stream that is still open after the grace period', async () => {
    const { state, hold, app: building } = tickerApp(50)
    const app = await building
    const response = await app.request('/stuck')
    const started = Date.now()
    const [text] = await Promise.all([response.text(), app.close()])
    const took = Date.now() - started
    expect(text).toBe('data: "started"\n\n')
    expect(took).toBeGreaterThanOrEqual(40)
    expect(took).toBeLessThan(1_000)
    // The generator is still waiting; its finally runs as soon as what it waits for settles.
    expect(state.finallyRan).toBe(false)
    hold.open()
    await tick()
    expect(state.finallyRan).toBe(true)
  })

  test('close() ends a stream whose client has stopped reading', async () => {
    const { state, app: building } = tickerApp(50)
    const app = await building
    // The response is never read, so the stream fills up and the handler waits to write.
    const response = await app.request('/flood')
    await tick(20)
    const sent = state.sent
    await tick(20)
    expect(state.sent).toBe(sent)
    const started = Date.now()
    await app.close()
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(response.status).toBe(200)
  })

  test('close() is not held by a stream that failed while its client was not reading', async () => {
    const { app: building } = tickerApp(50)
    const app = await building
    await app.request('/flood-fails')
    await tick(20)
    const started = Date.now()
    await app.close()
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  test('a stream asked for while the app closes is refused with a 503', async () => {
    const { app: building } = tickerApp(50)
    const app = await building
    await app.close()
    const response = await app.request('/ticks')
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
  })

  test('a request that was aborted before the handler ran gets a signal that says so', async () => {
    const { state, app } = tickerApp()
    let seen: boolean | undefined
    @Controller()
    class LateController {
      @Sse()
      @Get('late')
      async *late({ signal }: Input) {
        seen = signal.aborted
        yield 'first'
        // A handler that does not look at the signal: the stream ends without it.
        await tick(5)
        yield 'never sent'
      }
    }
    const late = await createApp({ controllers: [LateController], logger: false })
    const response = await late.request('/late', { signal: AbortSignal.abort() })
    expect(seen).toBe(true)
    expect(await response.text()).not.toContain('never sent')

    // The listener of an event that has fired is not called, so the handler reads the flag.
    await (await app).request('/ticks', { signal: AbortSignal.abort() })
    await tick(30)
    expect(state.finallyRan).toBe(true)
    expect(state.sent).toBeLessThan(3)
  })

  test('on a route that does not stream, input.signal is the signal of the request', async () => {
    const { app } = tickerApp()
    expect(await (await (await app).request('/plain')).json()).toEqual({ same: true })
  })
})

describe('the request ends after the handler', () => {
  @Controller({ path: 'slow', scope: Scope.REQUEST })
  class SlowController {
    readonly session = inject(Session)

    @Sse()
    @Get('waits')
    async *waits({ signal }: Input) {
      try {
        yield 'first'
        if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve))
      } finally {
        await tick(20)
        log.push('finally')
      }
    }

    @Sse()
    @Get('fails')
    async *fails() {
      try {
        yield 'first'
        throw new Error('broken')
      } finally {
        await tick(20)
        log.push('finally')
      }
    }

    @Sse()
    @Get('flood')
    async *flood() {
      try {
        while (true) yield 'x'.repeat(64 * 1024)
      } finally {
        await tick(20)
        log.push('finally')
      }
    }

    @Sse()
    @Get('bad-first', { response: z.number() })
    async *badFirst() {
      try {
        yield 'no number' as never
      } finally {
        await tick(20)
        log.push('finally')
      }
    }

    @Sse()
    @Get('deaf')
    async *deaf() {
      yield 'first'
      await new Promise(() => {})
    }
  }
  const slow = (streamGrace?: number) => {
    log = []
    return createApp({ controllers: [SlowController], logger: false, streamGrace })
  }
  /** Waits for the end of the request, and looks at what came before it. */
  async function expectOrder(error = '') {
    for (let i = 0; i < 200 && !log.some((line) => line.startsWith('session')); i++) await tick(5)
    expect(log).toEqual(['finally', `session ended${error}`])
  }

  test('the client leaves, by its signal or by closing the body', async () => {
    const controller = new AbortController()
    await (await slow()).request('/slow/waits', { signal: controller.signal })
    await tick(5)
    controller.abort()
    await expectOrder()
    const response = await (await slow()).request('/slow/waits')
    await response.body!.cancel()
    await expectOrder()
  })

  test('the app closes', async () => {
    const app = await slow(100)
    await app.request('/slow/waits')
    await tick(5)
    await app.close()
    await expectOrder()
  })

  test('the app closes while the client does not read: the grace is over, and nothing more is waited', async () => {
    const app = await slow(100)
    await app.request('/slow/flood')
    await tick(5)
    await app.close()
    for (let i = 0; i < 200 && log.length < 2; i++) await tick(5)
    expect(log).toEqual(['session ended', 'finally'])
  })

  test('the handler throws, its first event is refused, or the request is a HEAD', async () => {
    await (await (await slow()).request('/slow/fails')).text()
    await expectOrder(' with broken')
    expect((await (await slow()).request('/slow/bad-first')).status).toBe(500)
    await expectOrder(' with Internal Server Error')
    expect((await (await slow()).request('/slow/waits', { method: 'HEAD' })).status).toBe(200)
    await expectOrder()
  })

  test('a handler that never ends keeps the request for `streamGrace`', async () => {
    const response = await (await slow(150)).request('/slow/deaf')
    // One that is still at its `yield` would just end.
    await tick(5)
    const before = performance.now()
    await response.body!.cancel()
    await tick(50)
    expect(log).toEqual([])
    while (log.length === 0 && performance.now() - before < 2_000) await tick(5)
    expect(log).toEqual(['session ended'])
    expect(performance.now() - before).toBeGreaterThan(130)
  })
})

describe('streams in the client and in OpenAPI', () => {
  async function clientFor() {
    const app = await build()
    const manifest = createClientManifest(app, { posts: PostController })
    const client = createClient<{ posts: typeof PostController }>(manifest, {
      fetch: (url, init) => app.request(url, init),
    })
    return { app, client }
  }

  test('the client iterates the data of each event', async () => {
    const { client } = await clientFor()
    const seen: unknown[] = []
    for await (const value of await client.posts.count()) seen.push(value)
    expect(seen).toEqual([1, 'two', { three: 3 }, { total: 3 }])

    const texts: string[] = []
    for await (const event of await client.posts.summary({ params: { id: 1 } })) texts.push(event.text)
    expect(texts).toEqual(['first', 'second'])
  })

  test('the client throws a ClientError for an error before or inside the stream', async () => {
    const { client } = await clientFor()
    await expect(client.posts.summary({ params: { id: 404 } })).rejects.toMatchObject({ status: 404 })

    const texts: string[] = []
    const reading = (async () => {
      for await (const event of await client.posts.summary({ params: { id: 409 } })) texts.push(event.text)
    })()
    await expect(reading).rejects.toBeInstanceOf(ClientError)
    await expect(reading).rejects.toMatchObject({ status: 404, problem: { detail: 'gone meanwhile' } })
    expect(texts).toEqual(['first'])
  })

  test('the OpenAPI document describes a stream as text/event-stream', async () => {
    const { app } = await clientFor()
    const document = createOpenApiDocument(app, { info: { title: 'Posts', version: '1' } }) as any
    const operation = document.paths['/posts/{id}/summary'].post
    expect(Object.keys(operation.responses)).toContain('200')
    expect(Object.keys(operation.responses)).not.toContain('201')
    const media = operation.responses['200'].content['text/event-stream']
    expect(media.schema).toEqual({ type: 'string' })
    expect(media['x-event-schema']).toBeDefined()
    expect((await new Validator().validate(structuredClone(document))).valid).toBe(true)
  })
})

describe('a stream whose handler is async', () => {
  @Injectable()
  class Pool {
    onApplicationShutdown() {
      log.push('pool closed')
    }
  }

  let hold = gate()

  @Controller('async')
  class AsyncController {
    readonly pool = inject(Pool)

    async *rows() {
      try {
        yield 'first'
      } finally {
        await tick(20)
        log.push('rows done')
      }
    }

    @Sse()
    @Get('rows')
    async read() {
      log.push('asked')
      await hold.opened
      return this.rows()
    }

    @Sse()
    @Get('fails')
    async fails(): Promise<AsyncIterable<unknown>> {
      log.push('asked')
      await hold.opened
      throw new NotFoundException()
    }

    // Boots, and is refused by the runtime when it is set.
    @Sse()
    @Header('x-bad', 'a\nb')
    @Get('header')
    async header() {
      return this.rows()
    }
  }

  const start = (streamGrace?: number) => {
    log = []
    hold = gate()
    return createApp({ controllers: [AsyncController], logger: false, streamGrace })
  }

  test('close() waits for the stream that the handler still prepares', async () => {
    const app = await start()
    const answer = Promise.resolve(app.request('/async/rows')).then((response) => response.text())
    await vi.waitFor(() => expect(log).toEqual(['asked']))
    const closing = app.close()
    await tick(20)
    expect(log).toEqual(['asked'])
    hold.open()
    await Promise.all([answer, closing])
    expect(log).toEqual(['asked', 'rows done', 'pool closed'])
  })

  test('close() does not wait longer than for a handler that fails, nor than `streamGrace`', async () => {
    const app = await start(5000)
    const answer = Promise.resolve(app.request('/async/fails'))
    await vi.waitFor(() => expect(log).toEqual(['asked']))
    const before = performance.now()
    const closing = app.close()
    hold.open()
    expect((await answer).status).toBe(404)
    await closing
    expect(performance.now() - before).toBeLessThan(2500)

    const stuck = await start(50)
    const late = Promise.resolve(stuck.request('/async/rows'))
    await vi.waitFor(() => expect(log).toEqual(['asked']))
    await stuck.close()
    expect(log).toEqual(['asked', 'pool closed'])
    hold.open()
    await (await late).text()
    await vi.waitFor(() => expect(log).toEqual(['asked', 'pool closed', 'rows done']))
  })

  test('a header that cannot be set is a 500, and the generator is released', async () => {
    const app = await start()
    expect((await app.request('/async/header')).status).toBe(500)
    expect(log).toEqual(['rows done'])
  })
})

describe('a `finally` that never settles, or fails', () => {
  const never = () => new Promise<never>(() => {})

  @Controller('stuck')
  class StuckController {
    @Sse()
    @Get('waits')
    async *waits({ signal }: Input) {
      try {
        yield 'first'
        if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve))
      } finally {
        await never()
      }
    }

    @Sse()
    @Get('flood')
    async *flood() {
      try {
        while (true) yield 'x'.repeat(64 * 1024)
      } finally {
        await never()
      }
    }

    @Sse()
    @Get('goes-on')
    async *goesOn() {
      try {
        while (true) {
          yield 'more'
          await tick(5)
        }
      } finally {
        await never()
      }
    }

    @Sse()
    @Get('late')
    async *late({ signal }: Input) {
      try {
        yield 'first'
        if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve))
        await tick(300)
        yield 'late'
      } finally {
        await never()
      }
    }
  }

  test.each(['waits', 'flood', 'goes-on', 'late'])(
    'close() takes `streamGrace` once, not twice: %s',
    async (path) => {
      const app = await createApp({ controllers: [StuckController], logger: false, streamGrace: 400 })
      const response = await app.request(`/stuck/${path}`)
      // A client that reads, but for the one that does not.
      if (path !== 'flood') void response.text()
      await tick(20)
      const before = performance.now()
      await app.close()
      const took = performance.now() - before
      expect(took).toBeGreaterThan(380)
      expect(took).toBeLessThan(700)
    },
  )

  test('with `streamGrace: 0`, a HEAD does not wait', async () => {
    const app = await createApp({ controllers: [StuckController], logger: false, streamGrace: 0 })
    expect((await app.request('/stuck/waits', { method: 'HEAD' })).status).toBe(200)
  })

  const fails = () => {
    throw new Error('cannot give back')
  }

  @Controller('broken')
  class BrokenController {
    @Sse()
    @Get('later', { response: z.number() })
    async *later() {
      try {
        yield 1
        yield 'no number' as never
      } finally {
        fails()
      }
    }

    @Sse()
    @Get('first', { response: z.number() })
    async *first() {
      try {
        yield 'no number' as never
      } finally {
        fails()
      }
    }

    @Sse()
    @Get('flood')
    async *flood() {
      try {
        while (true) yield 'x'.repeat(64 * 1024)
      } finally {
        fails()
      }
    }
  }

  const ways: Array<[string, (app: App) => Promise<unknown>]> = [
    ['a later event is refused', async (app) => (await app.request('/broken/later')).text()],
    ['the first event is refused', async (app) => app.request('/broken/first')],
    ['the request is a HEAD', async (app) => app.request('/broken/later', { method: 'HEAD' })],
    [
      'the client leaves',
      async (app) => {
        const response = await app.request('/broken/flood')
        await tick(20)
        await response.body!.cancel()
      },
    ],
    [
      'the app closes',
      async (app) => {
        await app.request('/broken/flood')
        await tick(20)
        await app.close()
      },
    ],
  ]

  test.each(ways)(
    'what `finally` throws is logged with the logger of the request: %s',
    async (_name, end) => {
      const errors: Array<{ message: string; fields: unknown }> = []
      const logger: LoggerLike = {
        debug() {},
        info() {},
        warn() {},
        error: (message, fields) => void errors.push({ message, fields }),
      }
      const app = await createApp({
        controllers: [BrokenController],
        middleware: [requestId()],
        logger,
        streamGrace: 50,
      })
      await end(app)
      await vi.waitFor(() =>
        expect(errors).toContainEqual({
          message: 'A stream failed while it was ended',
          fields: expect.objectContaining({
            requestId: expect.any(String),
            error: expect.objectContaining({ message: 'cannot give back' }),
          }),
        }),
      )
    },
  )

  test('a later event that is refused closes the stream before the `finally` has finished', async () => {
    const hold = gate()
    let finished = false
    @Controller()
    class SlowEndController {
      @Sse()
      @Get('slow-end', { response: z.number() })
      async *slowEnd() {
        try {
          yield 1
          yield 'no number' as never
        } finally {
          await hold.opened
          finished = true
        }
      }
    }
    // Longer than the test may take: a stream that waits for the `finally` fails it.
    const app = await createApp({ controllers: [SlowEndController], logger: false, streamGrace: 60_000 })
    expect(await (await app.request('/slow-end')).text()).toContain('event: error')
    expect(finished).toBe(false)
    hold.open()
    await vi.waitFor(() => expect(finished).toBe(true))
  })
})
