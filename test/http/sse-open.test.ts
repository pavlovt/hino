// How a stream begins, over real HTTP: what a HEAD gets, and a stream with nothing to say yet.
import { request } from 'node:http'
import { afterEach, describe, expect, expectTypeOf, test, vi } from 'vitest'
import { z } from 'zod'
import { createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import * as hino from '../../src/index.js'
import {
  Controller,
  createApp,
  EventLog,
  Get,
  Header,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  type OnRequestEnd,
  Scope,
  Sse,
  ssePing,
} from '../../src/index.js'
import { type Listening, listen } from '../../src/node/index.js'

let events: string[] = []
let go: () => void = () => {}
const log = new EventLog<number>()
const byId = { params: z.object({ id: z.coerce.number() }) }
const text = { response: z.object({ text: z.string() }) }

@Injectable({ scope: Scope.REQUEST })
class Unit implements OnRequestEnd {
  onRequestEnd() {
    events.push('request over')
  }
}

@Controller({ path: 'streams', scope: Scope.REQUEST })
class Streams {
  readonly unit = inject(Unit)

  @Get(':id', byId)
  @Header('x-route', 'yes')
  @Sse()
  async *one({ params, signal }: Input<typeof byId>) {
    if (params.id === 404) throw new NotFoundException()
    signal.addEventListener('abort', () => events.push('aborted'))
    try {
      events.push('first')
      yield 1
      events.push('second')
      yield 2
      await new Promise(() => {})
    } finally {
      events.push('released')
    }
  }

  @Get('log/all')
  @Sse()
  async *all({ signal }: Input) {
    yield* log.read(undefined, signal)
  }

  @Get('quiet/:id', { ...byId, ...text })
  @Sse()
  async *quiet({ params }: Input<typeof byId>) {
    if (params.id === 404) throw new NotFoundException()
    yield ssePing
    await new Promise<void>((resolve) => {
      go = resolve
    })
    if (params.id === 500) throw new NotFoundException('Gone meanwhile')
    yield { text: 'at last', secret: 1 }
    yield ssePing
  }
}

const servers: Listening[] = []
afterEach(async () => {
  go()
  await Promise.all(servers.splice(0).map((server) => server.close()))
  vi.restoreAllMocks()
})

async function serve() {
  events = []
  const app = await createApp({ controllers: [Streams], logger: false, streamGrace: 100 })
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  servers.push(server)
  return { app, server, url: `http://127.0.0.1:${server.port}` }
}

/** The answer's head; the connection is kept, as that of a client that does not leave. */
const ask = (url: string, method: string) =>
  new Promise<{ status: number; headers: Record<string, unknown> }>((resolve, reject) => {
    const asked = request(url, { method }, (answer) => {
      resolve({ status: answer.statusCode!, headers: answer.headers })
      answer.resume()
    })
    asked.on('error', reject)
    asked.end()
  })

describe('HEAD on an @Sse() route', () => {
  test('has the status and the headers of the GET, and leaves nothing running', async () => {
    const { url } = await serve()
    const answer = await ask(`${url}/streams/1`, 'HEAD')
    expect(answer).toMatchObject({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-route': 'yes' },
    })
    await vi.waitFor(() => expect(events).toContain('request over'))
    // Up to the first event, as the answer needs it, and no further.
    expect(events).toEqual(['first', 'aborted', 'released', 'request over'])
  })

  test('is refused as the GET is', async () => {
    const { url } = await serve()
    expect((await ask(`${url}/streams/404`, 'HEAD')).status).toBe(404)
    expect((await ask(`${url}/streams/x`, 'HEAD')).status).toBe(400)
  })

  test('leaves no heartbeat of an EventLog', async () => {
    const { url } = await serve()
    const started = vi.spyOn(globalThis, 'setInterval')
    const cleared = vi.spyOn(globalThis, 'clearInterval')
    for (let i = 0; i < 3; i++) expect((await ask(`${url}/streams/log/all`, 'HEAD')).status).toBe(200)
    const timers = started.mock.calls.flatMap(([, ms], i) =>
      ms === 15_000 ? [started.mock.results[i]!.value] : [],
    )
    expect(timers).toHaveLength(3)
    await vi.waitFor(() => {
      const gone = cleared.mock.calls.map(([timer]) => timer)
      for (const timer of timers) expect(gone).toContain(timer)
    })
  })
})

describe('ssePing', () => {
  test('sends the status before there is an event, and a client gets no event for it', async () => {
    const { url } = await serve()
    // Without the ping this `fetch` would wait for the event, which comes only after it.
    const answer = await fetch(`${url}/streams/quiet/1`)
    expect(answer.status).toBe(200)
    go()
    expect(await answer.text()).toBe(':\n\ndata: {"text":"at last"}\n\n:\n\n')
  })

  test('keeps the rule: an error before it is a status, and one after it an event', async () => {
    const { url } = await serve()
    expect((await fetch(`${url}/streams/quiet/404`)).status).toBe(404)
    const answer = await fetch(`${url}/streams/quiet/500`)
    expect(answer.status).toBe(200)
    go()
    expect(await answer.text()).toMatch(/^:\n\nevent: error\ndata: .*"status":404/)
  })

  test('is no event for the typed client, nor in its types', async () => {
    const { app, url } = await serve()
    const client = createClient<{ streams: typeof Streams }>(
      createClientManifest(app, { streams: Streams }),
      {
        baseUrl: url,
      },
    )
    const stream = await client.streams.quiet({ params: { id: 1 } })
    expectTypeOf(stream).toEqualTypeOf<AsyncIterable<{ text: string; secret: number }>>()
    go()
    const seen: unknown[] = []
    for await (const event of stream) seen.push(event)
    expect(seen).toEqual([{ text: 'at last' }])
  })
})

test('a schema that never answers does not keep the app from closing', async () => {
  const { server, url } = await (async () => {
    let checks = 0
    const response = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (value: unknown) => (++checks === 1 ? { value } : new Promise<never>(() => {})),
      },
    }
    @Controller('stuck')
    class Stuck {
      @Get('', { response })
      @Sse()
      async *open() {
        yield 1
        yield 2
      }
    }
    const app = await createApp({ controllers: [Stuck], logger: false, streamGrace: 50 })
    const server = await listen(app, {
      port: 0,
      hostname: '127.0.0.1',
      signals: false,
      shutdownTimeout: 1_500,
    })
    return { server, url: `http://127.0.0.1:${server.port}` }
  })()
  const answer = await fetch(`${url}/stuck`)
  const start = performance.now()
  await server.close()
  expect(performance.now() - start).toBeLessThan(1_000)
  await answer.text().catch(() => {})
})

