// What the body limit protects a real server from, whichever way the body is read: over HTTP/1
// with `Transfer-Encoding: chunked` and over HTTP/2 without a length. The in-process half is in
// body-limit.test.ts.

import { once } from 'node:events'
import { connect as connectHttp2, createServer as createHttp2Server } from 'node:http2'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { serve } from '@hono/node-server'
import { BodyLimit, Controller, createApp, type Input, keepRawBody, Post, rawBody, Use } from 'hinojs'
import { uploadParts } from 'hinojs/upload'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { afterEach, describe, expect, test } from 'vitest'
import { z } from 'zod'

const MiB = 1024 * 1024
const LIMIT = 1000
const FORM = 'application/x-www-form-urlencoded'
const small = `a=${'x'.repeat(98)}`
const large = `a=${'x'.repeat(4998)}`

/** Every way to read a body, and how long it was. */
const reads: Record<string, (c: Context) => Promise<number>> = {
  text: async (c) => (await c.req.text()).length,
  json: async (c) => JSON.stringify(await c.req.json()).length,
  arrayBuffer: async (c) => (await c.req.arrayBuffer()).byteLength,
  blob: async (c) => (await c.req.blob()).size,
  formData: async (c) => ((await c.req.formData()).get('a') as string).length + 2,
  parseBody: async (c) => ((await c.req.parseBody()).a as string).length + 2,
  rawBody: async (c) => (await rawBody(c)).length,
  'raw text': async (c) => (await c.req.raw.text()).length,
  'raw arrayBuffer': async (c) => (await c.req.raw.arrayBuffer()).byteLength,
  'raw blob': async (c) => (await c.req.raw.blob()).size,
  'raw bytes': async (c) => (await (c.req.raw as unknown as Response).bytes()).length,
  'raw stream': async (c) => {
    let length = 0
    for await (const chunk of c.req.raw.body as unknown as AsyncIterable<Uint8Array>) length += chunk.length
    return length
  },
  clone: async (c) => (await c.req.raw.clone().text()).length,
  'clone and the request': async (c) => {
    const [copy, own] = await Promise.all([c.req.raw.clone().text(), c.req.raw.text()])
    return Math.max(copy.length, own.length)
  },
  'a request made of it': async (c) =>
    (await new Request(c.req.raw, { headers: { 'x-new': '1' } }).text()).length,
}
/** The body in the shape that this way to read it needs. */
const bodyFor = (way: string, body: string) => (way === 'json' ? JSON.stringify(body.slice(2)) : body)

const readIt = (c: Context) => reads[c.req.query('way')!]!(c)
const seen: number[] = []
const note = { body: z.object({ text: z.string() }) }

@Controller()
class ReadController {
  @Post('read')
  @BodyLimit(LIMIT)
  async read(_input: Input, c: Context) {
    const length = await readIt(c)
    seen.push(length)
    return { length }
  }

  @Post('schema', note)
  @BodyLimit(LIMIT)
  schema({ body }: Input<typeof note>) {
    return { length: body.text.length }
  }

  @Post('kept')
  @BodyLimit(LIMIT)
  @Use(keepRawBody)
  async kept(_input: Input, c: Context) {
    return { length: (await rawBody(c)).length, again: (await c.req.raw.text()).length }
  }

  @Post('wide')
  @BodyLimit(3 * MiB)
  async wide(_input: Input, c: Context) {
    return { length: await reads['raw stream']!(c) }
  }

  @Post('open')
  @BodyLimit(false)
  async open(_input: Input, c: Context) {
    return { length: (await c.req.arrayBuffer()).byteLength }
  }

  @Post('default')
  async standard(_input: Input, c: Context) {
    return { length: (await c.req.arrayBuffer()).byteLength }
  }

  @Post('unread')
  @BodyLimit(LIMIT)
  unread() {
    return { ok: true }
  }

  @Post('fails')
  @BodyLimit(LIMIT)
  fails() {
    throw new Error('of its own')
  }

  /** Answers what it has after each piece, while the client still sends. */
  @Post('echo')
  @BodyLimit(LIMIT)
  echo(_input: Input, c: Context) {
    return new Response(c.req.raw.body)
  }

