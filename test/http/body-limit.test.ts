// The default body limit, and a body without a length: counted as it is read, never collected.

import { connect as connectHttp2, createServer as createHttp2Server } from 'node:http2'
import { type AddressInfo, connect } from 'node:net'
import { gzipSync } from 'node:zlib'
import { serve } from '@hono/node-server'
import {
  All,
  BodyLimit,
  type CanActivate,
  Controller,
  clientAddress,
  createApp,
  Delete,
  Get,
  type Input,
  keepRawBody,
  Options,
  Post,
  rawBody,
  Sse,
  Use,
  UseGuards,
} from 'hinojs'
import { listen } from 'hinojs/node'
import { rateLimit } from 'hinojs/rate-limit'
import { type Context, Hono } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { bodyLimited } from '../../src/http/body-limit.js'

type BodyInit = NonNullable<RequestInit['body']>

const MiB = 1024 * 1024
const note = { body: z.object({ text: z.string() }) }

class Nobody implements CanActivate {
  canActivate() {
    return false
  }
}

@Controller()
class NoteController {
  @Post('notes', note)
  add({ body }: Input<typeof note>) {
    return { length: body.text.length }
  }

  @Post('raw')
  async raw(_input: Input, c: Context) {
    return { length: (await c.req.arrayBuffer()).byteLength }
  }

  /** Reads the body as a form by itself: the error of the form parser is not what is answered. */
  @Post('form')
  async form(_input: Input, c: Context) {
    try {
      await c.req.formData()
    } catch (cause) {
      throw new Error('no form', { cause })
    }
  }

  @Post('unread')
  unread() {
    return { ok: true }
  }

  @Post('open')
  @BodyLimit(false)
  async open(_input: Input, c: Context) {
    return { length: (await c.req.arrayBuffer()).byteLength }
  }

  @Post('guarded')
  @UseGuards(Nobody)
  guarded() {}

  @Post('address')
  async address(_input: Input, c: Context) {
    await c.req.text()
    return { address: clientAddress(c) }
  }

  @Get('list')
  list() {
    return []
  }

  @Get('events')
  @Sse()
  async *events() {
    yield 1
  }

  @Delete('notes')
  remove() {}

  @All('all')
  all() {
    return { ok: true }
  }
}

/** A body that comes in pieces and has no length; `sent` says how much of it was asked for. */
function stream(size: number, piece = 64 * 1024) {
  const state = { sent: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (state.sent >= size) return controller.close()
        const bytes = new Uint8Array(Math.min(piece, size - state.sent)).fill(120)
        state.sent += bytes.length
        controller.enqueue(bytes)
      },
      cancel() {
        state.cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  return { state, body }
}
const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { method: 'POST', body, headers, duplex: 'half' } as RequestInit)
const json = { 'content-type': 'application/json' }
const text = (length: number) => JSON.stringify({ text: 'x'.repeat(length) })

const build = (options = {}) => createApp({ controllers: [NoteController], logger: false, ...options })

