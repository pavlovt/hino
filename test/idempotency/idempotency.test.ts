import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { type IncomingHttpHeaders, request } from 'node:http'
import { gzipSync } from 'node:zlib'
import type { Context, MiddlewareHandler } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { requestId } from 'hono/request-id'
import { timeout } from 'hono/timeout'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import {
  type IdempotencyOptions,
  type IdempotencyStore,
  Idempotent,
  idempotency,
  memoryStore,
  redisStore,
  releaseIdempotencyKey,
} from '../../src/idempotency/index.js'
import {
  All,
  type App,
  type AppOptions,
  BodyLimit,
  Controller,
  clientAddress,
  createApp,
  createContextKey,
  Delete,
  type ExecutionContext,
  Get,
  Header,
  HttpException,
  Injectable,
  type Input,
  inject,
  type LogFields,
  type OnApplicationShutdown,
  type Plugin,
  Post,
  Put,
  Sse,
  UnauthorizedException,
  Use,
  Version,
} from '../../src/index.js'
import { LockHeldError, Locks, memoryStore as lockStore, locks } from '../../src/lock/index.js'
import { mcp, Tool, tools } from '../../src/mcp/index.js'
import { listen } from '../../src/node/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import { Consume, createQueue, Queues, queues } from '../../src/queue/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'

afterEach(() => {
  vi.useRealTimers()
})

const User = createContextKey<string>('user')
const guard = ({ c }: ExecutionContext) => {
  const user = c.req.header('authorization')
  if (!user) throw new UnauthorizedException()
  User.set(c, user)
  return true
}

/** What handlers did, and what holds them. */
let runs: string[] = []
let gate: Promise<void> | undefined
afterEach(() => {
  runs = []
  gate = undefined
})
function closeGate(): () => void {
  let open!: () => void
  gate = new Promise((resolve) => (open = resolve))
  return open
}
const until = async (condition: () => boolean) => {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 1))
}

/**
 * A timeout that the first request with a key runs into. Its repeats have time: on a slow machine
 * they would else have a `504` of their own.
 */
function hurry(): MiddlewareHandler {
  const seen = new Set<string | undefined>()
  return (c, next) => {
    const key = c.req.header('idempotency-key')
    const first = !seen.has(key)
    seen.add(key)
    return timeout(first ? 50 : 10_000)(c, next)
  }
}

const pay = { body: z.object({ amount: z.number() }) }

@Controller('payments')
class PaymentController {
  @Post('', pay)
  @Idempotent()
  async pay({ body }: Input<typeof pay>) {
    runs.push(`pay ${body.amount}`)
    const run = runs.length
    await gate
    return { run, amount: body.amount }
  }
  @Post('optional', pay)
  @Idempotent({ required: false })
  optional({ body }: Input<typeof pay>) {
    runs.push(`optional ${body.amount}`)
    return { run: runs.length }
  }
  @Post(':id/capture')
  @Idempotent()
  capture({ params }: Input) {
    runs.push(`capture ${params.id}`)
    return { run: runs.length }
  }
  @Put(':id/capture')
  @Idempotent()
  recapture({ params }: Input) {
    runs.push(`recapture ${params.id}`)
    return { run: runs.length }
  }
  @Delete(':id')
  @Idempotent()
  cancel() {
    runs.push('cancel')
  }
}

function recorder() {
  const lines: Array<{ level: string; message: string; fields: LogFields | undefined }> = []
  const at = (level: string) => (message: string, fields?: LogFields) =>
    void lines.push({ level, message, fields })
  return { lines, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } }
}

const make = (options: Partial<AppOptions> = {}, own: Partial<IdempotencyOptions> = {}) =>
  createApp({
    controllers: [PaymentController],
    guards: [guard],
    logger: false,
    ...options,
    plugins: [idempotency({ caller: (c) => User.find(c), ...own }), ...(options.plugins ?? [])],
  })

const send = (key: string | undefined, body: unknown = { amount: 5 }, extra: RequestInit = {}) => ({
  method: 'POST',
  ...extra,
  headers: {
    authorization: 'ada',
    'content-type': 'application/json',
    ...(key === undefined ? {} : { 'idempotency-key': key }),
    ...(extra.headers as Record<string, string>),
  },
  body: JSON.stringify(body),
})
const detail = async (response: Response) => ((await response.json()) as { detail?: string }).detail

/** The name of a caller's key in the store. */
const keyOf = (caller: string, key: string) => `${createHash('sha256').update(caller).digest('hex')}:${key}`

/** One route, with a handler of the test's own. */
function single(handler: (input: Input, c: Context) => unknown, options: Partial<AppOptions> = {}) {
  @Controller('one')
  class One {
    @Post()
    @Idempotent()
    run(input: Input, c: Context) {
      runs.push('one')
      return handler(input, c)
    }
  }
  return make({ controllers: [One], ...options })
}

describe('a repeat', () => {
  test('is given the first response, and the handler runs once', async () => {
    const app = await make()
    const first = await app.request('/payments', send('k1'))
    const again = await app.request('/payments', send('k1'))
    expect(first.status).toBe(201)
    expect(again.status).toBe(201)
    expect(await first.json()).toEqual({ run: 1, amount: 5 })
    expect(await again.json()).toEqual({ run: 1, amount: 5 })
    expect(again.headers.get('content-type')).toBe('application/json')
    expect(runs).toEqual(['pay 5'])
    expect(await (await app.request('/payments', send('k2'))).json()).toEqual({ run: 2, amount: 5 })
  })

  test('without a body has none, and keeps its status', async () => {
    const app = await make()
    for (let i = 0; i < 2; i++) {
      const response = await app.request('/payments/1', {
        method: 'DELETE',
        headers: { authorization: 'ada', 'idempotency-key': 'k' },
      })
      expect([response.status, await response.text()]).toEqual([204, ''])
    }
    expect(runs).toEqual(['cancel'])
  })

  test('has the same bytes, also of a body that is not text', async () => {
    const bytes = new Uint8Array([0, 255, 128, 10, 13, 0])
    const app = await single(() => new Response(bytes, { headers: { 'content-type': 'image/png' } }))
    for (let i = 0; i < 2; i++) {
      const response = await app.request('/one', send('k'))
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
      expect(response.headers.get('content-type')).toBe('image/png')
    }
    expect(runs).toHaveLength(1)
  })

  test('while the first runs is a 409, however many there are', async () => {
    const app = await make()
    const open = closeGate()
    const all = Array.from({ length: 30 }, () => app.request('/payments', send('k')))
    const refused: Response[] = []
    for (const response of all) void Promise.resolve(response).then((r) => refused.push(r))
    await until(() => refused.length === 29)
    expect(refused.every((response) => response.status === 409)).toBe(true)
    expect(refused[0]!.headers.get('content-type')).toBe('application/problem+json')
    expect(await detail(refused[0]!)).toBe('The first request with this Idempotency-Key has not finished')
    open()
    const answers = await Promise.all(all)
    expect(answers.filter((response) => response.status === 201)).toHaveLength(1)
    expect(runs).toEqual(['pay 5'])
  })

  test('passes the guards again before it is given the response', async () => {
    let banned = false
    const app = await make({ guards: [guard, () => !banned] })
    expect((await app.request('/payments', send('k'))).status).toBe(201)
    banned = true
    expect((await app.request('/payments', send('k'))).status).toBe(403)
  })

  test('counts for a rate limit, and a 429 is not kept', async () => {
    const app = await make({
      plugins: [rateLimit({ limit: 1, window: 60_000, key: (c) => c.req.header('x-count') })],
    })
    const as = (count: string) => send('k', undefined, { headers: { 'x-count': count } })
    expect((await app.request('/payments', as('a'))).status).toBe(201)
    expect((await app.request('/payments', as('a'))).status).toBe(429)
    expect((await app.request('/payments', as('b'))).status).toBe(201)
    expect(runs).toHaveLength(1)
  })
})