  @Post('upload')
  @BodyLimit(2 * MiB)
  async upload(_input: Input, c: Context) {
    const sizes: number[] = []
    for await (const part of uploadParts(c, { maxFileSize: Number.POSITIVE_INFINITY })) {
      if (part.kind !== 'file') continue
      let size = 0
      for await (const chunk of part.stream) size += (chunk as Uint8Array).length
      sizes.push(size)
    }
    return { sizes }
  }
}

let close: (() => unknown) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
  seen.length = 0
})

const build = (options = {}) => createApp({ controllers: [ReadController], logger: false, ...options })

async function start(app: { fetch: unknown }): Promise<number> {
  const server = serve({ fetch: app.fetch as Hono['fetch'], port: 0, hostname: '127.0.0.1' })
  if (!server.listening) await once(server, 'listening')
  close = () => {
    ;(server as unknown as { closeAllConnections(): void }).closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  }
  return (server.address() as AddressInfo).port
}

const head = (path: string, ...headers: string[]) =>
  [`POST ${path} HTTP/1.1`, 'Host: localhost', ...headers, '', ''].join('\r\n')
const CHUNKED = 'Transfer-Encoding: chunked'
const chunk = (body: string | Uint8Array) =>
  Buffer.concat([Buffer.from(`${body.length.toString(16)}\r\n`), Buffer.from(body), Buffer.from('\r\n')])
const END = '0\r\n\r\n'

/** A connection of its own, and all that came back over it. */
async function open(port: number) {
  const socket: Socket = connect(port, '127.0.0.1')
  const state = { answer: '', closed: false }
  socket.on('data', (data) => {
    state.answer += data.toString('latin1')
  })
  socket.on('error', () => {})
  socket.on('close', () => {
    state.closed = true
  })
  await once(socket, 'connect')
  return { socket, state }
}
async function until(check: () => boolean, ms = 3000): Promise<void> {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await sleep(5)
}
/** Sends a body in pieces of 700 bytes, without its length, and gives the status and what was answered. */
async function send(port: number, path: string, body: string, type = FORM) {
  const { socket, state } = await open(port)
  socket.write(head(path, `Content-Type: ${type}`, CHUNKED))
  for (let at = 0; at < body.length; at += 700) {
    socket.write(chunk(body.slice(at, at + 700)))
    await sleep(1)
  }
  socket.write(END)
  await until(() => state.closed || /\r\n\r\n.*\}$/s.test(state.answer))
  socket.destroy()
  const [, status] = /^HTTP\/1\.1 (\d+)/.exec(state.answer) ?? []
  const length = /"length":(\d+)/.exec(state.answer)?.[1]
  return { status: Number(status), length: length && Number(length) }
}