describe('the default limit', () => {
  test('is 1 MiB for the routes that take a body, and for no other', async () => {
    const app = await build()
    const limits = Object.fromEntries(
      app.routes().map((route) => [`${route.method} ${route.path}`, route.bodyLimit]),
    )
    expect(limits).toMatchObject({
      'POST /notes': MiB,
      'POST /open': undefined,
      'DELETE /notes': MiB,
      'ALL /all': MiB,
      'GET /list': undefined,
      'GET /events': undefined,
    })
    expect((await app.request('/notes', { method: 'POST', body: text(1000), headers: json })).status).toBe(
      201,
    )
    const refused = await app.request('/notes', { method: 'POST', body: text(MiB), headers: json })
    expect(refused.status).toBe(413)
    expect(await refused.json()).toMatchObject({ detail: 'The request body may be 1048576 bytes at most' })
    expect((await app.request('/all')).status).toBe(200)
    expect((await app.request('/open', { method: 'POST', body: text(2 * MiB) })).status).toBe(201)
  })

  test('is also there for @Options(), and for any route with a body schema', async () => {
    @Controller()
    class Others {
      @Options('notes', note)
      ask({ body }: Input<typeof note>) {
        return { length: body.text.length }
      }
      @Options('raw')
      async raw(_input: Input, c: Context) {
        return { length: (await c.req.arrayBuffer()).byteLength }
      }
      @Get('notes', note)
      find() {}
      @Get('plain')
      plain() {}
      @Options('open')
      @BodyLimit(false)
      open() {}
    }
    const app = await build({ controllers: [Others], bodyLimit: 1000 })
    expect(app.routes().map((route) => [route.method, route.path, route.bodyLimit])).toEqual([
      ['OPTIONS', '/notes', 1000],
      ['OPTIONS', '/raw', 1000],
      ['GET', '/notes', 1000],
      ['GET', '/plain', undefined],
      ['OPTIONS', '/open', undefined],
    ])
    for (const path of ['/notes', '/raw']) {
      const send = async (size: number) =>
        (await app.request(path, { method: 'OPTIONS', body: text(size), headers: json })).status
      expect([path, await send(2000), await send(10)]).toEqual([path, 413, 200])
    }
  })

  test('`false` for the app is no limit, and a route can still have one', async () => {
    @Controller('small')
    class SmallController {
      @Post()
      @BodyLimit(10)
      async add(_input: Input, c: Context) {
        return { length: (await c.req.arrayBuffer()).byteLength }
      }
    }
    const app = await build({ controllers: [NoteController, SmallController], bodyLimit: false })
    expect((await app.request('/raw', { method: 'POST', body: text(2 * MiB) })).status).toBe(201)
    expect((await app.request('/small', { method: 'POST', body: 'x'.repeat(10) })).status).toBe(201)
    expect((await app.request('/small', { method: 'POST', body: 'x'.repeat(11) })).status).toBe(413)
  })

  test('a limit that is no number stops the boot', async () => {
    await expect(build({ bodyLimit: Number(undefined) })).rejects.toThrow(
      'hino: createApp({ bodyLimit }): a body limit is a number of bytes, or `false` for none, not NaN.',
    )
    @Controller()
    class Wrong {
      @Post()
      @BodyLimit(-1)
      add() {}
    }
    await expect(build({ controllers: [Wrong] })).rejects.toThrow('@BodyLimit() on Wrong.add')
  })

  test('a mounted router keeps the bodies it takes today', async () => {
    const router = new Hono().post('/', async (c) => c.json((await c.req.arrayBuffer()).byteLength))
    const app = await build({ mount: [{ path: 'plain', router, public: true }] })
    expect(
      await (await app.request('/plain', { method: 'POST', body: text(2 * MiB) })).json(),
    ).toBeGreaterThan(2 * MiB)
  })
})