describe('over HTTP', () => {
  test('many equal requests at one moment to two instances run the handler once', async () => {
    const store = memoryStore()
    const servers = await Promise.all(
      [1, 2].map(async () => listen(await make({}, { store }), { port: 0, signals: false })),
    )
    try {
      const open = closeGate()
      let answered = 0
      const all = Array.from({ length: 60 }, async (_, i) => {
        const response = await fetch(`http://127.0.0.1:${servers[i % 2]!.port}/payments`, send('k'))
        answered++
        return { status: response.status, body: await response.json() }
      })
      await until(() => answered === 59)
      open()
      const answers = await Promise.all(all)
      expect(answers.filter(({ status }) => status === 201)).toHaveLength(1)
      expect(answers.filter(({ status }) => status === 409)).toHaveLength(59)
      const repeat = await fetch(`http://127.0.0.1:${servers[1]!.port}/payments`, send('k'))
      expect(await repeat.json()).toEqual({ run: 1, amount: 5 })
      expect(runs).toEqual(['pay 5'])
    } finally {
      await Promise.all(servers.map((server) => server.close()))
    }
  })

  test('the headers of the handler are kept, also when middleware has set one before it', async () => {
    const app = await single(
      (_input, c) => {
        c.header('location', '/one/1')
        return { id: 1 }
      },
      {
        middleware: [
          async (c, next) => {
            c.header('x-before', 'yes')
            await next()
          },
        ],
      },
    )
    const server = await listen(app, { port: 0, signals: false })
    try {
      for (let i = 0; i < 2; i++) {
        const { headers } = await fetch(`http://127.0.0.1:${server.port}/one`, send('k'))
        expect([headers.get('location'), headers.get('x-before'), headers.get('content-type')]).toEqual([
          '/one/1',
          'yes',
          'application/json',
        ])
      }
      expect(runs).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  test('a body too large to keep reaches the client whole', async () => {
    const large = 'x'.repeat(3 * 1024 * 1024)
    const inParts = () => {
      let left = 6
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (left-- > 0) controller.enqueue(new TextEncoder().encode('x'.repeat(512 * 1024)))
            else controller.close()
          },
        }),
      )
    }
    const server = await listen(await single(inParts), { port: 0, signals: false })
    try {
      const url = `http://127.0.0.1:${server.port}/one`
      expect((await (await fetch(url, send('k'))).text()).length).toBe(large.length)
      expect((await fetch(url, send('k'))).status).toBe(409)
    } finally {
      await server.close()
    }
  })

  test('a client that goes away gets the response when it asks again', async () => {
    const app = await listen(await make(), { port: 0, signals: false })
    const url = `http://127.0.0.1:${app.port}/payments`
    try {
      const open = closeGate()
      const abort = new AbortController()
      const gone = fetch(url, { ...send('k'), signal: abort.signal }).catch(() => 'gone')
      await until(() => runs.length === 1)
      abort.abort()
      expect(await gone).toBe('gone')
      expect((await fetch(url, send('k'))).status).toBe(409)
      open()
      await vi.waitFor(async () => {
        const again = await fetch(url, send('k'))
        expect(await again.json()).toEqual({ run: 1, amount: 5 })
      })
      expect(runs).toHaveLength(1)
    } finally {
      await app.close()
    }
  })

  test('a chunked body over the limit is a 413, and its key is still free', async () => {
    const app = await listen(await make({ bodyLimit: 50 }), { port: 0, signals: false })
    const url = `http://127.0.0.1:${app.port}/payments`
    try {
      const chunks = new ReadableStream({
        start(controller) {
          for (let i = 0; i < 10; i++) controller.enqueue(new TextEncoder().encode('0123456789'))
          controller.close()
        },
      })
      const large = await fetch(url, { ...send('k'), body: chunks, duplex: 'half' } as RequestInit)
      expect(large.status).toBe(413)
      expect((await fetch(url, send('k', { amount: 1, note: 'x'.repeat(60) }))).status).toBe(413)
      expect((await fetch(url, send('k'))).status).toBe(201)
    } finally {
      await app.close()
    }
  })
})

describe('the key', () => {
  test('is a quoted string, or bare: both are the same key', async () => {
    const app = await make()
    await app.request('/payments', send('"8e03978e-40d5"'))
    expect((await app.request('/payments', send('8e03978e-40d5'))).status).toBe(201)
    await app.request('/payments', send('"a \\"b\\""'))
    expect(runs).toHaveLength(2)
  })

  test('that is missing is a 400, unless the route makes it optional', async () => {
    const app = await make()
    const refused = await app.request('/payments', send(undefined))
    expect([refused.status, await detail(refused)]).toEqual([
      400,
      'This route needs an Idempotency-Key header',
    ])
    for (let i = 0; i < 2; i++) {
      expect((await app.request('/payments/optional', send(undefined))).status).toBe(201)
    }
    expect(runs).toHaveLength(2)
    await app.request('/payments/optional', send('k'))
    await app.request('/payments/optional', send('k'))
    expect(runs).toHaveLength(3)
  })

  test.each(['', 'a, b', '"a", "b"', '"a', 'a b', '""', '"a";b=1', 'é', 'k'.repeat(256)])(
    'that is malformed is a 400, also where it is optional: %j',
    async (key) => {
      const app = await make()
      for (const path of ['/payments', '/payments/optional']) {
        expect((await app.request(path, send(key))).status).toBe(400)
      }
      expect(runs).toEqual([])
    },
  )

  test('is free again when its response is no longer kept, and not before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const app = await make({}, { keep: 1000 })
    await app.request('/payments', send('k'))
    vi.advanceTimersByTime(999)
    await app.request('/payments', send('k'))
    expect(runs).toHaveLength(1)
    vi.advanceTimersByTime(1)
    await app.request('/payments', send('k'))
    expect(runs).toHaveLength(2)
  })

  test('stays taken while the first request runs, longer than a response is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const app = await make({}, { keep: 1000 })
    const open = closeGate()
    const first = app.request('/payments', send('k'))
    await until(() => runs.length === 1)
    vi.advanceTimersByTime(23 * 60 * 60 * 1000)
    expect((await app.request('/payments', send('k'))).status).toBe(409)
    open()
    expect((await first).status).toBe(201)
    expect((await app.request('/payments', send('k'))).status).toBe(201)
    expect(runs).toHaveLength(1)
  })
})

describe('whose key it is', () => {
  test('two callers with one key do not meet', async () => {
    const app = await make()
    const as = (user: string, amount: number) => send('k', { amount }, { headers: { authorization: user } })
    expect(await (await app.request('/payments', as('ada', 1))).json()).toEqual({ run: 1, amount: 1 })
    expect(await (await app.request('/payments', as('bob', 2))).json()).toEqual({ run: 2, amount: 2 })
    expect(await (await app.request('/payments', as('ada', 1))).json()).toEqual({ run: 1, amount: 1 })
  })

  test('no caller and key together make the name of another pair', async () => {
    const app = await make()
    const as = (user: string, key: string) => send(key, undefined, { headers: { authorization: user } })
    await app.request('/payments', as('a:b', 'c'))
    expect(await (await app.request('/payments', as('a', 'b:c'))).json()).toMatchObject({ run: 2 })
  })

  test.each([undefined, null, '', Number.NaN, { id: 1 }])(
    'without a caller the request is refused, and the log says why: %j',
    async (caller) => {
      const { lines, logger } = recorder()
      const app = await make({ logger }, { caller: () => caller as string, store: memoryStore() })
      const response = await app.request('/payments', send('k'))
      expect(response.status).toBe(500)
      expect(runs).toEqual([])
      expect(lines).toHaveLength(1)
      expect(lines[0]!.message).toContain('`caller` returned no id')
    },
  )

  test('a number is an id, and it may be asked for asynchronously', async () => {
    const app = await make({}, { caller: async () => 0 })
    await app.request('/payments', send('k'))
    await app.request('/payments', send('k'))
    expect(runs).toHaveLength(1)
  })
})