describe('a body without a length, over HTTP/1', () => {
  test.each(Object.keys(reads))('%s: counted for a handler', async (way) => {
    const port = await start(await build())
    const path = `/read?way=${encodeURIComponent(way)}`
    expect(await send(port, path, bodyFor(way, small))).toEqual({ status: 201, length: 100 })
    expect((await send(port, path, bodyFor(way, large))).status).toBe(413)
    expect(seen).toEqual([100])
  })

  test.each(Object.keys(reads))("%s: counted for the route's own middleware", async (way) => {
    const read: number[] = []
    const first: MiddlewareHandler = async (c, next) => {
      read.push(await readIt(c))
      await next()
    }
    @Controller()
    class MiddlewareController {
      @Post('behind')
      @BodyLimit(LIMIT)
      @Use(first)
      behind() {
        return { length: read.at(-1) }
      }
    }
    const port = await start(await build({ controllers: [MiddlewareController] }))
    const path = `/behind?way=${encodeURIComponent(way)}`
    expect(await send(port, path, bodyFor(way, small))).toEqual({ status: 201, length: 100 })
    expect((await send(port, path, bodyFor(way, large))).status).toBe(413)
    expect(read).toEqual([100])
  })

  test.each(['text', 'json', 'arrayBuffer', 'rawBody', 'clone'])(
    '%s: read by middleware of the app, in front of the limit',
    async (way) => {
      const first: MiddlewareHandler = async (c, next) => {
        await readIt(c)
        await next()
      }
      const port = await start(await build({ middleware: [first] }))
      const again = way === 'clone' ? 'text' : way
      const path = (then: string) => `/read?way=${encodeURIComponent(then)}`
      expect((await send(port, path(again), bodyFor(way, small))).status).toBe(201)
      expect((await send(port, path(again), bodyFor(way, large))).status).toBe(413)
      expect(seen).toEqual([100])
    },
  )

  test('a body schema and a kept body are counted, and the kept one can be read again', async () => {
    const port = await start(await build())
    const text = (length: number) => JSON.stringify({ text: 'x'.repeat(length) })
    expect(await send(port, '/schema', text(100), 'application/json')).toEqual({ status: 201, length: 100 })
    expect((await send(port, '/schema', text(5000), 'application/json')).status).toBe(413)
    expect(await send(port, '/kept', small)).toEqual({ status: 201, length: 100 })
    expect((await send(port, '/kept', large)).status).toBe(413)
  })

  test('the limit is to the byte, and each route has its own', async () => {
    const port = await start(await build())
    expect((await send(port, '/read?way=text', 'x'.repeat(LIMIT))).status).toBe(201)
    expect((await send(port, '/read?way=text', 'x'.repeat(LIMIT + 1))).status).toBe(413)
    expect((await send(port, '/open', large)).length).toBe(5000)
    expect((await send(port, '/default', large)).length).toBe(5000)
    await close!()
    const other = await start(await build({ bodyLimit: 2000 }))
    expect((await send(other, '/default', large)).status).toBe(413)
    expect((await send(other, '/default', 'x'.repeat(2000))).status).toBe(201)
  })

  test('Transfer-Encoding wins over a length, and a length is no more than it says', async () => {
    const port = await start(await build())
    for (const [headers, body] of [
      [
        ['Content-Length: 5', CHUNKED],
        [chunk(large), END],
      ],
      [
        [CHUNKED, 'Content-Length: 5'],
        [chunk(large), END],
      ],
      [['Content-Length: 50'], [large]],
    ] as const) {
      const { socket, state } = await open(port)
      socket.write(head('/read?way=text', ...headers))
      for (const part of body) socket.write(part)
      await sleep(80)
      socket.destroy()
      // Refused by the server, or by the limit, or cut to what was said.
      expect(state.answer).toMatch(/^HTTP\/1\.1 (400|413) |"length":50\}/)
    }
    expect(seen.every((length) => length <= 50)).toBe(true)
    // More is said than ever comes: the handler waits, and has nothing when the client goes.
    const { socket, state } = await open(port)
    socket.write(`${head('/read?way=text', 'Content-Length: 900')}abc`)
    await sleep(50)
    expect(state.answer).toBe('')
    socket.destroy()
    await sleep(30)
    expect(seen).toEqual([50])
  })

  test('a packed body is counted as it was sent', async () => {
    const port = await start(await build())
    const { socket, state } = await open(port)
    const packed = gzipSync(large)
    socket.write(head('/read?way=arrayBuffer', 'Content-Encoding: gzip', CHUNKED, 'Connection: close'))
    socket.write(Buffer.concat([chunk(packed), Buffer.from(END)]))
    await until(() => state.closed)
    expect(state.answer).toContain(`"length":${packed.length}`)
  })

  test('the 413 comes while the client still sends, and the connection stays', async () => {
    const port = await start(await build())
    for (const way of ['text', 'raw stream', 'formData']) {
      const { socket, state } = await open(port)
      socket.write(head(`/read?way=${encodeURIComponent(way)}`, `Content-Type: ${FORM}`, CHUNKED))
      socket.write(chunk(large))
      await until(() => state.answer.includes('HTTP/1.1'))
      expect(state.answer).toMatch(/^HTTP\/1\.1 413 /)
      state.answer = ''
      // The rest of the body is read and dropped, and the next request is answered.
      socket.write(Buffer.concat([chunk(large), Buffer.from(END)]))
      socket.write(`${head('/read?way=text', 'Content-Length: 2')}ab`)
      await until(() => state.answer.includes('"length"'))
      expect(state.answer).toContain('{"length":2}')
      socket.destroy()
    }
  })

  test('a body that nobody reads is no error, and the connection stays', async () => {
    const port = await start(await build())
    for (const [path, status] of [
      ['/unread', 201],
      ['/fails', 500],
    ] as const) {
      const { socket, state } = await open(port)
      socket.write(Buffer.concat([Buffer.from(head(path, CHUNKED)), chunk(large), Buffer.from(END)]))
      await until(() => state.answer.includes('HTTP/1.1'))
      expect(state.answer).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `))
      await sleep(30)
      state.answer = ''
      socket.write(`${head('/read?way=text', 'Content-Length: 2')}ab`)
      await until(() => state.answer.includes('"length"'))
      expect(state.answer).toContain('{"length":2}')
      socket.destroy()
    }
  })

  test('one connection takes any number of bodies over the limit, read or not', async () => {
    const pass: MiddlewareHandler = (_c, next) => next()
    for (const middleware of [[], [pass]]) {
      const port = await start(await build({ middleware }))
      for (const path of [
        '/unread',
        '/fails',
        '/read?way=text',
        '/read?way=raw%20stream',
        '/read?way=clone',
      ]) {
        const { socket, state } = await open(port)
        let answers = 0
        for (const size of [100, 5000, 70_000, 5000, 200_000, 100]) {
          socket.write(
            Buffer.concat([Buffer.from(head(path, CHUNKED)), chunk('x'.repeat(size)), Buffer.from(END)]),
          )
          answers++
          await until(() => state.closed || state.answer.split('HTTP/1.1 ').length > answers)
          await sleep(20)
        }
        // Longer than a server waits for the rest of a body.
        await sleep(600)
        expect([path, state.closed]).toEqual([path, false])
        const [good, over] = path === '/unread' ? [201, 201] : path === '/fails' ? [500, 500] : [201, 413]
        const statuses = [...state.answer.matchAll(/HTTP\/1\.1 (\d+)/g)].map((match) => Number(match[1]))
        expect([path, statuses]).toEqual([path, [good, over, over, over, over, good]])
        socket.destroy()
      }
      await close!()
    }
  }, 30_000)

  test('what reads the message of the server by itself gets no more than one piece over the limit', async () => {
    const got: number[] = []
    let ended = 0
    const count = (piece: Uint8Array) => got.push(piece.length)
    @Controller()
    class MessageController {
      @Post('for-await')
      @BodyLimit(LIMIT)
      async iterate(_input: Input, c: Context) {
        for await (const piece of (c.env as { incoming: AsyncIterable<Uint8Array> }).incoming) count(piece)
        ended++
        return { length: 1 }
      }

      @Post('read')
      @BodyLimit(LIMIT)
      async read(_input: Input, c: Context) {
        const { incoming } = c.env as { incoming: NodeJS.ReadableStream }
        await new Promise<void>((resolve, reject) => {
          incoming.on('readable', () => {
            for (let piece = incoming.read(); piece; piece = incoming.read())
              count(piece as unknown as Buffer)
          })
          incoming.on('end', resolve)
          incoming.on('close', () => reject(new Error('closed')))
        })
        ended++
        return { length: 1 }
      }
    }
    const port = await start(await build({ controllers: [MessageController] }))
    for (const path of ['/for-await', '/read']) {
      got.length = 0
      expect(await send(port, path, small)).toEqual({ status: 201, length: 1 })
      expect(got).toEqual([100])
      got.length = ended = 0
      const { socket, state } = await open(port)
      socket.write(head(path, CHUNKED))
      for (let sent = 0; sent < 20 && !state.closed; sent++) {
        socket.write(chunk('x'.repeat(700)))
        await sleep(10)
      }
      socket.write(END)
      await until(() => state.closed)
      expect([path, state.closed, ended]).toEqual([path, true, 0])
      expect(state.answer).not.toContain(' 201 ')
      expect(got.reduce((sum, length) => sum + length, 0)).toBeLessThanOrEqual(LIMIT + 700)
    }
  })

  test('a client that never ends a body nobody reads is cut off soon', async () => {
    const port = await start(await build())
    const { socket, state } = await open(port)
    socket.write(Buffer.concat([Buffer.from(head('/unread', CHUNKED)), chunk(large)]))
    const more = setInterval(() => socket.write(chunk('x'.repeat(100))), 20)
    await until(() => state.closed)
    clearInterval(more)
    expect(state.answer).toMatch(/^HTTP\/1\.1 201 /)
    expect(state.closed).toBe(true)
  })

  test('a handler can stream: each piece arrives before the next is sent', async () => {
    const port = await start(await build())
    const { socket, state } = await open(port)
    socket.write(head('/echo', CHUNKED))
    for (const piece of ['one', 'two', 'three']) {
      socket.write(chunk(piece))
      await until(() => state.answer.includes(piece))
      expect(state.answer).toContain(piece)
    }
    // Over the limit the answer, which has begun, is broken off.
    socket.write(chunk('y'.repeat(2000)))
    await until(() => state.closed)
    expect(state.answer).not.toContain('yy')
    expect(state.answer.endsWith(END)).toBe(false)
  })

  test('a client that goes in the middle, or right after a body over the limit, gives no body', async () => {
    const port = await start(await build())
    for (const way of ['text', 'raw stream', 'clone']) {
      const path = `/read?way=${encodeURIComponent(way)}`
      const { socket } = await open(port)
      socket.write(Buffer.concat([Buffer.from(head(path, CHUNKED)), chunk('x'.repeat(100))]))
      await sleep(20)
      socket.destroy()
      const other = await open(port)
      other.socket.end(Buffer.concat([Buffer.from(head(path, CHUNKED)), chunk(large), Buffer.from(END)]))
      other.socket.destroySoon()
    }
    await sleep(100)
    expect(seen).toEqual([])
    expect((await send(port, '/read?way=text', small)).status).toBe(201)
  })

  test('a body over the limit that is asked for after the client has gone is not given', async () => {
    let ready = () => {}
    const gone = new Promise<void>((resolve) => {
      ready = resolve
    })
    const lengths: number[] = []
    const errors: unknown[] = []
    @Controller()
    class LateController {
      @Post('late')
      @BodyLimit(LIMIT)
      async late(_input: Input, c: Context) {
        await gone
        await c.req.text().then(
          (text) => lengths.push(text.length),
          (error) => errors.push(error),
        )
      }
    }
    const port = await start(await build({ controllers: [LateController] }))
    const { socket } = await open(port)
    socket.write(Buffer.concat([Buffer.from(head('/late', CHUNKED)), chunk(large), Buffer.from(END)]))
    await sleep(40)
    socket.resetAndDestroy()
    await sleep(40)
    ready()
    await until(() => lengths.length + errors.length > 0)
    expect(lengths).toEqual([])
    expect(errors).toHaveLength(1)
  })

  test('uploads are streamed, and counted as a whole', async () => {
    const port = await start(await build())
    const upload = (size: number) => {
      const form = new FormData()
      form.append('file', new File(['x'.repeat(size)], 'a.txt'))
      const { body, headers } = new Response(form)
      const init = { method: 'POST', body, headers, duplex: 'half' } as RequestInit
      return fetch(`http://127.0.0.1:${port}/upload`, init)
    }
    expect(await (await upload(MiB)).json()).toEqual({ sizes: [MiB] })
    expect((await upload(3 * MiB)).status).toBe(413)
  })

  test('nothing over the limit is held in memory', async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc') as () => void
    // Twice: one collection leaves the memory of buffers to be given back in the background, and until it
    // is, `arrayBuffers` still counts them. On a busy machine that can be all that was sent.
    const collect = () => {
      gc()
      gc()
    }
    const port = await start(await build())
    const piece = chunk(Buffer.alloc(64 * 1024, 120))
    const count = 640 // 40 MiB
    for (const path of ['/default', '/wide', '/unread']) {
      const { socket, state } = await open(port)
      collect()
      const before = process.memoryUsage().arrayBuffers
      let most = 0
      socket.write(head(path, 'Content-Type: text/plain', CHUNKED))
      for (let sent = 0; sent < count && !state.closed; sent++) {
        // `once()` rejects when the socket fails, and the server may end a connection that still sends: that
        // is what is tested, and no fault. The answer below says how it ended.
        if (!socket.write(piece)) await Promise.race([once(socket, 'drain').catch(() => {}), sleep(200)])
        if (sent % 64 !== 63) continue
        collect()
        most = Math.max(most, process.memoryUsage().arrayBuffers - before)
      }
      await until(() => state.answer !== '')
      expect(state.answer).toMatch(path === '/unread' ? /^HTTP\/1\.1 201 / : /^HTTP\/1\.1 413 /)
      expect(most).toBeLessThan(12 * MiB)
      socket.destroy()
    }
  }, 20_000)

  test('a server of its own: the app under another Hono, that has looked at the body before', async () => {
    const app = await build()
    const outer = new Hono()
    outer.use(async (c, next) => {
      const how = c.req.query('look')
      // Asked for, so that a first piece waits in the stream, but read by nobody.
      if (how === 'body') void c.req.raw.body
      if (how === 'copy') void c.req.raw.clone().text()
      if (how) await sleep(20)
      await next()
    })
    outer.all('*', (c) => app.fetch(c.req.raw, c.env as object))
    const port = await start(outer)
    for (const look of ['', '&look=body', '&look=copy']) {
      for (const way of ['text', 'raw stream', 'clone']) {
        const path = `/read?way=${encodeURIComponent(way)}${look}`
        expect([path, await send(port, path, small)]).toEqual([path, { status: 201, length: 100 }])
        expect([path, (await send(port, path, large)).status]).toEqual([path, 413])
      }
    }
    expect(Math.max(...seen)).toBe(100)
  })
})