describe('a body without Content-Length', () => {
  test('is left at the limit, not collected', async () => {
    const app = await build()
    for (const path of ['/raw', '/notes', '/form']) {
      const { state, body } = stream(50 * MiB)
      const type = path === '/form' ? 'multipart/form-data; boundary=x' : 'application/json'
      const response = await app.request(post(path, body, { 'content-type': type }))
      expect([path, response.status]).toEqual([path, 413])
      // The rest is read and dropped, and the answer does not wait for it.
      expect(state.sent).toBeLessThan(50 * MiB)
    }
    const { body } = stream(MiB)
    expect(await (await app.request(post('/raw', body))).json()).toEqual({ length: MiB })
  })

  test('is not read for a guard that refuses, nor for a handler that does not ask', async () => {
    const app = await build()
    for (const [path, status] of [
      ['/guarded', 403],
      ['/unread', 201],
    ] as const) {
      const { state, body } = stream(50 * MiB)
      expect((await app.request(post(path, body))).status).toBe(status)
      expect(state.sent).toBe(0)
    }
  })

  test('a Content-Length that is no number, or that Transfer-Encoding overrules, is not believed', async () => {
    const app = await build()
    for (const headers of [
      { 'content-length': '' },
      { 'content-length': '-1' },
      { 'content-length': '10, 10' },
      { 'content-length': '10', 'transfer-encoding': 'chunked' },
    ]) {
      const { body } = stream(2 * MiB)
      expect((await app.request(post('/raw', body, headers as Record<string, string>))).status).toBe(413)
    }
  })

  test("the route's own middleware is behind the limit, and a rate limit in front of it", async () => {
    let read = 0
    /** As a check of a webhook's signature does, with an error of its own for what goes wrong. */
    const signed = async (c: Context, next: () => Promise<void>) => {
      try {
        read = (await c.req.arrayBuffer()).byteLength
      } catch (cause) {
        throw new Error('no signature', { cause })
      }
      await next()
    }
    @Controller('hooks')
    class HookController {
      @Post()
      @Use(signed)
      @BodyLimit(100)
      async hook(_input: Input, c: Context) {
        return { length: (await c.req.text()).length }
      }
    }
    for (const middleware of [[], [(_c: Context, next: () => Promise<void>) => next()]]) {
      const app = await build({
        controllers: [HookController],
        plugins: [rateLimit({ limit: 3, window: 60_000, key: 'address' })],
        middleware,
      })
      const from = { incoming: { socket: { remoteAddress: '192.0.2.1' } } }
      const send = (request: Request) => app.request(request, undefined, from)
      read = 0
      const { body } = stream(MiB, 60)
      expect((await send(post('/hooks', body))).status).toBe(413)
      expect((await send(post('/hooks', 'x', { 'content-length': '101' }))).status).toBe(413)
      expect(read).toBe(0)
      expect(await (await send(post('/hooks', stream(100).body))).json()).toEqual({ length: 100 })
      // The two that were refused were counted.
      expect((await send(post('/hooks', 'x', { 'content-length': '101' }))).status).toBe(429)
    }
  })

  test('a middleware that has read the body leaves it as it is', async () => {
    const app = await build({
      middleware: [
        async (c: Context, next: () => Promise<void>) => {
          await c.req.text()
          await next()
        },
      ],
    })
    const response = await app.request(post('/notes', new Blob([text(5)]).stream(), json))
    expect(await response.json()).toEqual({ length: 5 })
  })
})