test('a line break in an id is refused, for each way to make one', async () => {
  // Not exported as a value, but its class can be had from what an EventLog yields.
  const { value } = await new EventLog().read(undefined, new AbortController().signal).next()
  const SseId = (value as object).constructor as new (id: string) => unknown
  for (const id of ['a\nb', 'a\rb', 'a\r\ndata: forged']) {
    expect(() => new SseId(id)).toThrow('line break')
  }
  expect('SseId' in hino).toBe(false)

  @Controller('forged')
  class Forged {
    @Get()
    @Sse()
    async *open() {
      yield 1
      yield hino.sse({ id: '1\ndata: forged', data: 2 })
    }
  }
  const app = await createApp({ controllers: [Forged], logger: false })
  expect(await (await app.request('/forged')).text()).not.toContain('forged')
})

test('a client that is gone gets no replay: the log is not read for it', async () => {
  const feed = new EventLog<number>()
  const start = feed.lastId
  for (let i = 0; i < 50; i++) feed.add(i)
  const filter = vi.fn(() => true)
  @Controller('gone')
  class Gone {
    @Get()
    @Sse()
    async *open({ signal }: Input) {
      yield* feed.read(start, signal, { filter })
    }
  }
  const app = await createApp({ controllers: [Gone], logger: false })
  await (await app.request('/gone', { signal: AbortSignal.abort() })).text()
  expect(filter.mock.calls.length).toBeLessThanOrEqual(1)
})