/** Middleware that takes the first piece of the body, and leaves the rest to whoever is next. */
const takeOne: MiddlewareHandler = async (c, next) => {
  const reader = c.req.raw.body!.getReader()
  await reader.read()
  reader.releaseLock()
  await next()
}

describe('what is left of a body of which middleware has read a piece', () => {
  test('is counted, over HTTP', async () => {
    const port = await start(await build({ middleware: [takeOne] }))
    const path = '/read?way=raw%20stream'
    expect((await send(port, path, 'x'.repeat(1200))).status).toBe(201)
    expect((await send(port, path, 'x'.repeat(10_000))).status).toBe(413)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBeLessThanOrEqual(LIMIT)
  })

  test('is counted, in-process, and does not pass for a whole body', async () => {
    const app = await build({ middleware: [takeOne] })
    const ask = async (way: string, pieces: number) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let piece = 0; piece < pieces; piece++) controller.enqueue(new Uint8Array(100))
          controller.close()
        },
      })
      const init = { method: 'POST', body, duplex: 'half' } as RequestInit
      const response = await app.request(`/read?way=${encodeURIComponent(way)}`, init)
      return [response.status, ((await response.json()) as { length?: number }).length]
    }
    expect(await ask('raw stream', 11)).toEqual([201, 1000])
    expect((await ask('raw stream', 12))[0]).toBe(413)
    // As before: a body that was begun is no body for these.
    for (const way of ['text', 'raw text', 'rawBody', 'clone']) {
      expect([way, (await ask(way, 3))[0]]).toEqual([way, 500])
    }
  })

  test('a body that was read whole, by itself, is not an empty one', async () => {
    const all: MiddlewareHandler = async (c, next) => {
      await c.req.raw.text()
      await next()
    }
    const app = await build({ middleware: [all] })
    const port = await start(app)
    expect((await send(port, '/read?way=text', small)).status).toBe(500)
    const init = { method: 'POST', body: small }
    expect((await app.request('/read?way=text', init)).status).toBe(500)
    expect((await app.request('/read?way=rawBody', init)).status).toBe(500)
  })
})

test('a body without a length, over HTTP/2: counted whichever way it is read', async () => {
  const app = await build()
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1', createServer: createHttp2Server })
  if (!server.listening) await once(server, 'listening')
  const client = connectHttp2(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  close = async () => {
    client.close()
    await new Promise((resolve) => server.close(resolve))
  }
  const request = async (path: string, body: string | Buffer, type = FORM) => {
    const stream = client.request({ ':method': 'POST', ':path': path, 'content-type': type })
    stream.on('error', () => {})
    let status = 0
    stream.on('response', (headers) => {
      status = Number(headers[':status'])
    })
    stream.resume()
    stream.end(body)
    await until(() => status !== 0)
    return status
  }
  for (const way of Object.keys(reads)) {
    const path = `/read?way=${encodeURIComponent(way)}`
    expect([way, await request(path, bodyFor(way, small))]).toEqual([way, 201])
    expect([way, await request(path, bodyFor(way, large))]).toEqual([way, 413])
  }
  expect(await request('/default', Buffer.alloc(5 * MiB))).toBe(413)
  expect(await request('/unread', large)).toBe(201)
  // The connection is as good as before.
  expect(await request('/read?way=text', small)).toBe(201)
  expect(Math.max(...seen)).toBe(100)
})