describe('over HTTP', () => {
  let close: (() => Promise<void>) | undefined
  afterEach(() => close?.())
  const start = async () => {
    const server = await listen(await build(), { port: 0, hostname: '127.0.0.1', signals: false })
    close = () => server.close()
    return server.port
  }
  /** Writes to a socket and collects what comes back until the server or the time ends it. */
  const talk = (port: number, chunks: Array<string | Uint8Array>, ms = 500) =>
    new Promise<string>((resolve) => {
      let answer = ''
      const socket = connect(port, '127.0.0.1', () => {
        for (const chunk of chunks) socket.write(chunk)
      })
      const timer = setTimeout(() => socket.destroy(), ms)
      socket.on('data', (data) => {
        answer += data
      })
      socket.on('error', () => {})
      socket.on('close', () => {
        clearTimeout(timer)
        resolve(answer)
      })
    })
  const head = (path: string, ...headers: string[]) =>
    [`POST ${path} HTTP/1.1`, 'Host: localhost', 'Content-Type: application/json', ...headers, '', ''].join(
      '\r\n',
    )

  test('a chunked body is counted, and the client keeps its address', async () => {
    const port = await start()
    const url = `http://127.0.0.1:${port}`
    const send = (path: string, body: BodyInit) =>
      fetch(`${url}${path}`, { method: 'POST', body, headers: json, duplex: 'half' } as RequestInit)
    expect(await (await send('/notes', new Blob([text(100)]).stream())).json()).toEqual({ length: 100 })
    expect((await send('/raw', stream(MiB + 1).body)).status).toBe(413)
    expect((await send('/raw', 'x'.repeat(MiB + 1))).status).toBe(413)
    expect((await send('/unread', stream(1000).body)).status).toBe(201)
    expect(await (await send('/address', stream(1000).body)).json()).toEqual({ address: '127.0.0.1' })
  })

  test('a Content-Length that lies gets no further than it says', async () => {
    const port = await start()
    // Shorter than the body: the server reads what was announced, and the rest is no request of its own.
    const short = await talk(port, [head('/notes', 'Content-Length: 5'), text(200)])
    expect(short).toMatch(/^HTTP\/1\.1 400 /)
    // Longer than the limit: refused by the number, before anything of the body has come.
    expect(await talk(port, [head('/notes', `Content-Length: ${50 * MiB}`)])).toMatch(/^HTTP\/1\.1 413 /)
  })

  test('HTTP/1 has no body without a length, and none gets past the limit without one', async () => {
    const seen: number[] = []
    const replaced: boolean[] = []
    @Controller()
    class RawController {
      @Post('raw')
      @BodyLimit(1000)
      async raw(_input: Input, c: Context) {
        replaced.push(c.req.raw !== c.get('request'))
        const length = (await c.req.arrayBuffer()).byteLength
        seen.push(length)
        return { length }
      }
    }
    // Where the limit cannot count in the server's message, it puts a request of its own there.
    const keep = (c: Context, next: () => Promise<void>) => {
      c.set('request', c.req.raw)
      return next()
    }
    const app = await build({ controllers: [RawController], middleware: [keep] })
    const server = await listen(app, {
      port: 0,
      hostname: '127.0.0.1',
      signals: false,
    })
    close = () => server.close()
    const { port } = server

    // What follows such a request is the next one on the connection, and no body of this one.
    const next = `${head('/raw', 'Content-Length: 2')}ab`
    const answers = await talk(port, [head('/raw') + next])
    expect(answers.match(/\{"length":\d+\}/g)).toEqual(['{"length":0}', '{"length":2}'])
    // Nothing is put around a body that cannot come.
    expect(replaced).toEqual([false, false])
    await talk(port, [head('/raw'), 'x'.repeat(5000)])
    await talk(port, [head('/raw').replace('HTTP/1.1', 'HTTP/1.0'), 'x'.repeat(5000)])

    const chunked = `1388\r\n${'x'.repeat(5000)}\r\n0\r\n\r\n`
    for (const headers of [
      ['Transfer-Encoding: chunked'],
      ['TRANSFER-ENCODING: Chunked'],
      ['Transfer-Encoding:\tchunked'],
      ['Transfer-Encoding: gzip, chunked'],
      ['Transfer-Encoding: gzip', 'Transfer-Encoding: chunked'],
      ['Transfer-Encoding: identity'],
      ['Transfer-Encoding:'],
      ['Transfer-Encoding : chunked'],
      ['Transfer-Encoding:', ' chunked'],
      ['Connection: Transfer-Encoding', 'Transfer-Encoding: chunked'],
      ['Content-Length: 5', 'Transfer-Encoding: chunked'],
      ['Content-Length:', 'Transfer-Encoding: chunked'],
      ['Content-Length: +5000'],
      ['Content-Length: 5', 'Content-Length: 5000'],
      ['Content-Length: 5000'],
      ['X: y\nTransfer-Encoding: chunked'],
      ['Upgrade: websocket', 'Connection: Upgrade', 'Transfer-Encoding: chunked'],
    ]) {
      await talk(port, [head('/raw', ...headers), chunked], 200)
    }
    expect(Math.max(...seen)).toBeLessThanOrEqual(1000)
    // The plain one is refused as it should be.
    const refused = await talk(port, [head('/raw', 'Transfer-Encoding: chunked'), chunked])
    expect(refused).toMatch(/^HTTP\/1\.1 413 /)
    expect(await talk(port, [head('/raw', 'Transfer-Encoding: chunked'), '2\r\nab\r\n0\r\n\r\n'])).toContain(
      '{"length":2}',
    )
    // A body that comes is counted in the server's message, so its request stays as well.
    expect(replaced.at(-1)).toBe(false)
  })

  test('HTTP/2 has bodies without a length, and they are counted', async () => {
    const app = await build()
    const server = serve({
      fetch: app.fetch,
      port: 0,
      hostname: '127.0.0.1',
      createServer: createHttp2Server,
    })
    await new Promise((resolve) => server.once('listening', resolve))
    const client = connectHttp2(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    close = async () => {
      client.close()
      await new Promise((resolve) => server.close(resolve))
    }
    const send = (size: number) =>
      new Promise((resolve, reject) => {
        const request = client.request({ ':method': 'POST', ':path': '/raw' })
        request.on('response', (headers) => resolve(headers[':status']))
        request.on('error', reject)
        request.resume()
        request.end(Buffer.alloc(size))
      })
    expect(await send(1000)).toBe(201)
    expect(await send(2 * MiB)).toBe(413)
  })
})

describe('a body that is not the one the length was said of', () => {
  /** As an application writes it: the headers stay those of the request. */
  const unzip = async (c: Context, next: () => Promise<void>) => {
    if (c.req.header('content-encoding') === 'gzip') {
      const body = c.req.raw.body!.pipeThrough(new DecompressionStream('gzip'))
      c.req.raw = new Request(c.req.raw, { body, duplex: 'half' } as RequestInit)
    }
    await next()
  }

  test('one that a middleware unpacks is counted, over HTTP', async () => {
    const server = await listen(await build({ middleware: [unzip] }), {
      port: 0,
      hostname: '127.0.0.1',
      signals: false,
    })
    try {
      const send = (size: number) =>
        fetch(`http://127.0.0.1:${server.port}/raw`, {
          method: 'POST',
          body: gzipSync(Buffer.alloc(size)),
          headers: { 'content-encoding': 'gzip' },
        })
      expect((await send(20 * MiB)).status).toBe(413)
      expect(await (await send(1000)).json()).toEqual({ length: 1000 })
    } finally {
      await server.close()
    }
  })

  test('one that a middleware has read already is refused by its size', async () => {
    for (const read of ['text', 'json', 'arrayBuffer', 'blob'] as const) {
      const app = await build({
        middleware: [
          async (c: Context, next: () => Promise<void>) => {
            await c.req[read]()
            await next()
          },
        ],
      })
      const send = (length: number) => app.request(post('/notes', new Blob([text(length)]).stream(), json))
      expect([read, (await send(2 * MiB)).status]).toEqual([read, 413])
      expect([read, (await send(1000)).status]).toEqual([read, 201])
    }
  })

  test('one that a middleware of the route or the controller unpacks is counted, over HTTP', async () => {
    let read = 0
    const reads = async (c: Context, next: () => Promise<void>) => {
      read = (await c.req.arrayBuffer()).byteLength
      await next()
    }
    @Controller('zip')
    @Use(unzip)
    class ZipController {
      @Post('class')
      async whole(_input: Input, c: Context) {
        return { length: (await c.req.arrayBuffer()).byteLength }
      }
      @Post('schema', note)
      @BodyLimit(100_000)
      schema({ body }: Input<typeof note>) {
        return { length: body.text.length }
      }
      @Post('next')
      @Use(reads)
      next() {
        return { length: read }
      }
      @Post('kept')
      @Use(keepRawBody)
      async kept(_input: Input, c: Context) {
        return { length: (await rawBody(c)).byteLength }
      }
      @Post('open')
      @BodyLimit(false)
      async open(_input: Input, c: Context) {
        return { length: (await c.req.arrayBuffer()).byteLength }
      }
    }
    for (const middleware of [[], [(_c: Context, next: () => Promise<void>) => next()]]) {
      const app = await build({ controllers: [ZipController], middleware })
      const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
      try {
        const send = (path: string, size: number) =>
          fetch(`http://127.0.0.1:${server.port}/zip/${path}`, {
            method: 'POST',
            body: gzipSync(text(size)),
            headers: { ...json, 'content-encoding': 'gzip' },
          })
        for (const path of ['class', 'schema', 'next']) {
          read = 0
          expect([path, (await send(path, 20 * MiB)).status]).toEqual([path, 413])
          expect(read).toBe(0)
          expect([path, (await send(path, 1000)).status]).toEqual([path, 201])
        }
        expect((await send('open', 2 * MiB)).status).toBe(201)
        expect((await send('kept', 20 * MiB)).status).toBe(413)
      } finally {
        await server.close()
      }
    }
  })

  test('one that a middleware of the app puts there is counted, whatever its headers say', async () => {
    const quiet = async (c: Context, next: () => Promise<void>) => {
      const headers = new Headers(c.req.raw.headers)
      headers.delete('content-encoding')
      // Also when it has read the packed bytes through Hono, which keeps them.
      if (c.req.query('read')) await c.req.arrayBuffer()
      const packed = c.req.query('read') ? new Blob([await c.req.arrayBuffer()]).stream() : c.req.raw.body!
      const body = packed.pipeThrough(new DecompressionStream('gzip'))
      c.req.raw = new Request(c.req.raw.url, { method: 'POST', headers, body, duplex: 'half' } as RequestInit)
      await next()
    }
    @Controller()
    class RawController {
      @Post('raw')
      async raw(_input: Input, c: Context) {
        return { length: (await c.req.raw.arrayBuffer()).byteLength }
      }
    }
    const app = await build({ controllers: [RawController], middleware: [quiet] })
    for (const path of ['/raw', '/raw?read=1']) {
      const send = (size: number) => {
        const packed = gzipSync(Buffer.alloc(size))
        const length = { 'content-length': String(packed.length), 'content-encoding': 'gzip' }
        return app.request(post(path, packed, length))
      }
      expect([path, (await send(20 * MiB)).status]).toEqual([path, 413])
      expect([path, (await send(1000)).status]).toEqual([path, 201])
    }
  })

  test('one that a step of a plugin puts there is counted, also in an app without middleware', async () => {
    const quiet = async (c: Context, next: () => Promise<void>) => {
      const headers = new Headers(c.req.raw.headers)
      headers.delete('content-encoding')
      const body = c.req.raw.body!.pipeThrough(new DecompressionStream('gzip'))
      c.req.raw = new Request(c.req.raw.url, { method: 'POST', headers, body, duplex: 'half' } as RequestInit)
      await next()
    }
    const mounted = new Hono()
      .use(bodyLimited(1000, (c) => c.text('too large', 413)))
      .post('/', async (c) => c.json({ length: (await c.req.arrayBuffer()).byteLength }))
    const app = await build({
      plugins: [{ name: 'unzip', route: () => ({ before: quiet }) }],
      mount: [{ path: 'mounted', router: mounted }],
      bodyLimit: 1000,
    })
    for (const path of ['/raw', '/mounted']) {
      const send = async (size: number) => {
        const packed = gzipSync(Buffer.alloc(size))
        const length = { 'content-length': String(packed.length), 'content-encoding': 'gzip' }
        return (await app.request(post(path, packed, length))).status
      }
      expect([path, await send(50_000)]).toEqual([path, 413])
      expect([path, await send(500)]).toEqual([path, path === '/raw' ? 201 : 200])
    }
  })

  test("Hino's own steps that put a request there again do not make it be counted twice", async () => {
    let made = 0
    class Counting extends Request {
      constructor(input: string | URL | Request, init?: RequestInit) {
        super(input, init)
        made++
      }
    }
    @Controller()
    class KeptController {
      @Post('kept', note)
      @Use(keepRawBody)
      kept({ body }: Input<typeof note>) {
        return { length: body.text.length }
      }
      @Post('plain', note)
      @Use((_c, next) => next())
      plain({ body }: Input<typeof note>) {
        return { length: body.text.length }
      }
    }
    const app = await build({
      controllers: [KeptController],
      middleware: [(_c: Context, next: () => Promise<void>) => next()],
    })
    const send = async (path: string) => {
      const request = post(path, text(10), { ...json, 'content-length': String(text(10).length) })
      made = 0
      vi.stubGlobal('Request', Counting)
      try {
        expect((await app.fetch(request)).status).toBe(201)
      } finally {
        vi.unstubAllGlobals()
      }
      return made
    }
    // The one that `rawBody()` makes, and none for a body that nobody touched.
    expect([await send('/kept'), await send('/plain')]).toEqual([1, 0])
  })
})

test('the limit counts a body that middleware of a given Hono instance has put there', async () => {
  @Controller()
  class Small {
    @Post('small')
    @BodyLimit(100)
    async small(_input: Input, c: Context) {
      return { length: (await c.req.arrayBuffer()).byteLength }
    }
  }
  for (const middleware of [[], [async (_c: Context, next: () => Promise<void>) => next()]]) {
    const hono = new Hono()
    hono.use('*', async (c, next) => {
      const size = Number(c.req.query('size'))
      c.req.raw = new Request(c.req.raw, { body: 'x'.repeat(size) })
      await next()
    })
    const app = await createApp({ controllers: [Small], hono, middleware, logger: false })
    const send = (size: number) =>
      app.request(`/small?size=${size}`, { method: 'POST', headers: { 'content-length': '2' }, body: 'ab' })
    expect((await send(5_000)).status).toBe(413)
    expect(await (await send(50)).json()).toEqual({ length: 50 })
  }
})