describe('the same key for another request', () => {
  test.each<[string, string, RequestInit]>([
    ['another body', '/payments/1/capture', send('k', { amount: 6 })],
    ['another path parameter', '/payments/2/capture', send('k')],
    ['another query', '/payments/1/capture?fast=1', send('k')],
    ['another route', '/payments', send('k')],
    ['another method', '/payments/1/capture', send('k', undefined, { method: 'PUT' })],
    [
      'another type of body',
      '/payments/1/capture',
      send('k', undefined, { headers: { 'content-type': 'text/plain' } }),
    ],
  ])('%s is a 422', async (_what, path, init) => {
    const app = await make()
    expect((await app.request('/payments/1/capture', send('k'))).status).toBe(201)
    const refused = await app.request(path, init)
    expect(refused.status).toBe(422)
    expect(await detail(refused)).toBe('This Idempotency-Key was used for another request')
    expect(runs).toEqual(['capture 1'])
    expect((await app.request('/payments/1/capture', send('k'))).status).toBe(201)
  })

  test('is a 422 while the first still runs, too', async () => {
    const app = await make()
    const open = closeGate()
    const first = app.request('/payments', send('k'))
    await until(() => runs.length === 1)
    expect((await app.request('/payments', send('k', { amount: 6 }))).status).toBe(422)
    open()
    await first
  })

  test('another version of the route in a header is a 422', async () => {
    @Controller('things')
    class Things {
      @Post()
      @Idempotent()
      @Version('1')
      one() {
        return 'one'
      }
      @Post()
      @Idempotent()
      @Version('2')
      two() {
        return 'two'
      }
    }
    const app = await make({ controllers: [Things], versioning: { type: 'header', header: 'x-version' } })
    const at = (version: string) => send('k', undefined, { headers: { 'x-version': version } })
    expect((await app.request('/things', at('1'))).status).toBe(201)
    expect((await app.request('/things', at('2'))).status).toBe(422)
    expect(await (await app.request('/things', at('1'))).text()).toBe('one')
  })
})

describe('the body', () => {
  test('is there for a handler that reads the raw request, and after a middleware that read it', async () => {
    const seen: string[] = []
    @Controller('raw')
    class Raw {
      @Post('stream')
      @Idempotent()
      async stream(_input: Input, c: Context) {
        seen.push(await new Response(c.req.raw.body).text())
      }
      @Post('middleware')
      @Use(async (c, next) => {
        await c.req.json()
        await next()
      })
      @Idempotent()
      async middleware(_input: Input, c: Context) {
        seen.push(await c.req.text())
      }
      @Post('gone')
      @Use(async (c, next) => {
        await c.req.raw.text()
        await next()
      })
      @Idempotent()
      gone() {
        seen.push('gone')
      }
    }
    const app = await make({ controllers: [Raw] })
    expect((await app.request('/raw/stream', send('a'))).status).toBe(204)
    expect((await app.request('/raw/middleware', send('b'))).status).toBe(204)
    expect((await app.request('/raw/middleware', send('b', { amount: 6 }))).status).toBe(422)
    // Nothing is left to compare, so the handler must not run.
    expect((await app.request('/raw/gone', send('c'))).status).toBe(500)
    expect(seen).toEqual(['{"amount":5}', '{"amount":5}'])
  })

  test('a form is another one when the same bytes are divided differently, or are a field and not a file', async () => {
    const app = await single(() => undefined)
    const form = (...parts: Array<string | File>) => {
      const body = new FormData()
      for (const part of parts) body.append('part', part)
      return { method: 'POST', body, headers: { authorization: 'ada', 'idempotency-key': 'k' } }
    }
    const file = (content: string, name = 'f', type = 'text/plain') => new File([content], name, { type })
    const ask = async (...parts: Array<string | File>) => (await app.request('/one', form(...parts))).status
    expect(await ask(file('ab'), file('c'))).toBe(204)
    expect(await ask(file('ab'), file('c'))).toBe(204)
    expect(await ask(file('a'), file('bc'))).toBe(422)
    expect(await ask(file('ab'), file('d'))).toBe(422)
    expect(await ask(file('ab'), file('c', 'other'))).toBe(422)
    expect(await ask(file('ab'), file('c', 'f', 'text/css'))).toBe(422)
    expect(await ask(file('ab'), 'c')).toBe(422)
    expect(runs).toHaveLength(1)
  })

  test('a form is compared by its fields and files, whatever its boundary', async () => {
    const upload = { body: z.object({ title: z.string(), file: z.file() }) }
    @Controller('files')
    class Files {
      @Post('', upload)
      @Idempotent()
      async save({ body }: Input<typeof upload>) {
        runs.push(await body.file.text())
        return { title: body.title, size: body.file.size }
      }
    }
    const app = await make({ controllers: [Files] })
    const form = (title: string, content: string, type = 'text/plain') => {
      const body = new FormData()
      body.set('title', title)
      body.set('file', new File([content], 'a.txt', { type }))
      return { method: 'POST', headers: { authorization: 'ada', 'idempotency-key': 'k' }, body }
    }
    expect(await (await app.request('/files', form('a', 'one'))).json()).toEqual({ title: 'a', size: 3 })
    expect(await (await app.request('/files', form('a', 'one'))).json()).toEqual({ title: 'a', size: 3 })
    expect((await app.request('/files', form('b', 'one'))).status).toBe(422)
    expect((await app.request('/files', form('a', 'two'))).status).toBe(422)
    expect((await app.request('/files', form('a', 'one', 'text/html'))).status).toBe(422)
    expect(runs).toEqual(['one'])
    const broken = send('b', undefined, { headers: { 'content-type': 'multipart/form-data' } })
    expect((await app.request('/files', broken)).status).toBe(400)
  })
})

