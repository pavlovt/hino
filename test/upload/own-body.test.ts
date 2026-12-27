// `uploadParts()` on a real Node server, over both ways to the body: straight from Node's message, and
// through the request's web stream, which has to be the way wherever something else had a hand in it.
import { once } from 'node:events'
import { createServer, IncomingMessage } from 'node:http'
import { connect as connectHttp2, createServer as createHttp2Server } from 'node:http2'
import { type AddressInfo, connect } from 'node:net'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { getRequestListener } from '@hono/node-server'
import { BodyLimit, Controller, createApp, type Input, keepRawBody, Post } from 'hinojs'
import { type UploadLimits, type UploadPart, uploadParts } from 'hinojs/upload'
import type { Context, MiddlewareHandler } from 'hono'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const KiB = 1024
const MiB = 1024 * KiB
const B = '----WebKitFormBoundaryAbC'
const TYPE = `multipart/form-data; boundary=${B}`
const field = (name: string, value: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
const file = (name: string, content: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="f"\r\n` +
  `Content-Type: text/plain\r\n\r\n${content}\r\n`
const END = `--${B}--\r\n`

type Handle = (parts: AsyncGenerator<UploadPart, void, undefined>, c: Context) => unknown
interface Setup {
  limits?: Partial<UploadLimits>
  bodyLimit?: number | false
  middleware?: MiddlewareHandler[]
  /** What stands between Node and the adapter. */
  server?: (listener: (incoming: never, outgoing: never) => unknown) => ReturnType<typeof createServer>
}

const collect: Handle = async (parts) => {
  const seen: string[][] = []
  for await (const part of parts) {
    seen.push([part.name, part.kind === 'field' ? part.value : await new Response(part.stream).text()])
  }
  return seen
}

/** The server makes a web stream of the message only on the slow way. */
const toWeb = vi.spyOn(Readable, 'toWeb')
beforeEach(() => void toWeb.mockClear())
let close: (() => unknown) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function start(handle: Handle, setup: Setup = {}) {
  const state: { error?: unknown; incoming?: IncomingMessage } = {}
  @Controller()
  class UploadController {
    @Post('upload')
    @BodyLimit(setup.bodyLimit ?? 100 * MiB)
    async upload(_input: Input, c: Context) {
      state.incoming = c.env.incoming
      try {
        return await handle(uploadParts(c, { maxFileSize: 100 * MiB, ...setup.limits }), c)
      } catch (error) {
        state.error = error
        throw error
      }
    }
  }
  const { middleware = [], server: make = (listener) => createServer(listener as never) } = setup
  const app = await createApp({ controllers: [UploadController], middleware, logger: false })
  const server = make(getRequestListener(app.fetch as never) as never)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  close = () => {
    server.closeAllConnections?.()
    return new Promise((resolve) => server.close(resolve))
  }
  return { port: (server.address() as AddressInfo).port, state }
}

const head = (length: number | 'chunked', type = TYPE) =>
  `POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: ${type}\r\n` +
  `${length === 'chunked' ? 'Transfer-Encoding: chunked' : `Content-Length: ${length}`}\r\n\r\n`
const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`

function open(port: number) {
  const socket = connect(port, '127.0.0.1')
  const state = { answers: '', closed: false }
  socket.on('data', (data) => {
    state.answers += data
  })
  socket.on('error', () => {})
  socket.on('close', () => {
    state.closed = true
  })
  const statuses = () => [...state.answers.matchAll(/HTTP\/1\.1 (\d+)/g)].map((match) => Number(match[1]))
  return { socket, state, statuses }
}

const post = async (port: number, body: string) => {
  const response = await fetch(`http://127.0.0.1:${port}/upload`, {
    method: 'POST',
    body,
    headers: { 'content-type': TYPE },
  })
  return { status: response.status, body: (await response.json().catch(() => undefined)) as any }
}

/** Asking for the stream makes it, and that is enough for the slow way. */
const askForStream: MiddlewareHandler = async (c, next) => {
  void c.req.raw.body
  await next()
}

describe.each([
  ['from the message', [], false],
  ['from the web stream', [askForStream], true],
] as Array<[string, MiddlewareHandler[], boolean]>)('%s', (_way, middleware, web) => {
  const begin = (handle: Handle, setup: Setup = {}) => start(handle, { middleware, ...setup })
  const rightWay = () => expect(toWeb.mock.calls.length > 0).toBe(web)

  test('every part, whole, with and without a length, and on one connection', async () => {
    const { port } = await begin(collect, { bodyLimit: false })
    const large = Array.from({ length: 40_000 }, (_, i) => `line ${i}\n`).join('')
    const body = field('a', '1') + file('large', large) + file('empty', '') + field('b', '2') + END
    const expected = [
      ['a', '1'],
      ['large', large],
      ['empty', ''],
      ['b', '2'],
    ]
    expect(await post(port, body)).toEqual({ status: 201, body: expected })
    rightWay()
    const { socket, state, statuses } = open(port)
    for (const [round, size] of [1000, 65_536].entries()) {
      socket.write(head('chunked'))
      for (let at = 0; at < body.length; at += size) socket.write(chunk(body.slice(at, at + size)))
      socket.write('0\r\n\r\n')
      await vi.waitFor(() => expect(statuses().length).toBe(round + 1), 5000)
    }
    await vi.waitFor(() => expect(state.answers.split('"b","2"').length).toBe(3), 5000)
    expect(statuses()).toEqual([201, 201])
    expect(state.answers.split(JSON.stringify(large)).length).toBe(3)
    socket.destroy()
    rightWay()
  })

  test.each<[string, Setup, string, string]>([
    [
      'a file',
      { limits: { maxFileSize: 100 * KiB } },
      file('f', 'x'.repeat(100 * KiB + 1)),
      'The file in "f" may be 102400 bytes at most',
    ],
    [
      'files',
      { limits: { maxFiles: 1 } },
      file('a', '1') + file('b', '2'),
      'The form may have 1 files at most',
    ],
    [
      'fields',
      { limits: { maxFields: 1 } },
      field('a', '') + field('b', ''),
      'The form may have 1 fields at most',
    ],
    ['a field', { limits: { maxFieldSize: 3 } }, field('a', '1234'), 'The field "a" may be 3 bytes at most'],
    [
      'parts',
      { limits: { maxFiles: 1, maxFields: 1 } },
      `--${B}\r\nX: y\r\n\r\n1\r\n`.repeat(3),
      'The form may have 2 parts at most',
    ],
  ])('%s over the limit is a 413, and the connection goes on', async (_what, setup, parts, detail) => {
    const { port } = await begin(collect, setup)
    // More than the server's own buffers hold: the rest has to be read and dropped.
    const body = parts + field('rest', '') + file('rest', 'x'.repeat(600 * KiB)) + END
    const { socket, state, statuses } = open(port)
    socket.write(head(body.length) + body)
    await vi.waitFor(() => expect(statuses()).toEqual([413]), 5000)
    expect(state.answers).toContain(JSON.stringify(detail))
    await sleep(700)
    expect(state.closed).toBe(false)
    socket.write(head(END.length) + END)
    await vi.waitFor(() => expect(statuses()).toEqual([413, 201]), 5000)
    socket.destroy()
    rightWay()
  })

  test('a file as large as its limit, and a header over its own, pass', async () => {
    const { port } = await begin(collect, { limits: { maxFileSize: 100 * KiB, maxHeaderSize: 200 } })
    const long = `--${B}\r\nContent-Disposition: form-data; name="h"\r\nX-Long: ${'x'.repeat(5000)}\r\n\r\n1\r\n`
    const { status, body } = await post(port, file('f', 'x'.repeat(100 * KiB)) + long + END)
    expect([status, body[0][1].length, body[1]]).toEqual([201, 100 * KiB, ['h', '1']])
    rightWay()
  })

  test("the route's body limit, with a length and without", async () => {
    const { port } = await begin(collect, { bodyLimit: 100 * KiB })
    const body = file('f', 'x'.repeat(200 * KiB)) + END
    expect((await post(port, body)).status).toBe(413)
    const { socket, statuses } = open(port)
    socket.write(
      head('chunked') +
        body
          .match(/.{1,10000}/gs)!
          .map(chunk)
          .join(''),
    )
    await vi.waitFor(() => expect(statuses()).toEqual([413]), 5000)
    socket.destroy()
  })

  test('a form that ends too early is a 400', async () => {
    const { port } = await begin(collect)
    for (const body of ['', 'hello', `--${B}`, file('f', 'abc'), field('a', 'b')]) {
      expect([body, (await post(port, body)).status]).toEqual([body, 400])
    }
    rightWay()
  })

  test.each<[string, string, (socket: ReturnType<typeof connect>) => unknown]>([
    ['inside a file', file('f', 'x'.repeat(1000)).slice(0, -2), (socket) => socket.destroy()],
    ['inside a file, with a reset', file('f', 'abc').slice(0, -2), (socket) => socket.resetAndDestroy()],
    ['inside a file, having said goodbye', file('f', 'abc').slice(0, -2), (socket) => socket.end()],
    ['between two parts', file('f', 'abc') + field('a', 'b'), (socket) => socket.destroy()],
    [
      'inside the headers of a part',
      `${file('f', 'abc')}--${B}\r\nContent-Dis`,
      (socket) => socket.destroy(),
    ],
    [
      'before the end of the body, after that of the form',
      file('f', 'abc') + END,
      (socket) => socket.destroy(),
    ],
  ])('a client that leaves %s', async (_where, sent, leave) => {
    for (const length of [100_000, 'chunked'] as const) {
      let arrived = false
      const { port, state } = await begin(
        async (parts) => {
          for await (const part of parts) {
            if (part.kind === 'field') continue
            for await (const _ of part.stream) arrived = true
          }
        },
        { bodyLimit: length === 'chunked' ? false : MiB },
      )
      const { socket } = open(port)
      socket.write(head(length) + (length === 'chunked' ? chunk(sent) : sent))
      await vi.waitFor(() => expect(arrived).toBe(true), 5000)
      leave(socket)
      await vi.waitFor(() => expect(String(state.error)).toContain('The upload was cut short'), 5000)
      expect((await post(port, field('a', 'b') + END)).status).toBe(204)
      await close?.()
    }
    rightWay()
  })

  test('a client that leaves while a slow handler holds a piece', async () => {
    let first = () => {}
    const holding = new Promise<void>((resolve) => {
      first = resolve
    })
    const { port, state } = await begin(async (parts) => {
      for await (const part of parts) {
        if (part.kind === 'field') continue
        for await (const _ of part.stream) {
          first()
          await sleep(100)
        }
      }
    })
    const { socket } = open(port)
    socket.write(head(10 * MiB) + file('f', 'x'.repeat(2 * MiB)))
    await holding
    socket.destroy()
    await vi.waitFor(() => expect(String(state.error)).toContain('The upload was cut short'), 5000)
    rightWay()
  })

  test.each<[number, 'destroy' | 'resetAndDestroy', boolean]>([
    ...[10, 20 * KiB, 60 * KiB, 100 * KiB].flatMap(
      (size): Array<[number, 'destroy' | 'resetAndDestroy', boolean]> => [
        [size, 'destroy', true],
        [size, 'resetAndDestroy', true],
      ],
    ),
    // More than is read ahead. After `destroy` the system may still have all of it, so only a reset is certain.
    [8 * MiB, 'resetAndDestroy', false],
  ])('a client that sent a file of %i bytes and left (%s) before it was read', async (size, leave, whole) => {
    for (const busyAt of ['field', 'file']) {
      let length = 0
      let ended = false
      const { port, state } = await begin(async (parts) => {
        for await (const part of parts) {
          if (part.kind === busyAt) await sleep(400)
          if (part.kind === 'file') for await (const piece of part.stream) length += piece.length
        }
        ended = true
      })
      const { socket } = open(port)
      const body = field('a', '1') + file('f', 'x'.repeat(size)) + END
      socket.write(head(body.length) + body)
      await sleep(150)
      socket[leave]()
      await vi.waitFor(() => expect(ended || state.error).toBeTruthy(), 5000)
      if (whole) expect([state.error, length]).toEqual([undefined, size])
      else expect(String(state.error)).toContain('The upload was cut short')
      await close?.()
    }
    rightWay()
  })

  test('a slow handler holds the client back', async () => {
    let release = () => {}
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    const { port, state } = await begin(async (parts) => {
      let length = 0
      for await (const part of parts) {
        if (part.kind === 'field') continue
        for await (const piece of part.stream) {
          if (length === 0) await slow
          length += piece.length
        }
      }
      return length
    })
    const answer = post(port, file('f', 'x'.repeat(30 * MiB)) + END)
    await vi.waitFor(() => expect(state.incoming).toBeDefined(), 5000)
    await sleep(300)
    expect(state.incoming!.socket.bytesRead).toBeLessThan(MiB)
    release()
    expect(await answer).toEqual({ status: 201, body: 30 * MiB })
    rightWay()
  })

  test('an early answer leaves the connection open, but not for a client that never ends', async () => {
    const { port } = await begin(
      async (parts) => {
        for await (const _ of parts) break
      },
      { bodyLimit: false },
    )
    const { socket, state, statuses } = open(port)
    const body = file('f', 'x'.repeat(600 * KiB)) + END
    socket.write(head(body.length) + body)
    await vi.waitFor(() => expect(statuses()).toEqual([204]), 5000)
    await sleep(700)
    expect(state.closed).toBe(false)
    socket.write(head('chunked') + chunk(field('a', 'b') + field('c', 'd')))
    const timer = setInterval(() => socket.write(chunk('x'.repeat(1000))), 20)
    try {
      await vi.waitFor(() => expect(state.closed).toBe(true), 5000)
      expect(statuses()).toEqual([204, 204])
    } finally {
      clearInterval(timer)
      socket.destroy()
    }
    rightWay()
  })

  test('a file that is still read after the answer loses nothing', async () => {
    let done = (_length: number) => {}
    const saved = new Promise<number>((resolve) => {
      done = resolve
    })
    const { port } = await begin((parts) => {
      const save = async () => {
        let length = 0
        for await (const part of parts) {
          if (part.kind === 'field') continue
          for await (const piece of part.stream) {
            // The server begins to read the rest by itself in this time, and cuts it off after half a second.
            if (length === 0) await sleep(200)
            length += piece.length
          }
        }
        return length
      }
      save().then(done, () => done(-1))
    })
    const { socket } = open(port)
    const body = file('f', 'x'.repeat(2 * MiB)) + END
    socket.write(head(body.length) + body)
    expect(await saved).toBe(2 * MiB)
    socket.destroy()
    rightWay()
  })

  test('the request is one that was read, during the upload and after it', async () => {
    const look = async (c: Context) => {
      const { raw } = c.req
      const refused = (use: () => unknown) =>
        Promise.resolve()
          .then(use)
          .then(
            () => 'worked',
            (error) => (error as Error).name,
          )
      return [
        raw.bodyUsed,
        raw.body?.locked,
        await refused(() => raw.text()),
        await refused(() => raw.arrayBuffer()),
        await refused(() => raw.formData()),
        await refused(() => c.req.json()),
        await refused(() => raw.clone()),
        await refused(() => new Request(raw)),
        (await refused(() => uploadParts(c, { maxFileSize: 1 }).next())) === 'Error',
        new Request(raw, { body: 'new' }).headers.get('content-type') === TYPE,
      ]
    }
    const { port } = await begin(async (parts, c) => {
      const looks: unknown[] = []
      for await (const _ of parts) looks.push(await look(c))
      return [...looks, await look(c)]
    })
    const read = [true, true, ...Array(6).fill('TypeError'), true, true]
    expect((await post(port, field('a', 'b') + END)).body).toEqual([read, read])
    rightWay()
  })
})

describe('the body goes through the web stream when', () => {
  const body = field('a', '1') + file('f', 'content') + END
  const parts = [
    ['a', '1'],
    ['f', 'content'],
  ]
  const other = field('a', 'other') + END
  const replace = (make: (raw: Request) => Request): MiddlewareHandler => {
    return async (c, next) => {
      c.req.raw = make(c.req.raw)
      await next()
    }
  }
  const onMessage = (change: (incoming: IncomingMessage) => unknown): MiddlewareHandler => {
    return async (c, next) => {
      await change(c.env.incoming)
      await next()
    }
  }

  test.each<[string, MiddlewareHandler, unknown]>([
    [
      'a middleware read a clone',
      async (c, next) => {
        expect(await c.req.raw.clone().text()).toBe(body)
        await next()
      },
      parts,
    ],
    ['the raw body was kept', keepRawBody, parts],
    ['the request was made anew', replace((raw) => new Request(raw, { headers: raw.headers })), parts],
    ['the body was replaced', replace((raw) => new Request(raw, { body: other })), [['a', 'other']]],
    [
      'the request is behind a proxy with another body',
      replace(
        (raw) =>
          new Proxy(raw, {
            get(target, key) {
              if (key === 'body') return new Response(other).body
              const value = Reflect.get(target, key, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          }),
      ),
      [['a', 'other']],
    ],
    [
      'the request got a body of its own',
      async (c, next) => {
        Object.defineProperty(c.req.raw, 'body', { value: new Response(other).body })
        await next()
      },
      [['a', 'other']],
    ],
    [
      'the message is watched in `emit`',
      onMessage((incoming) => {
        const { emit } = incoming
        incoming.emit = (...args: [never]) => emit.apply(incoming, args)
      }),
      parts,
    ],
    ['somebody listens to its data', onMessage((incoming) => incoming.pause().on('data', () => {})), parts],
    ['somebody paused the message', onMessage((incoming) => incoming.pause()), parts],
    [
      'the message has a prototype of its own, as in Express',
      onMessage((incoming) => Object.setPrototypeOf(incoming, Object.create(IncomingMessage.prototype))),
      parts,
    ],
  ])('%s', async (_what, middleware, expected) => {
    // Without a limit, which would put a request of its own in the place of one that was replaced.
    const { port } = await start(collect, { middleware: [middleware], bodyLimit: false })
    expect(await post(port, body)).toEqual({ status: 201, body: expected })
    // Nobody read the message for the ones with another body.
    if (expected === parts) expect(toWeb.mock.calls.length > 0 || middleware === keepRawBody).toBe(true)
  })

  test('the handler itself asked for it, a moment before', async () => {
    const { port } = await start((parts, c) => {
      const stream = c.req.raw.body!
      const seen = collect(parts, c)
      expect(stream.locked).toBe(true)
      return seen
    })
    expect(await post(port, body)).toEqual({ status: 201, body: parts })
    expect(toWeb).toHaveBeenCalled()
  })

  test('a platform has read the body already', async () => {
    const { port } = await start(collect, {
      server: (listener) =>
        createServer(async (incoming, outgoing) => {
          const chunks: Buffer[] = []
          for await (const piece of incoming) chunks.push(piece)
          Object.assign(incoming, { rawBody: Buffer.concat(chunks) })
          listener(incoming as never, outgoing as never)
        }),
    })
    expect(await post(port, body)).toEqual({ status: 201, body: parts })
  })

  test('a body without a length is counted for the limit', async () => {
    const { port } = await start(collect, { bodyLimit: MiB })
    const { socket, state } = open(port)
    socket.write(`${head('chunked') + chunk(body)}0\r\n\r\n`)
    await vi.waitFor(() => expect(state.answers).toContain(JSON.stringify(parts)), 5000)
    socket.destroy()
    expect(toWeb).toHaveBeenCalled()
  })

  test('it comes over HTTP/2', async () => {
    const { port } = await start(collect, {
      server: (listener) => createHttp2Server(listener as never) as never,
    })
    const client = connectHttp2(`http://127.0.0.1:${port}`)
    try {
      const request = client.request({ ':method': 'POST', ':path': '/upload', 'content-type': TYPE })
      request.end(body)
      let answer = ''
      for await (const piece of request) answer += piece
      expect(JSON.parse(answer)).toEqual(parts)
      expect(toWeb).toHaveBeenCalled()
    } finally {
      client.destroy()
    }
  })

  test('it is a request of a test, also with a message beside it', async () => {
    const { port, state } = await start(collect)
    await post(port, END)
    @Controller()
    class UploadController {
      @Post('upload')
      upload(_input: Input, c: Context) {
        return collect(uploadParts(c, { maxFileSize: MiB }), c)
      }
    }
    const app = await createApp({ controllers: [UploadController], logger: false })
    const request = () =>
      new Request('http://localhost/upload', { method: 'POST', body, headers: { 'content-type': TYPE } })
    expect(await (await app.request(request())).json()).toEqual(parts)
    const env = { incoming: state.incoming }
    expect(await (await app.fetch(request(), env as never)).json()).toEqual(parts)
  })
})

test('a body that a middleware has read is still said to be read', async () => {
  const read: Array<(c: Context) => Promise<unknown>> = [
    (c) => c.req.text(),
    (c) => c.req.raw.arrayBuffer(),
    async (c) => {
      const reader = c.req.raw.body!.getReader()
      await reader.read()
      reader.releaseLock()
    },
    async (c) => {
      for await (const _ of c.env.incoming) break
    },
  ]
  for (const [index, by] of read.entries()) {
    const { port, state } = await start(collect, {
      middleware: [
        async (c, next) => {
          await by(c)
          await next()
        },
      ],
    })
    const { status } = await post(port, field('a', 'b') + END)
    // The last one took it from the message itself, which leaves no trace in the request: a form cut short.
    expect(status).toBe(index === 3 ? 400 : 500)
    if (index !== 3) expect(String(state.error)).toContain('found the request body read already')
    await close?.()
  }
})