describe('what is kept', () => {
  test('nothing of a request that the validation refuses: the key is free', async () => {
    const app = await make()
    expect((await app.request('/payments', send('k', { amount: 'five' }))).status).toBe(400)
    expect((await app.request('/payments', send('k'))).status).toBe(201)
  })

  test('every error of the handler, because nobody knows what it did before', async () => {
    const errors = [new HttpException('Card declined', 402), new Error('Lost the bank'), 'a text']
    for (const [index, error] of errors.entries()) {
      runs = []
      const app = await single(() => {
        throw error
      })
      const first = await app.request('/one', send(`k${index}`))
      const again = await app.request('/one', send(`k${index}`))
      expect(first.status).toBe(index === 0 ? 402 : 500)
      expect(again.status).toBe(first.status)
      expect(again.headers.get('content-type')).toBe('application/problem+json')
      expect(await again.json()).toEqual(await first.json())
      expect(runs).toHaveLength(1)
    }
  })

  test('an error as the app maps it, and a result that does not match its schema', async () => {
    class Declined extends Error {}
    const app = await single(
      () => {
        throw new Declined()
      },
      { mapError: (error) => (error instanceof Declined ? new HttpException('Declined', 402) : undefined) },
    )
    await app.request('/one', send('k'))
    expect((await app.request('/one', send('k'))).status).toBe(402)
    expect(runs).toHaveLength(1)

    const route = { response: z.object({ id: z.number() }) }
    @Controller('wrong')
    class Wrong {
      @Post('', route)
      @Idempotent()
      run() {
        runs.push('wrong')
        return { id: 'x' }
      }
    }
    const wrong = await make({ controllers: [Wrong] })
    expect((await wrong.request('/wrong', send('k'))).status).toBe(500)
    expect((await wrong.request('/wrong', send('k'))).status).toBe(500)
    expect(runs).toEqual(['one', 'wrong'])
  })

  test('nothing, when the handler says that it has changed nothing', async () => {
    let up = false
    const app = await single((_input, c) => {
      if (up) return 'done'
      releaseIdempotencyKey(c)
      throw new HttpException('The bank is closed', 503)
    })
    expect((await app.request('/one', send('k'))).status).toBe(503)
    up = true
    expect(await (await app.request('/one', send('k'))).text()).toBe('done')
    expect(await (await app.request('/one', send('k'))).text()).toBe('done')
    expect(runs).toHaveLength(2)
  })

  test('the headers of the handler, and none that belong to one answer', async () => {
    @Controller('one')
    class One {
      @Post()
      @Idempotent()
      @Header('x-from-decorator', 'yes')
      run(_input: Input, c: Context) {
        c.header('location', '/one/1')
        c.header('set-cookie', 'session=secret')
        c.header('date', 'yesterday')
        c.header('x-correlation-id', 'first')
        return { id: 1 }
      }
    }
    let requests = 0
    const app = await make({
      controllers: [One],
      middleware: [
        requestId({ headerName: 'x-trace', generator: () => `request-${++requests}` }),
        async (c, next) => {
          c.header('x-before', `${requests}`)
          await next()
          c.header('x-after', `${requests}`)
        },
      ],
    })
    const first = await app.request('/one', send('k'))
    expect(first.headers.get('set-cookie')).toBe('session=secret')
    const again = await app.request('/one', send('k'))
    expect(Object.fromEntries(again.headers)).toEqual({
      'content-type': 'application/json',
      location: '/one/1',
      'x-from-decorator': 'yes',
      'x-trace': 'request-2',
      'x-before': '2',
      'x-after': '2',
    })
  })

  test('not a body over 1 MiB: it is sent whole, and a repeat is a 409 that names the status', async () => {
    const large = 'x'.repeat(1024 * 1024 + 1)
    const app = await single(() => large)
    expect(await (await app.request('/one', send('k'))).text()).toBe(large)
    const again = await app.request('/one', send('k'))
    expect(again.status).toBe(409)
    expect(await detail(again)).toContain('was answered with 201, and the response was not kept')
    expect(runs).toHaveLength(1)

    const most = 'x'.repeat(1024 * 1024)
    const fits = await single(() => most)
    await fits.request('/one', send('k'))
    expect(await (await fits.request('/one', send('k'))).text()).toBe(most)
  })

  test('not a stream of events that the handler makes itself: it is passed on as it comes', async () => {
    let cancelled = false
    const app = await single(
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(new TextEncoder().encode('data: 1\n\n')),
            cancel: () => {
              cancelled = true
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    )
    const reader = (await app.request('/one', send('k'))).body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 1\n\n')
    expect((await app.request('/one', send('k'))).status).toBe(409)
    await reader.cancel()
    expect(cancelled).toBe(true)
  })

  test('not a body that breaks off: the request is a 500, and does not run again', async () => {
    const app = await single(
      () =>
        new Response(
          new ReadableStream({
            pull: () => {
              throw new Error('broke off')
            },
          }),
        ),
    )
    expect((await app.request('/one', send('k'))).status).toBe(500)
    expect((await app.request('/one', send('k'))).status).toBe(409)
    expect(runs).toHaveLength(1)
  })
})

describe('a client that did not wait for the answer', () => {
  /** A route that gives up after 50 ms, and whose handler does not. */
  const hasty = (
    handler: (input: Input, c: Context) => unknown,
    options: Partial<AppOptions> = {},
    start: (c: Context) => void = () => {},
  ) => {
    @Controller('hasty')
    class Hasty {
      @Post()
      @Use(hurry())
      @Idempotent()
      async run(input: Input, c: Context) {
        runs.push('hasty')
        start(c)
        await gate
        return handler(input, c)
      }
    }
    return make({ controllers: [Hasty], ...options })
  }
  /** What a repeat gets once the first request has ended. */
  const ended = async (ask: () => Response | Promise<Response>) => {
    for (;;) {
      const response = await ask()
      if (response.status !== 409 || !(await response.clone().text()).includes('has not finished'))
        return response
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  test.each(['request', 'listen'])(
    'has had the 504 of a timeout, and a repeat gets what the handler answered (%s)',
    async (how) => {
      const app = await hasty((_input, c) => {
        c.header('location', '/hasty/1')
        return { id: 1 }
      })
      const server = how === 'listen' ? await listen(app, { port: 0, signals: false }) : undefined
      const ask = async () =>
        server ? fetch(`http://127.0.0.1:${server.port}/hasty`, send('k')) : app.request('/hasty', send('k'))
      const open = closeGate()
      const first = await ask()
      expect(first.status).toBe(504)
      expect(await first.json()).toMatchObject({ status: 504 })
      expect((await ask()).status).toBe(409)
      open()
      const again = await ended(ask)
      expect(again.status).toBe(201)
      expect(again.headers.get('content-type')).toBe('application/json')
      expect(again.headers.get('location')).toBe('/hasty/1')
      expect(await again.json()).toEqual({ id: 1 })
      expect(runs).toEqual(['hasty'])
      await server?.close()
    },
  )

  test('and a repeat gets the error of the handler, not the 504', async () => {
    const app = await hasty(() => {
      throw new HttpException('No money', 402)
    })
    const open = closeGate()
    const ask = () => app.request('/hasty', send('k'))
    expect((await ask()).status).toBe(504)
    open()
    const again = await ended(ask)
    expect(again.status).toBe(402)
    expect(await detail(again)).toBe('No money')
    expect(runs).toHaveLength(1)
  })

  test('and a repeat gets an empty answer without the type of the 504', async () => {
    const app = await hasty(() => undefined)
    const open = closeGate()
    const ask = () => app.request('/hasty', send('k'))
    expect((await ask()).headers.get('content-type')).toBe('application/problem+json')
    open()
    const again = await ended(ask)
    expect(again.status).toBe(204)
    expect(again.headers.get('content-type')).toBeNull()
  })

  describe('nothing of the 504 is in what is kept', () => {
    /** Asks as a client that takes gzip and leaves it as it came. */
    const plainly = (port: number, path: string, key: string) =>
      new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
        const { method, headers, body } = send(key, undefined, { headers: { 'accept-encoding': 'gzip' } })
        const sent = request({ port, host: '127.0.0.1', path, method, headers }, async (response) => {
          const chunks: Buffer[] = []
          for await (const chunk of response) chunks.push(chunk as Buffer)
          resolve({
            status: response.statusCode!,
            headers: response.headers,
            text: Buffer.concat(chunks).toString(),
          })
        })
        sent.on('error', reject)
        sent.end(body)
      })
    const large = 'x'.repeat(100)
    const kinds: Array<[string, (c: Context) => unknown, number, string | undefined, string]> = [
      ['a value', () => ({ id: 1 }), 201, 'application/json', '{"id":1}'],
      ['c.json()', (c) => c.json({ id: 1 }, 202), 202, 'application/json', '{"id":1}'],
      ['c.text()', (c) => c.text(large), 200, 'text/plain; charset=UTF-8', large],
      ['c.html()', (c) => c.html('<p>'), 200, 'text/html; charset=UTF-8', '<p>'],
      ['c.body() without a type', (c) => c.body(new Uint8Array([97])), 200, undefined, 'a'],
      ['c.redirect()', (c) => c.redirect('/there', 303), 303, undefined, ''],
      ['a Response', () => new Response('a', { headers: { 'content-type': 'a/b' } }), 200, 'a/b', 'a'],
      ['an error', () => Promise.reject(new HttpException('No', 402)), 402, 'application/problem+json', 'No'],
    ]
    test.each(kinds)('%s', async (what, answer, status, type, text) => {
      const app = await hasty(
        (_input, c) => {
          c.header('x-late', 'yes')
          if (what === 'a value') c.res.headers.set('x-on-res', 'yes')
          return answer(c)
        },
        {
          middleware: [
            compress({ threshold: 0 }),
            cors(),
            async (c, next) => {
              await next()
              c.header('x-status', `${c.res.status}`)
              if (c.res.status === 504) c.header('x-gave-up', 'yes')
            },
          ],
        },
        (c) => c.header('x-early', 'yes'),
      )
      const server = await listen(app, { port: 0, signals: false })
      try {
        const ask = () => plainly(server.port, '/hasty', 'k')
        const open = closeGate()
        const first = await ask()
        expect([first.status, first.headers['content-encoding']]).toEqual([504, 'gzip'])
        open()
        let again = await ask()
        while (again.status === 409) again = await ask()
        const decoded = await fetch(
          `http://127.0.0.1:${server.port}/hasty`,
          send('k', undefined, { redirect: 'manual', headers: { 'accept-encoding': 'gzip' } }),
        )
        expect(decoded.status).toBe(status)
        const got = await decoded.text()
        if (status === 402) expect(got).toContain(text)
        else expect(got).toBe(text)
        expect(first.headers['x-gave-up']).toBe('yes')
        expect(again.headers).not.toHaveProperty('x-gave-up')
        if (what === 'a value') expect(again.headers).toHaveProperty('x-on-res')
        expect(again.headers).toMatchObject({ 'x-early': 'yes', 'x-late': 'yes', 'x-status': `${status}` })
        // Without the server, which gives a response without a type one of its own.
        const bare = await app.request('/hasty', send('k'))
        expect(bare.headers.get('content-type') ?? undefined).toBe(type)
        expect(await bare.text()).toBe(got)
        expect(runs).toHaveLength(1)
      } finally {
        await server.close()
      }
    })

    test('and it can be read when it was built outside the async context, or is encoded', async () => {
      const gzip = { headers: { 'accept-encoding': 'gzip' } }
      const packed = gzipSync('packed')
      for (const [built, encoding] of [
        [(c: Context) => c.json({ id: 1 }), null],
        [(c: Context) => c.body(packed, 200, { 'content-encoding': 'gzip' }), 'gzip'],
      ] as const) {
        const events = new EventEmitter()
        const app = await hasty(
          (_input, c) => new Promise((resolve) => events.once('done', () => resolve(built(c)))),
          { middleware: [compress({ threshold: 0 })] },
        )
        const first = await app.request('/hasty', send('k', undefined, gzip))
        expect([first.status, first.headers.get('content-encoding')]).toEqual([504, 'gzip'])
        await until(() => events.emit('done'))
        const again = await ended(() => app.request('/hasty', send('k')))
        expect(again.headers.get('content-encoding')).toBe(encoding)
        const body = Buffer.from(await again.arrayBuffer())
        expect(body).toEqual(encoding ? packed : Buffer.from('{"id":1}'))
      }
    })

    test('what a handler left running sees `c` as without a key', async () => {
      const seen: unknown[] = []
      const app = await single((_input, c) => {
        setTimeout(() => seen.push([c.res.status, c.finalized]), 20)
        return { id: 1 }
      })
      expect((await app.request('/one', send('k'))).status).toBe(201)
      await until(() => seen.length > 0)
      expect(seen).toEqual([[201, true]])
    })

    test('and nothing that the handler sets later is in the 504', async () => {
      let late = false
      const app = await hasty(
        (_input, c) => {
          c.header('x-late', 'yes')
          late = true
        },
        {
          middleware: [
            async (c, next) => {
              await next()
              if (c.res.status !== 504) return
              open()
              await until(() => late)
              c.header('x-after', 'yes')
            },
          ],
        },
      )
      const open = closeGate()
      const first = await app.request('/hasty', send('k'))
      expect(first.status).toBe(504)
      expect(first.headers.get('x-after')).toBe('yes')
      expect(first.headers.get('x-late')).toBeNull()
      expect((await ended(() => app.request('/hasty', send('k')))).headers.get('x-late')).toBe('yes')
    })

    test('also with a response schema and @Header(), and when the 504 comes before the handler', async () => {
      @Controller('one')
      class One {
        @Post('', { response: z.object({ id: z.number() }) })
        @Use(hurry())
        @Idempotent()
        @Header('x-from-decorator', 'yes')
        async run() {
          await gate
          return { id: 1, secret: 2 }
        }
        @Post('fails')
        @Use(hurry())
        @Idempotent()
        fails() {
          throw new HttpException('No', 402)
        }
      }
      let slow = 0
      const app = await make(
        { controllers: [One], middleware: [compress({ threshold: 0 })] },
        {
          caller: async () => {
            await new Promise((resolve) => setTimeout(resolve, slow))
            return 'ada'
          },
        },
      )
      const gzip = { headers: { 'accept-encoding': 'gzip' } }
      for (const [wait, path, status, type] of [
        [0, '/one', 201, 'application/json'],
        [100, '/one', 201, 'application/json'],
        [100, '/one/fails', 402, 'application/problem+json'],
      ] as const) {
        const ask = () => app.request(path, send(`${path}-${wait}`, undefined, gzip))
        slow = wait
        const open = closeGate()
        expect((await ask()).status).toBe(504)
        open()
        slow = 0
        const again = await ended(() => app.request(path, send(`${path}-${wait}`)))
        expect(again.status).toBe(status)
        expect(again.headers.get('content-type')).toBe(type)
        expect(again.headers.get('content-encoding')).toBeNull()
        if (status === 201) {
          expect(again.headers.get('x-from-decorator')).toBe('yes')
          expect(await again.json()).toEqual({ id: 1 })
        }
      }
    })
  })

  test('also when the 504 comes while the answer is read, and a large one is let go', async () => {
    let cancelled = false
    for (const size of [1, 600_000]) {
      const app = await hasty(() => {
        let pulls = 0
        return new Response(
          new ReadableStream({
            async pull(controller) {
              if (pulls++ === 1) await new Promise((resolve) => setTimeout(resolve, 100))
              if (pulls > 2 && size === 1) return controller.close()
              controller.enqueue(new Uint8Array(size).fill(97))
            },
            cancel() {
              cancelled = true
            },
          }),
          { status: 202 },
        )
      })
      const ask = () => app.request('/hasty', send('k'))
      const first = await ask()
      expect(first.status).toBe(504)
      expect(await first.json()).toMatchObject({ status: 504 })
      const again = await ended(ask)
      if (size === 1) {
        expect(again.status).toBe(202)
        expect(await again.text()).toBe('aa')
      } else {
        expect(again.status).toBe(409)
        expect(await detail(again)).toContain('was answered with 202')
        expect(cancelled).toBe(true)
      }
    }
  })

  test('has gone, and `input.signal` lets the handler finish; the signal of the request aborts', async () => {
    let raw: AbortSignal | undefined
    const app = await single(async ({ signal }, c) => {
      raw = c.req.raw.signal
      await gate
      signal.throwIfAborted()
      return { id: 1 }
    })
    const server = await listen(app, { port: 0, signals: false })
    const open = closeGate()
    const gone = new AbortController()
    const first = fetch(`http://127.0.0.1:${server.port}/one`, send('k', undefined, { signal: gone.signal }))
    await until(() => raw !== undefined)
    gone.abort()
    await expect(first).rejects.toThrow()
    await until(() => raw!.aborted)
    open()
    const again = await ended(() => fetch(`http://127.0.0.1:${server.port}/one`, send('k')))
    expect(again.status).toBe(201)
    expect(await again.json()).toEqual({ id: 1 })
    expect(runs).toHaveLength(1)
    await server.close()
  })

  test('has sent no key: `input.signal` is that of the request', async () => {
    const same: boolean[] = []
    @Controller('one')
    class One {
      @Post()
      @Idempotent({ required: false })
      run({ signal }: Input, c: Context) {
        same.push(signal === c.req.raw.signal)
      }
    }
    const app = await make({ controllers: [One] })
    await app.request('/one', send(undefined))
    await app.request('/one', send('k'))
    expect(same).toEqual([true, false])
  })
})

describe('when the app closes', () => {
  test('a wait that fails is logged, and the plugins still stop', async () => {
    const { lines, logger } = recorder()
    let stopped = false
    const app = await make({
      logger,
      plugins: [
        {
          name: 'last',
          stop: () => {
            stopped = true
          },
        },
      ],
    })
    app._beforeStop(() => Promise.reject(new Error('No')))
    await app.close()
    expect(stopped).toBe(true)
    expect(lines.map(({ message }) => message)).toContain('Waiting for running requests failed')
  })

  /** A store that says what it was asked, and fails once its plugin has stopped, as Redis does. */
  const closable = (log: string[]) => {
    const store = memoryStore()
    let open = true
    const asked =
      <A extends unknown[], R>(what: string, run: (...args: A) => R) =>
      (...args: A): R => {
        log.push(what)
        if (!open) throw new Error('The connection is closed')
        return run(...args)
      }
    const watched: IdempotencyStore = {
      claim: asked('claim', store.claim),
      keep: asked('keep', store.keep),
      release: asked('release', store.release),
    }
    const plugin: Plugin = {
      name: 'connection',
      stop() {
        log.push('connection stops')
        open = false
      },
    }
    return { store, watched, plugin }
  }

  test('a handler whose client has left ends, and its answer is kept, before any plugin stops', async () => {
    const log: string[] = []
    const { store, watched, plugin } = closable(log)
    @Injectable()
    class Database implements OnApplicationShutdown {
      onApplicationShutdown() {
        log.push('database closes')
      }
    }
    const mails = createQueue<string>('mails')
    @Injectable()
    class Mails {
      @Consume(mails)
      async send(text: string) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        log.push(`mail ${text}`)
      }
    }
    @Controller('one')
    class One {
      queues = inject(Queues)
      @Post()
      @Idempotent()
      async run() {
        runs.push('one')
        await gate
        await this.queues.add(mails, 'sent')
        log.push('handler ends')
        return { id: 1 }
      }
      @Get('stream')
      @Sse()
      async *stream({ signal }: Input) {
        yield 'open'
        await new Promise((resolve) => signal.addEventListener('abort', resolve))
        log.push('stream ends')
      }
    }
    // Listed last, so its `stop` is called first.
    const app = await make(
      {
        controllers: [One],
        providers: [Database, Mails],
        health: { ready: true },
        plugins: [queues(), plugin],
      },
      { store: watched },
    )
    app.get(Database)
    const server = await listen(app, { port: 0, signals: false })
    const at = `http://127.0.0.1:${server.port}`
    const open = closeGate()
    const stream = await fetch(`${at}/one/stream`, { headers: { authorization: 'ada' } })
    const reader = stream.body!.getReader()
    await reader.read()
    const gone = new AbortController()
    const first = fetch(`${at}/one`, send('k', undefined, { signal: gone.signal }))
    await until(() => runs.length === 1)
    gone.abort()
    await expect(first).rejects.toThrow()

    const closing = server.close()
    await until(() => log.includes('stream ends'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect((await app.request('/health/ready')).status).toBe(503)
    expect(log).toEqual(['claim', 'stream ends'])
    open()
    await closing
    expect(log).toEqual([
      'claim',
      'stream ends',
      'handler ends',
      'keep',
      'connection stops',
      'mail sent',
      'database closes',
    ])
    const kept = await store.claim(keyOf('ada', 'k'), 'another', '', 1000)
    expect(JSON.parse(kept!.response!)).toMatchObject({ status: 201 })
  })

  test('a request with a key is a 503 and takes none; one that is taking a key is waited for', async () => {
    const log: string[] = []
    const { watched, plugin } = closable(log)
    let claimed!: () => void
    const claiming = new Promise<void>((resolve) => (claimed = resolve))
    const claim: IdempotencyStore['claim'] = async (...args) => {
      const first = watched.claim(...args)
      await claiming
      return first
    }
    const app = await make({ plugins: [plugin] }, { store: { ...watched, claim } })
    const first = app.request('/payments', send('k1'))
    await until(() => log.length === 1)
    // The load balancer has not heard yet: requests are served as before.
    app.beginShutdown()
    const second = app.request('/payments', send('k2'))
    await until(() => log.length === 2)
    const closing = app.close()
    const refused = await app.request('/payments', send('k3'))
    expect(refused.status).toBe(503)
    expect(await detail(refused)).toBe('The server is shutting down, and nothing was done')
    expect((await app.request('/payments/optional', send(undefined))).status).toBe(201)
    claimed()
    expect([(await first).status, (await second).status]).toEqual([201, 201])
    await closing
    expect(log).toEqual(['claim', 'claim', 'keep', 'keep', 'connection stops'])
    expect((await app.request('/payments', send('k4'))).status).toBe(503)
    expect(log).toHaveLength(5)
  })

  test('it waits five seconds, and then the log has the keys that are still taken', async () => {
    const log: string[] = []
    const { watched, plugin } = closable(log)
    const { lines, logger } = recorder()
    const app = await make({ logger, plugins: [plugin] }, { store: watched })
    const server = await listen(app, { port: 0, signals: false })
    const url = `http://127.0.0.1:${server.port}/payments`
    const open = closeGate()
    const short = fetch(url, send('k0'))
    await until(() => runs.length === 1)
    closeGate()
    const gone = new AbortController()
    const both = ['k1', 'k2'].map((key) => fetch(url, send(key, undefined, { signal: gone.signal })))
    await until(() => runs.length === 3)
    gone.abort()
    await Promise.allSettled(both)
    const start = performance.now()
    const closing = app.close()
    // One that ends in the meantime does not end the waiting for the others.
    open()
    expect((await short).status).toBe(201)
    await closing
    const took = performance.now() - start
    await server.close()
    expect(took).toBeGreaterThan(4_900)
    expect(took).toBeLessThan(8_000)
    expect(log).toEqual(['claim', 'claim', 'claim', 'keep', 'connection stops'])
    const errors = lines.filter(({ level }) => level === 'error')
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('The app closes while requests with an Idempotency-Key still run')
    const { keys } = errors[0]!.fields as { keys: string[] }
    expect(keys.sort()).toEqual([keyOf('ada', 'k1'), keyOf('ada', 'k2')])
  })

  test('it waits while the open streams end, and not after them', async () => {
    const log: string[] = []
    @Controller('one')
    class One {
      @Post()
      @Idempotent()
      async run() {
        runs.push('one')
        await gate
        log.push('handler ends')
      }
      @Get('stream')
      @Sse()
      async *stream({ signal }: Input) {
        yield 'open'
        await new Promise((resolve) => signal.addEventListener('abort', resolve))
        log.push('stream ends')
        await until(() => log.includes('refused'))
      }
    }
    const app = await make({ controllers: [One], streamGrace: 10_000 })
    const open = closeGate()
    const stream = await app.request('/one/stream', { headers: { authorization: 'ada' } })
    const all = stream.text()
    const first = app.request('/one', send('k1'))
    await until(() => runs.length === 1)
    const start = performance.now()
    const closing = app.close()
    await until(() => log.includes('stream ends'))
    expect(performance.now() - start).toBeLessThan(2_000)
    expect((await app.request('/one', send('k2'))).status).toBe(503)
    log.push('refused')
    await all
    open()
    expect((await first).status).toBe(204)
    await closing
    expect(log).toEqual(['stream ends', 'refused', 'handler ends'])
  })

  test('no timer is left to hold the process', async () => {
    const app = await make()
    const open = closeGate()
    const first = app.request('/payments', send('k'))
    await until(() => runs.length === 1)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const closing = app.close()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    open()
    await first
    await closing
    expect(vi.getTimerCount()).toBe(0)
  })

  test('with nothing running it closes at once, also after requests that failed', async () => {
    const { lines, logger } = recorder()
    const app = await make({ logger })
    await app.request('/payments', send('a'))
    await app.request('/payments', send('a'))
    await app.request('/payments', send('a', { amount: 6 }))
    await app.request('/payments', send('b', {}))
    const start = performance.now()
    await app.close()
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(lines.filter(({ level }) => level === 'error')).toEqual([])
  })
})

describe('a key whose request does not end', () => {
  const MINUTE = 60_000
  const at = (time: number) => vi.useFakeTimers({ toFake: ['Date'], now: time })

  test('is a 409 that says since when, and is warned about, with the key to delete', async () => {
    const { lines, logger } = recorder()
    const store = memoryStore()
    const app = await make({ logger }, { store })
    const start = Date.now()
    at(start)
    // As a process leaves it that is killed while the handler runs.
    closeGate()
    void app.request('/payments', send('k'))
    await until(() => runs.length === 1)
    const ask = async () => {
      const response = await app.request('/payments', send('k'))
      expect(response.status).toBe(409)
      return detail(response)
    }
    const warnings = () => lines.filter(({ level }) => level === 'warn')
    at(start + MINUTE - 1)
    expect(await ask()).toBe('The first request with this Idempotency-Key has not finished')
    expect(warnings()).toEqual([])

    at(start + MINUTE)
    const since = new Date(start).toISOString()
    expect(await ask()).toContain(`It began at ${since}`)
    await ask()
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]!.message).toContain('no answer after more than a minute')
    expect(warnings()[0]!.fields).toMatchObject({ key: keyOf('ada', 'k'), since })
    at(start + 11 * MINUTE + 1)
    await ask()
    expect(warnings()).toHaveLength(2)
    expect(runs).toHaveLength(1)
  })

  test('is one of at most a hundred that are warned about in ten minutes', async () => {
    const { lines, logger } = recorder()
    const store = memoryStore()
    const app = await make({ logger }, { store })
    const start = Date.now()
    at(start)
    closeGate()
    for (let i = 0; i < 101; i++) void app.request('/payments', send(`k${i}`))
    await until(() => runs.length === 101)
    at(start + MINUTE)
    for (let i = 0; i < 101; i++) await app.request('/payments', send(`k${i}`))
    expect(lines.filter(({ level }) => level === 'warn')).toHaveLength(100)
  })

  test('is in the store and in the log without the id of the caller, which may be a secret', async () => {
    const { lines, logger } = recorder()
    const keys: string[] = []
    const store = memoryStore()
    const claim: IdempotencyStore['claim'] = (...args) => {
      keys.push(args[0], args[2])
      return store.claim(...args)
    }
    const keep = () => Promise.reject(new Error('down'))
    const app = await make({ logger }, { store: { ...store, claim, keep }, caller: () => 'session-secret' })
    await app.request('/payments', send('k'))
    expect(keys[0]).toBe(keyOf('session-secret', 'k'))
    expect(lines.at(-1)!.fields).toMatchObject({ key: keys[0] })
    expect(JSON.stringify([keys, lines])).not.toContain('session-secret')
  })
})

test.each([
  [
    'a newer version',
    { request: JSON.stringify({ version: 2, fingerprint: 'f', start: 0 }), response: '{}' },
  ],
  ['a newer version, still running', { request: JSON.stringify({ version: 2 }) }],
  ['no version', { request: '{}', response: '{}' }],
  ['something else', { request: 'text' }],
])('a record of %s is a 409 with a line in the log, and does not run', async (_what, record) => {
  const { lines, logger } = recorder()
  const app = await make({ logger }, { store: { ...memoryStore(), claim: () => record } })
  for (let i = 0; i < 2; i++) {
    const response = await app.request('/payments', send('k'))
    expect(response.status).toBe(409)
    expect(await detail(response)).toContain('cannot be read')
  }
  expect(runs).toEqual([])
  const warnings = lines.filter(({ message }) => message.includes('another version of Hino'))
  expect(warnings).toHaveLength(1)
  expect(warnings[0]!.fields).toMatchObject({ key: keyOf('ada', 'k') })
})

test('the refusal of a lock is kept, unless the handler frees the key', async () => {
  const plugins = [locks({ store: lockStore() })]
  for (const frees of [false, true]) {
    const app: App = await single(
      async (_input, c) => {
        try {
          return await app.get(Locks).run('stock', () => 'sold')
        } catch (error) {
          if (frees && error instanceof LockHeldError) releaseIdempotencyKey(c)
          throw error
        }
      },
      { plugins },
    )
    await app.get(Locks).run('stock', async () => {
      expect((await app.request('/one', send('k'))).status).toBe(409)
    })
    expect((await app.request('/one', send('k'))).status).toBe(frees ? 201 : 409)
  }
})

describe('when the store fails', () => {
  const failing = (own: Partial<IdempotencyStore>): IdempotencyStore => {
    const store = memoryStore()
    return {
      claim: own.claim ?? store.claim,
      keep: own.keep ?? store.keep,
      release: own.release ?? store.release,
    }
  }

  test('before the request, the handler does not run', async () => {
    const { lines, logger } = recorder()
    const down = failing({
      claim: () => {
        throw new Error('down')
      },
      release: () => Promise.reject(new Error('down')),
    })
    const app = await make({ logger }, { store: down })
    const response = await app.request('/payments', send('k'))
    expect(response.status).toBe(503)
    expect(await detail(response)).toBe('The Idempotency-Key could not be checked, and nothing was done')
    expect(runs).toEqual([])
    expect(lines.filter(({ level }) => level === 'error')).toHaveLength(1)
  })

  test('with no answer in a second, the handler does not run, and a key that was taken late is freed', async () => {
    const store = memoryStore()
    let slow = true
    const app = await make(
      {},
      {
        store: {
          ...store,
          claim: async (...claim) => {
            const taken = store.claim(...claim)
            if (slow) await new Promise((resolve) => setTimeout(resolve, 1500))
            return taken
          },
        },
      },
    )
    expect((await app.request('/payments', send('k'))).status).toBe(503)
    slow = false
    expect((await app.request('/payments', send('k'))).status).toBe(201)
    expect(runs).toHaveLength(1)
  })

  test('after the request, its response is sent, and a repeat does not run', async () => {
    const { lines, logger } = recorder()
    const app = await make({ logger }, { store: failing({ keep: () => Promise.reject(new Error('down')) }) })
    expect((await app.request('/payments', send('k'))).status).toBe(201)
    expect((await app.request('/payments', send('k'))).status).toBe(409)
    expect(runs).toHaveLength(1)
    expect(lines.some(({ message }) => message.startsWith('A response could not be kept'))).toBe(true)
  })

  test('to free a key, the answer is sent all the same', async () => {
    const { lines, logger } = recorder()
    const app = await make(
      { logger },
      { store: failing({ release: () => Promise.reject(new Error('down')) }) },
    )
    expect((await app.request('/payments', send('k', {}))).status).toBe(400)
    expect(lines.some(({ message }) => message.includes('could not be freed'))).toBe(true)
  })

  test('and has lost the key: the response is put back, unless another has the key', async () => {
    const { lines, logger } = recorder()
    for (const other of [false, true]) {
      const store = memoryStore()
      const app = await make({ logger }, { store })
      const open = closeGate()
      const before = runs.length
      const first = app.request('/payments', send('k'))
      await until(() => runs.length === before + 1)
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 60 * 60 * 1000 })
      if (other) await store.claim(keyOf('ada', 'k'), 'another', 'f', 1000)
      open()
      expect((await first).status).toBe(201)
      const expected = other ? { request: 'f' } : { response: expect.any(String) }
      expect(await store.claim(keyOf('ada', 'k'), 'third', 'f', 1000)).toMatchObject(expected)
      vi.useRealTimers()
    }
    expect(lines.filter(({ message }) => message.startsWith('Two requests with one'))).toHaveLength(1)
  })
})

describe('the store in memory', () => {
  const record = (response: string) => ({ request: 'f', response })

  test('gives a key to one owner, who may ask again', () => {
    const store = memoryStore()
    expect(store.claim('k', 'a', 'f', 1000)).toBeUndefined()
    expect(store.claim('k', 'a', 'f', 1000)).toBeUndefined()
    expect(store.claim('k', 'b', 'g', 1000)).toMatchObject({ request: 'f' })
    store.release('k', 'b')
    expect(store.keep('k', 'b', record('b'), 1000)).toBe(false)
    expect(store.keep('k', 'a', record('a'), 1000)).toBe(true)
    store.release('k', 'a')
    expect(store.claim('k', 'a', 'f', 1000)).toMatchObject({ response: 'a' })
  })

  test('takes no new key when it is full, and forgets what is over', () => {
    vi.useFakeTimers()
    const store = memoryStore({ maxSize: 1000 })
    store.claim('a', 'o', 'f', 1000)
    store.keep('a', 'o', record('x'.repeat(500)), 1000)
    expect(() => store.claim('b', 'o', 'f', 1000)).toThrow('is full')
    expect(store.claim('a', 'p', 'f', 1000)).toMatchObject({ request: 'f' })
    vi.advanceTimersByTime(10_000)
    expect(store.claim('b', 'o', 'f', 1000)).toBeUndefined()
    expect(() => memoryStore({ maxSize: Number.NaN })).toThrow('maxSize')
  })
})

describe('the store in memory when it is full', () => {
  test('refuses an answer that does not fit, and leaves the claim and the others alone', () => {
    const store = memoryStore({ maxSize: 5000 })
    store.claim('other', 'o', 'f', 1000)
    store.keep('other', 'o', { request: 'f', response: 'kept' }, 1000)
    store.claim('a', 'p', 'f', 1000)
    expect(() => store.keep('a', 'p', { request: 'f', response: 'x'.repeat(5000) }, 1000)).toThrow('no room')
    expect(store.claim('a', 'q', 'f', 1000)).not.toHaveProperty('response')
    expect(store.claim('other', 'q', 'f', 1000)).toMatchObject({ response: 'kept' })
    // A short one fits in the place that the claim took.
    expect(store.keep('a', 'p', { request: 'f', response: 'short' }, 1000)).toBe(true)
  })

  test('an owner may take its key again, for that needs no room', () => {
    vi.useFakeTimers()
    const store = memoryStore({ maxSize: 1000 })
    store.claim('a', 'o', 'f', 1000)
    store.claim('b', 'o', 'f', 1000)
    expect(() => store.claim('c', 'o', 'f', 1000)).toThrow('full')
    vi.advanceTimersByTime(900)
    expect(store.claim('a', 'o', 'f', 1000)).toBeUndefined()
    // Its time began anew, and nobody else gets it.
    vi.advanceTimersByTime(900)
    expect(store.claim('a', 'p', 'f', 1000)).toMatchObject({ request: 'f' })
  })

  test('makes room of what is over, without waiting for the next sweep', () => {
    vi.useFakeTimers()
    const store = memoryStore({ maxSize: 1000 })
    store.claim('first', 'o', 'f', 60_000)
    store.release('first', 'o')
    store.claim('a', 'o', 'f', 1000)
    store.keep('a', 'o', { request: 'f', response: 'x'.repeat(500) }, 1000)
    vi.advanceTimersByTime(1001)
    expect(store.claim('b', 'o', 'f', 1000)).toBeUndefined()
  })

  test('many large answers at once stay under it: each is sent, none runs twice, and the log says it', async () => {
    const { lines, logger } = recorder()
    const store = memoryStore({ maxSize: 300_000 })
    @Controller('large')
    class Large {
      @Post()
      @Idempotent()
      run() {
        runs.push('large')
        return 'x'.repeat(100_000)
      }
    }
    const app = await make({ controllers: [Large], logger }, { store })
    const keys = Array.from({ length: 10 }, (_, i) => `k${i}`)
    const firsts = await Promise.all(keys.map((key) => app.request('/large', send(key))))
    expect(firsts.map(({ status }) => status)).toEqual(Array(10).fill(201))
    const repeats = await Promise.all(keys.map((key) => app.request('/large', send(key))))
    expect(runs).toHaveLength(10)
    const kept = repeats.filter(({ status }) => status === 201)
    expect(kept).toHaveLength(2)
    expect(await kept[0]!.text()).toHaveLength(100_000)
    const lost = repeats.filter(({ status }) => status === 409)
    expect(lost).toHaveLength(8)
    expect(await detail(lost[0]!)).toContain('was answered with 201, and the response was not kept')
    expect(lines.filter(({ level }) => level === 'error')).toHaveLength(8)
  })
})

// What the scripts do is tested in test/redis. This is what is sent, and how an answer is read.
test('the store in Redis reads the answers of its scripts, and has a prefix', async () => {
  const sent: Array<Array<string | number>> = []
  let answer: unknown = null
  const redis = {
    async eval(_script: string, ...rest: Array<string | number>) {
      sent.push(rest)
      return answer
    },
  }
  const store = redisStore(redis)
  expect(await store.claim('ada:k', 'o', 'f', 1000)).toBeUndefined()
  answer = ['f', null]
  expect(await store.claim('ada:k', 'o', 'f', 1000)).toEqual({ request: 'f', response: undefined })
  answer = ['f', 'r']
  expect(await store.claim('ada:k', 'o', 'f', 1000)).toEqual({ request: 'f', response: 'r' })
  answer = 1
  expect(await store.keep('ada:k', 'o', { request: 'f', response: 'r' }, 1000)).toBe(true)
  answer = 0
  expect(await store.keep('ada:k', 'o', { request: 'f', response: 'r' }, 1000)).toBe(false)
  await redisStore(redis, { prefix: 'shop:' }).release('ada:k', 'o')
  expect(sent[0]).toEqual([1, 'hino:idempotency:ada:k', 'o', 'f', 1000])
  expect(sent.at(-1)).toEqual([1, 'shop:ada:k', 'o'])
})

describe('the app does not start', () => {
  const boots = (controller: new () => object, options: Partial<AppOptions> = {}) =>
    make({ controllers: [controller], ...options })

  test('without the plugin', async () => {
    await expect(createApp({ controllers: [PaymentController], logger: false })).rejects.toThrow(
      'PaymentController.pay: @Idempotent() needs idempotency({ caller }) from hinojs/idempotency',
    )
  })

  test('for a GET, for every method, for a stream, and without a body limit', async () => {
    @Controller()
    class Reads {
      @Get()
      @Idempotent()
      get() {}
    }
    await expect(boots(Reads)).rejects.toThrow('@Idempotent() on Reads.get: it is for a route with @Post()')
    @Controller()
    class Any {
      @All()
      @Idempotent()
      any() {}
    }
    await expect(boots(Any)).rejects.toThrow('not ALL')
    @Controller()
    class Streams {
      @Post()
      @Sse()
      @Idempotent()
      async *stream() {
        yield 1
      }
    }
    await expect(boots(Streams)).rejects.toThrow('a stream of events (@Sse())')
    @Controller()
    class Unlimited {
      @Post()
      @BodyLimit(false)
      @Idempotent()
      run() {}
    }
    await expect(boots(Unlimited)).rejects.toThrow('the route has no body limit')
  })

  test('with options that mean nothing', () => {
    expect(() => idempotency({} as IdempotencyOptions)).toThrow('`caller` is missing')
    expect(() => idempotency({ caller: () => 1, keep: 0 })).toThrow('`keep` is 0')
  })

  test('and says so when the keys are in memory and a route uses them', async () => {
    const { lines, logger } = recorder()
    await make({ logger })
    expect(lines.map(({ message }) => message)).toEqual([expect.stringContaining('are in memory')])
    await make({ logger, controllers: [] })
    await make({ logger }, { store: memoryStore() })
    expect(lines).toHaveLength(1)
  })
})

test('the OpenAPI document has the header and the errors', async () => {
  const described = {
    headers: z.object({ 'idempotency-key': z.string().meta({ description: 'Mine' }) }),
  }
  @Controller('described')
  class Described {
    @Post('', described)
    @Idempotent()
    run() {}
    @Post('plain')
    plain() {}
  }
  const app = await make({ controllers: [PaymentController, Described] })
  const { paths } = createOpenApiDocument(app, { info: { title: 'T', version: '1' } })
  const { parameters, responses } = paths['/payments']!.post!
  expect(parameters).toEqual([
    {
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      description: expect.any(String),
      schema: { type: 'string' },
    },
  ])
  expect(Object.keys(responses as object)).toEqual(expect.arrayContaining(['400', '409', '422', '503']))
  expect(paths['/payments/optional']!.post!.parameters).toMatchObject([{ required: false }])
  expect(paths['/described']!.post!.parameters).toMatchObject([
    { name: 'idempotency-key', description: 'Mine' },
  ])
  expect(paths['/described/plain']!.post).not.toHaveProperty('parameters')
  expect(paths['/described/plain']!.post!.responses).not.toHaveProperty('409')
})

test('the client of a tool call is still known behind the key', async () => {
  @Controller('orders')
  class Orders {
    @Post('', pay)
    @Tool({ description: 'Orders' })
    @Idempotent()
    order(_input: Input<typeof pay>, c: Context) {
      return { address: clientAddress(c) }
    }
    @Get('outer')
    async outer(_input: Input, c: Context) {
      const headers = { authorization: 'ada', 'idempotency-key': 'k' }
      return (await tools(app)[0]!.execute({ amount: 1 }, { headers, from: c })).data
    }
  }
  const app = await make({ controllers: [Orders] })
  const env = { incoming: { socket: { remoteAddress: '203.0.113.1' } } }
  const response = await app.request('/orders/outer', { headers: { authorization: 'ada' } }, env)
  expect(await response.json()).toEqual({ address: '203.0.113.1' })
})

test('a tool call needs the key too, and has it when the endpoint forwards the header', async () => {
  @Controller('orders')
  class Orders {
    @Post('', pay)
    @Tool({ description: 'Orders' })
    @Idempotent()
    order({ body }: Input<typeof pay>) {
      runs.push(`order ${body.amount}`)
      return { ordered: body.amount }
    }
  }
  const app = await make({ controllers: [Orders], plugins: [mcp({ name: 't', version: '1' })] })
  const [tool] = tools(app)
  const headers = { authorization: 'ada' }
  expect(await tool!.execute({ amount: 1 }, { headers })).toMatchObject({ status: 400, isError: true })
  const keyed = { headers: { ...headers, 'idempotency-key': 'k' } }
  for (let i = 0; i < 2; i++) {
    expect(await tool!.execute({ amount: 1 }, keyed)).toMatchObject({ status: 201, data: { ordered: 1 } })
  }
  expect(runs).toEqual(['order 1'])
})
