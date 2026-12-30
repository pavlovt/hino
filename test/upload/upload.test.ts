import { connect } from 'node:net'
import type { Readable } from 'node:stream'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { Busboy, type BusboyInstance } from '@fastify/busboy'
import { BodyLimit, Controller, createApp, type Input, Post, UseGuards } from 'hinojs'
import { listen } from 'hinojs/node'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import { type UploadLimits, type UploadPart, uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'

type BodyInit = NonNullable<RequestInit['body']>

const KiB = 1024
const MiB = 1024 * KiB
const B = '----WebKitFormBoundaryAbC'
const FORM = { 'content-type': `multipart/form-data; boundary=${B}` }
const encoder = new TextEncoder()

const field = (name: string, value: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
const file = (name: string, filename: string, content: string, type = 'text/plain') =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\n` +
  `Content-Type: ${type}\r\n\r\n${content}\r\n`
const END = `--${B}--\r\n`

/** A body in pieces of the given sizes, over and over. */
function pieces(body: string | Uint8Array, ...sizes: number[]) {
  const bytes = typeof body === 'string' ? encoder.encode(body) : body
  let at = 0
  let turn = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close()
      const size = sizes[turn++ % sizes.length]!
      controller.enqueue(bytes.slice(at, at + size))
      at += size
    },
  })
}

const read = async (stream: ReadableStream<Uint8Array>) => new Response(stream).text()

type Handle = (parts: AsyncGenerator<UploadPart, void, undefined>, c: Context) => unknown
/** An app with one upload route, which does `handle` with the parts. */
async function build(handle: Handle, limits: Partial<UploadLimits> = {}, bodyLimit: number | false = false) {
  const state: { error?: unknown } = {}
  @Controller()
  class UploadController {
    @Post('upload')
    @BodyLimit(bodyLimit)
    async upload(_input: Input, c: Context) {
      try {
        return await handle(uploadParts(c, { maxFileSize: MiB, ...limits }), c)
      } catch (error) {
        state.error = error
        throw error
      }
    }
  }
  const app = await createApp({ controllers: [UploadController], logger: false })
  const send = (body: BodyInit | null, headers: Record<string, string> = FORM) =>
    app.request(
      new Request('http://localhost/upload', {
        method: 'POST',
        body,
        headers,
        duplex: 'half',
      } as RequestInit),
    )
  return { app, send, state }
}

/** Every part, with a file as its name, type and content. */
const collect: Handle = async (parts) => {
  const seen: unknown[] = []
  for await (const part of parts) {
    seen.push(
      part.kind === 'field'
        ? [part.name, part.value]
        : [part.name, part.filename, part.contentType, await read(part.stream)],
    )
  }
  return seen
}

describe('the parts', () => {
  const body =
    field('title', 'Plan é') +
    file('empty', 'empty.txt', '') +
    // A piece of the boundary, and line breaks, are content.
    file('doc', 'a b.txt', `one\r\n--${B.slice(0, 12)}\r\n\r\n--\r\n`) +
    file('docs', '日本.txt', 'two') +
    file('docs', 'three.txt', 'three') +
    field('after', '')
  const expected = [
    ['title', 'Plan é'],
    ['empty', 'empty.txt', 'text/plain', ''],
    ['doc', 'a b.txt', 'text/plain', `one\r\n--${B.slice(0, 12)}\r\n\r\n--\r\n`],
    ['docs', '日本.txt', 'text/plain', 'two'],
    ['docs', 'three.txt', 'text/plain', 'three'],
    ['after', ''],
  ]

  test('come in order, wherever the body is cut', async () => {
    const { send } = await build(collect)
    const whole = encoder.encode(body + END)
    expect(await (await send(whole)).json()).toEqual(expected)
    for (const size of [1, 2, 3, 7, 41, 100]) {
      expect(await (await send(pieces(whole, size))).json()).toEqual(expected)
    }
    // Each place of the last boundary, where a cut hides it best.
    for (let at = whole.length - B.length - 10; at < whole.length; at++) {
      expect(await (await send(pieces(whole, at, whole.length))).json()).toEqual(expected)
    }
  })

  test('a real form of fetch, with a file that nobody chose', async () => {
    const { send } = await build(collect)
    const form = new FormData()
    form.append('title', 'Plan')
    form.append('doc', new File(['hello'], 'plan.txt', { type: 'text/plain' }))
    const request = new Request('http://localhost', { method: 'POST', body: form })
    const type = { 'content-type': request.headers.get('content-type')! }
    expect(await (await send(request.body, type)).json()).toEqual([
      ['title', 'Plan'],
      ['doc', 'plan.txt', 'text/plain', 'hello'],
    ])
    const unchosen = file('doc', '', '', 'application/octet-stream') + field('title', 'x') + END
    expect(await (await send(unchosen)).json()).toEqual([['title', 'x']])
    // Without a name, and with content: that is a file, and in its place.
    const nameless = field('a', '1') + file('doc', '', 'x'.repeat(100 * KiB)) + field('b', '2') + END
    const parts = (await (await send(pieces(nameless, 10 * KiB))).json()) as string[][]
    expect(parts.map((part) => part.map((text) => text.slice(0, 10)))).toEqual([
      ['a', '1'],
      ['doc', '', 'text/plain', 'x'.repeat(10)],
      ['b', '2'],
    ])
    expect(parts[1]![3]!.length).toBe(100 * KiB)
  })

  test('a file name is a name, never a path', async () => {
    const { send } = await build(collect)
    const body =
      file('a', '../../etc/passwd', '1') +
      file('b', String.raw`C:\\work\\plan.txt`, '2') +
      file('c', 'folder/', '3') +
      END
    const seen = (await (await send(body)).json()) as string[][]
    expect(seen.map((part) => part[1])).toEqual(['passwd', 'plan.txt', ''])
  })

  test('a type that is no content type is application/octet-stream', async () => {
    const { send } = await build(collect)
    const types = ['image/svg+xml', 'image/é', 'image', 'a/b\tc', `a/${'b'.repeat(254)}`, 'a/b c']
    const body = types.map((type) => file('doc', 'a', '', type)).join('') + END
    const parts = (await (await send(body)).json()) as string[][]
    const other = types.slice(1).map(() => 'application/octet-stream')
    expect(parts.map((part) => part[2])).toEqual(['image/svg+xml', ...other])
  })

  test('a file that is not read, or not to its end, is skipped', async () => {
    const { send } = await build(async (parts) => {
      const names: string[] = []
      for await (const part of parts) {
        names.push(part.name)
        if (part.kind === 'file' && part.name === 'peeked') {
          const reader = part.stream.getReader()
          await reader.read()
          reader.releaseLock()
        }
        if (part.kind === 'file' && part.name === 'broken') for await (const _ of part.stream) break
      }
      return names
    })
    const large = 'x'.repeat(300 * KiB)
    const body =
      file('ignored', 'a', large) +
      file('peeked', 'b', large) +
      file('broken', 'c', large) +
      field('last', '1') +
      END
    expect(await (await send(pieces(body, 10 * KiB))).json()).toEqual(['ignored', 'peeked', 'broken', 'last'])
  })

  test('a file may be read beside the loop', async () => {
    const { send } = await build(async (parts) => {
      const reading: Promise<string>[] = []
      for await (const part of parts) if (part.kind === 'file') reading.push(read(part.stream))
      return (await Promise.all(reading)).map((content) => content.length)
    })
    const body = file('a', 'a', 'x'.repeat(200 * KiB)) + file('b', 'b', 'x'.repeat(100 * KiB)) + END
    expect(await (await send(pieces(body, 7 * KiB))).json()).toEqual([200 * KiB, 100 * KiB])
  })

  test('many small parts', async () => {
    const { send } = await build(collect, { maxFiles: 5000, maxFields: 5000 })
    const body = Array.from({ length: 5000 }, (_, i) => field(`f${i}`, `${i}`) + file(`g${i}`, 'g', `${i}`))
    const seen = (await (await send(pieces(body.join('') + END, 64 * KiB))).json()) as string[][]
    expect(seen.length).toBe(10_000)
    expect(seen.at(-1)).toEqual(['g4999', 'g', 'text/plain', '4999'])
  })

  test('the time for many parts in one chunk grows with their number, not with its square', async () => {
    const { send } = await build(
      async (parts) => {
        let count = 0
        for await (const _ of parts) count++
        return count
      },
      { maxFields: 100_000 },
    )
    const time = async (count: number) => {
      const body = encoder.encode(field('f', '1').repeat(count) + END)
      const start = performance.now()
      expect(await (await send(pieces(body, body.length))).json()).toBe(count)
      return performance.now() - start
    }
    await time(10_000)
    // Eight times the parts: about 8 times the time, and over 100 times when each part moves the rest.
    const [few, many] = [await time(10_000), await time(80_000)]
    expect(many).toBeLessThan(Math.max(few, 20) * 40)
  })
})

describe('refusals', () => {
  const large = 'x'.repeat(200 * KiB)
  test.each<[string, Partial<UploadLimits>, string, string]>([
    [
      'a file',
      { maxFileSize: 100 },
      file('doc', 'a', 'x'.repeat(101)),
      'The file in "doc" may be 100 bytes at most',
    ],
    [
      'a large file',
      { maxFileSize: 100 * KiB },
      file('doc', 'a', large),
      'The file in "doc" may be 102400 bytes at most',
    ],
    [
      'files',
      { maxFiles: 1 },
      file('a', 'a', '1') + file('b', 'b', '2'),
      'The form may have 1 files at most',
    ],
    ['fields', { maxFields: 1 }, field('a', '1') + field('b', '2'), 'The form may have 1 fields at most'],
    ['a field', { maxFieldSize: 3 }, field('a', '1234'), 'The field "a" may be 3 bytes at most'],
    [
      'parts without a name',
      { maxFiles: 1, maxFields: 1 },
      `--${B}\r\nX: y\r\n\r\n1\r\n`.repeat(3),
      'The form may have 2 parts at most',
    ],
  ])('%s over the limit is a 413 that says which', async (_what, limits, body, detail) => {
    const { send } = await build(collect, limits)
    for (const size of [1000, 1_000_000]) {
      const response = await send(pieces(body + END, size))
      expect(response.status).toBe(413)
      expect(await response.json()).toMatchObject({ detail })
    }
  })

  test('a file as large as the limit passes', async () => {
    const { send } = await build(collect, { maxFileSize: 100, maxFiles: 1 })
    expect((await send(file('doc', 'a', 'x'.repeat(100)) + END)).status).toBe(201)
  })

  test("the route's body limit holds for the whole form", async () => {
    const { send } = await build(collect, { maxFileSize: Number.POSITIVE_INFINITY }, 100 * KiB)
    const response = await send(pieces(file('doc', 'a', large) + END, 1000))
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ detail: 'The request body may be 102400 bytes at most' })
  })

  test('what is no form, or ends too early, is a 400', async () => {
    const { send } = await build(collect)
    const cut = [
      '',
      'hello',
      `--${B}`,
      `--${B}\r\nContent-Dispo`,
      file('doc', 'a', 'abc'),
      file('doc', 'a', 'abc').slice(0, -4),
      field('a', 'b'),
    ]
    for (const body of cut) {
      expect([body, (await send(body || null)).status]).toEqual([body, 400])
      if (body) expect([body, (await send(pieces(body, 3))).status]).toEqual([body, 400])
    }
    expect((await send(END, { 'content-type': 'multipart/form-data' })).status).toBe(400)
    for (const type of ['application/json', 'multipart/form-data-x', 'multipart/mixed; boundary=x']) {
      expect((await send(END, { 'content-type': type })).status).toBe(415)
    }
  })

  test('odd headers of a part do not stop the rest', async () => {
    const { send } = await build(collect)
    const part = (headers: string) => `--${B}\r\n${headers}\r\n\r\n1\r\n`
    const body =
      part('Content-Disposition: form-data; name="__proto__"') +
      part(`Content-Disposition: form-data; name="a"; filename*=UTF-8''%ZZ`) +
      part(`Content-Disposition: form-data; name="b"\r\nX-Long: ${'x'.repeat(50 * KiB)}`) +
      part('Content-Disposition: attachment; name="c"') +
      field('last', '2') +
      END
    expect(await (await send(body)).json()).toEqual([
      ['__proto__', '1'],
      ['a', '%ZZ', 'text/plain', '1'],
      ['b', '1'],
      ['last', '2'],
    ])
  })

  test('a body that was read already says so', async () => {
    const { send, state } = await build(async (parts, c) => {
      await c.req.text()
      return collect(parts, c)
    })
    expect((await send(END)).status).toBe(500)
    expect(String(state.error)).toContain('uploadParts() found the request body read already')
  })
})

describe('the end of an upload', () => {
  /** An endless file; `sent` says how much of it was asked for. */
  const endless = () => {
    const state = { sent: 0, cancelled: false }
    const body = new ReadableStream<Uint8Array>(
      {
        start: (controller) => controller.enqueue(encoder.encode(file('doc', 'a', '').slice(0, -2))),
        pull(controller) {
          state.sent += 64 * KiB
          controller.enqueue(new Uint8Array(64 * KiB))
        },
        cancel() {
          state.cancelled = true
        },
      },
      { highWaterMark: 0 },
    )
    return { state, body }
  }

  test('a limit fails the file that is being written, and closes the request', async () => {
    let aborted: unknown
    const { send } = await build(async (parts) => {
      for await (const part of parts) {
        if (part.kind === 'field') continue
        await part.stream.pipeTo(
          new WritableStream({
            abort(reason) {
              aborted = reason
            },
          }),
        )
      }
    })
    const { state, body } = endless()
    expect((await send(body)).status).toBe(413)
    expect(String(aborted)).toContain('may be 1048576 bytes at most')
    // Read and dropped for a while, so that the connection can be used again, and then broken off.
    await vi.waitFor(() => expect(state.cancelled).toBe(true), 5000)
    expect(state.sent).toBeLessThan(70 * MiB)
  })

  test('leaving the loop, or an error in it, closes the request', async () => {
    for (const leave of ['break', 'throw']) {
      const { send } = await build(async (parts) => {
        for await (const _ of parts) {
          if (leave === 'throw') throw new Error('disk full')
          break
        }
      })
      const { state, body } = endless()
      expect((await send(body)).status).toBe(leave === 'throw' ? 500 : 204)
      await vi.waitFor(() => expect(state.cancelled).toBe(true), 5000)
    }
  })

  test('a file that is not waited for says what to write', async () => {
    const { send, state } = await build(async (parts) => {
      for await (const part of parts) if (part.kind === 'file') return read(part.stream)
    })
    expect((await send(pieces(file('doc', 'a', 'x'.repeat(200 * KiB)) + END, KiB))).status).toBe(500)
    expect(String(state.error)).toContain('`return await save(part.stream)`')
  })

  afterEach(() => void vi.restoreAllMocks())

  /** A body whose pieces the test sends. */
  const byHand = () => {
    let body!: ReadableStreamDefaultController<Uint8Array>
    const held = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller
      },
    })
    return { held, body }
  }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20))
  /** Every file that the parser makes, also one that no loop is given. */
  const madeFiles = () => {
    const files: Readable[] = []
    const emit = Busboy.prototype.emit
    vi.spyOn(Busboy.prototype, 'emit').mockImplementation(function (
      this: BusboyInstance,
      ...args: unknown[]
    ) {
      if (args[0] === 'file') files.push(args[2] as Readable)
      return Reflect.apply(emit, this, args) as boolean
    } as never)
    return files
  }

  test('what arrives after the loop was left is not looked at for files', async () => {
    const files = madeFiles()
    const { held, body } = byHand()
    const { send } = await build(async (parts) => {
      for await (const _ of parts) {
        // Until the next piece of the body is waited for.
        await pause()
        return 'left'
      }
    })
    const answer = send(held)
    // A part is known to be whole once the next begins. The parser then waits for more.
    body.enqueue(encoder.encode(field('title', 'x') + field('more', 'y')))
    expect(await (await answer).text()).toBe('left')
    body.enqueue(encoder.encode(file('late', 'late.txt', 'x')))
    body.enqueue(encoder.encode(END))
    body.close()
    await pause()
    expect(files).toHaveLength(0)
  })

  test('a body that ends after the loop was left is no error', async () => {
    const { held, body } = byHand()
    const end = vi.spyOn(Busboy.prototype, 'end')
    const { send, state } = await build(async (parts) => {
      for await (const _ of parts) {
        // Until the next piece of the body is waited for.
        await pause()
        return 'left'
      }
    })
    const answer = send(held)
    body.enqueue(encoder.encode(field('title', 'x') + field('more', 'y')))
    expect(await (await answer).text()).toBe('left')
    body.close()
    await pause()
    expect(end).not.toHaveBeenCalled()
    expect(state.error).toBeUndefined()
  })

  test('a file behind a refusal, in the same piece of the body, is closed', async () => {
    const files = madeFiles()
    const { send } = await build(collect, { maxFieldSize: 2 })
    const body = field('title', 'too long') + file('doc', 'a.txt', 'x'.repeat(100)) + END
    expect((await send(body)).status).toBe(413)
    await pause()
    expect(files.map((one) => one.destroyed)).toEqual([true])
  })

  test('nothing is read ahead of a slow reader', async () => {
    let release!: () => void
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    const { state, body } = endless()
    const { send } = await build(async (parts) => {
      for await (const part of parts) {
        if (part.kind === 'field') continue
        const reader = part.stream.getReader()
        await reader.read()
        await slow
        return
      }
    })
    const answer = send(body)
    await new Promise((resolve) => setTimeout(resolve, 100))
    // What the parser's streams hold: some chunks, however long the reader waits.
    expect(state.sent).toBeLessThanOrEqual(512 * KiB)
    release()
    await answer
  })
})

test('guards and rate limits come first, and nothing of the body is read for them', async () => {
  let asked = 0
  @Controller()
  class UploadController {
    @Post('guarded')
    @UseGuards(() => false)
    guarded(_input: Input, c: Context) {
      return collect(uploadParts(c, { maxFileSize: 1 }), c)
    }

    @Post('limited')
    @RateLimit({ limit: 1, window: 60_000, key: () => 'all' })
    limited(_input: Input, c: Context) {
      return collect(uploadParts(c, { maxFileSize: 1 }), c)
    }
  }
  const app = await createApp({
    controllers: [UploadController],
    plugins: [rateLimit({ limit: 100, window: 60_000 })],
    logger: false,
  })
  const send = (path: string) => {
    asked = 0
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          asked++
          controller.enqueue(encoder.encode(END))
          controller.close()
        },
      },
      { highWaterMark: 0 },
    )
    return app.request(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        body,
        headers: FORM,
        duplex: 'half',
      } as RequestInit),
    )
  }
  expect([(await send('/guarded')).status, asked]).toEqual([403, 0])
  expect([(await send('/limited')).status, asked]).toEqual([201, 1])
  expect([(await send('/limited')).status, asked]).toEqual([429, 0])
})

describe('a file that is read in part', () => {
  const body = file('doc', 'a', 'x'.repeat(300 * KiB)) + field('after', '1') + END

  test.each(['releaseLock', 'cancel', 'break'] as const)('is skipped after %s', async (how) => {
    const { send } = await build(async (parts) => {
      const names: string[] = []
      for await (const part of parts) {
        names.push(part.name)
        if (part.kind === 'field') continue
        if (how === 'break') {
          for await (const _ of part.stream) break
          continue
        }
        const reader = part.stream.getReader()
        await reader.read()
        if (how === 'cancel') await reader.cancel()
        else reader.releaseLock()
      }
      return names
    })
    expect(await (await send(pieces(body, 16 * KiB))).json()).toEqual(['doc', 'after'])
  })

  // Why a file whose stream is locked is waited for: nothing tells a slow reader from none.
  test('a file that is read beside the loop, slowly, is waited for', async () => {
    const { send } = await build(async (parts) => {
      const saved: Promise<number>[] = []
      for await (const part of parts) {
        if (part.kind === 'field') continue
        const save = async () => {
          let length = 0
          for await (const chunk of part.stream) {
            await new Promise((resolve) => setTimeout(resolve, 5))
            length += chunk.length
          }
          return length
        }
        saved.push(save())
      }
      return Promise.all(saved)
    })
    expect(await (await send(pieces(body, 16 * KiB))).json()).toEqual([300 * KiB])
  })
})

test.each<[string, Partial<UploadLimits>]>([
  ['maxFiles', { maxFiles: -1 }],
  ['maxFiles', { maxFiles: 1.5 }],
  ['maxFiles', { maxFiles: Number.NaN }],
  ['maxFields', { maxFields: -1 }],
  ['maxFields', { maxFields: 0.5 }],
  ['maxFieldSize', { maxFieldSize: -1 }],
  ['maxFileSize', { maxFileSize: -1 }],
  ['maxFileSize', { maxFileSize: '5' as never }],
  ['maxHeaderSize', { maxHeaderSize: -1 }],
])('a %s that would limit nothing is refused: %j', async (name, limits) => {
  const { send, state } = await build(collect, limits)
  const body = file('a', 'a', '1') + file('b', 'b', '2') + field('c', '') + field('d', '') + END
  expect((await send(body)).status).toBe(500)
  expect(String(state.error)).toContain(`hino: uploadParts(): \`${name}\` is `)
})

test('no files, no fields, a part of a byte and `Infinity` are limits', async () => {
  const { send } = await build(collect, { maxFiles: 0, maxFields: Infinity, maxFileSize: 1.5 })
  expect(await (await send(field('a', 'b') + END)).json()).toEqual([['a', 'b']])
  expect((await send(file('a', 'a', '') + END)).status).toBe(413)
})

describe('over HTTP', () => {
  let close: (() => Promise<void>) | undefined
  afterEach(() => close?.())
  const start = async (handle: Handle, limits: Partial<UploadLimits>, bodyLimit: number | false = false) => {
    const built = await build(handle, limits, bodyLimit)
    const server = await listen(built.app, { port: 0, hostname: '127.0.0.1', signals: false })
    close = () => server.close()
    return { ...built, port: server.port, url: `http://127.0.0.1:${server.port}/upload` }
  }
  const post = (url: string, body: BodyInit) =>
    fetch(url, { method: 'POST', body, headers: FORM, duplex: 'half' } as RequestInit)

  test('memory stays flat while a large file goes through', async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc') as () => void
    // What is held, not what waits for the garbage collector, which a busy machine may leave for long. Twice,
    // for one collection leaves the memory of buffers to be given back in the background.
    const held = () => {
      gc()
      gc()
      return process.memoryUsage().arrayBuffers
    }
    const size = 256 * MiB
    let peak = 0
    const { url } = await start(
      async (parts) => {
        let length = 0
        for await (const part of parts) {
          if (part.kind === 'field') continue
          for await (const chunk of part.stream) {
            // A destination that is slower than the network now and then.
            if (length % (8 * MiB) < chunk.length) {
              await new Promise((resolve) => setTimeout(resolve, 1))
              peak = Math.max(peak, held())
            }
            length += chunk.length
          }
        }
        return { length }
      },
      { maxFileSize: size },
      size + MiB,
    )
    const chunk = new Uint8Array(64 * KiB).fill(13)
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(encoder.encode(file('doc', 'a', '').slice(0, -2))),
      pull(controller) {
        if (sent < size) controller.enqueue(chunk)
        else if (sent === size) controller.enqueue(encoder.encode(`\r\n${END}`))
        else controller.close()
        sent += chunk.length
      },
    })
    const before = held()
    expect(await (await post(url, body)).json()).toEqual({ length: size })
    // Far from tight; a file that is collected would be all of its 256 MiB.
    expect(peak - before).toBeLessThan(100 * MiB)
  })

  test('a client that goes away fails the file, and the server goes on', async () => {
    let ended!: (error: unknown) => void
    const over = new Promise<unknown>((resolve) => {
      ended = resolve
    })
    let arrived!: () => void
    const inFile = new Promise<void>((resolve) => {
      arrived = resolve
    })
    const { port, url } = await start(async (parts) => {
      for await (const part of parts) {
        if (part.kind === 'field') continue
        await part.stream.pipeTo(
          new WritableStream({ write: () => arrived(), abort: (reason) => ended(reason) }),
        )
      }
    }, {})
    const socket = connect(port, '127.0.0.1')
    socket.write(
      `POST /upload HTTP/1.1\r\nHost: localhost\r\nContent-Type: ${FORM['content-type']}\r\nContent-Length: 100000\r\n\r\n`,
    )
    socket.write(file('doc', 'a', 'x'.repeat(1000)).slice(0, -2))
    await inFile
    socket.destroy()
    expect(String(await over)).toContain('The upload was cut short')
    expect((await post(url, field('a', 'b') + END)).status).toBe(204)
  })

  test('a handler may answer before the end of the form', async () => {
    const { url } = await start(async (parts) => {
      for await (const part of parts) if (part.kind === 'file') return (await read(part.stream)).length
    }, {})
    const body = file('doc', 'a', 'abc') + file('more', 'b', 'x'.repeat(600 * KiB)) + END
    for (let i = 0; i < 3; i++) expect(await (await post(url, pieces(body, 32 * KiB))).json()).toBe(3)
  })

  test.each<[string, Partial<UploadLimits>, number | false, number]>([
    ['an early answer', {}, false, 201],
    ['a file over the limit', { maxFileSize: 1 }, false, 413],
    ['a body over the limit', {}, 100 * KiB, 413],
  ])('%s leaves the connection open for the next request', async (_name, limits, bodyLimit, status) => {
    const { port } = await start(
      async (parts) => {
        for await (const part of parts) {
          if (part.kind === 'file' && bodyLimit === false) return (await read(part.stream)).length
          if (part.kind === 'file') await read(part.stream)
        }
      },
      limits,
      bodyLimit,
    )
    // Not `fetch`: it closes the connection itself when an answer comes early.
    const socket = connect(port, '127.0.0.1')
    let answers = ''
    let closed = false
    socket.on('data', (chunk) => {
      answers += chunk
    })
    socket.on('close', () => {
      closed = true
    })
    const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`
    const body = file('doc', 'a', 'abc') + file('more', 'b', 'x'.repeat(600 * KiB)) + END
    const request =
      `POST /upload HTTP/1.1\r\nhost: x\r\ncontent-type: ${FORM['content-type']}\r\n` +
      `transfer-encoding: chunked\r\n\r\n${body
        .match(/.{1,32768}/gs)!
        .map(chunk)
        .join('')}0\r\n\r\n`
    const statuses = () => [...answers.matchAll(/HTTP\/1\.1 (\d+)/g)].map((match) => Number(match[1]))
    try {
      socket.write(request)
      await vi.waitFor(() => expect(statuses()).toEqual([status]), 5000)
      // The server gives a body that nobody reads half a second, and then closes the connection.
      await new Promise((done) => setTimeout(done, 700))
      expect(closed).toBe(false)
      socket.write(request)
      await vi.waitFor(() => expect(statuses()).toEqual([status, status]), 5000)
    } finally {
      socket.destroy()
    }
  })

  /** A connection that sends by hand, and what came back. */
  function raw(port: number) {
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
  const HEAD = `POST /upload HTTP/1.1\r\nhost: x\r\ncontent-type: ${FORM['content-type']}\r\ntransfer-encoding: chunked\r\n\r\n`
  const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`

  test('a form whose last bytes come late is answered after them, and the connection goes on', async () => {
    const { port } = await start(collect, {})
    const { socket, state, statuses } = raw(port)
    try {
      socket.write(HEAD + chunk(field('a', 'b') + END))
      await new Promise((done) => setTimeout(done, 700))
      expect([statuses(), state.closed]).toEqual([[], false])
      const last = '0\r\n\r\n'
      socket.write(last + HEAD + chunk(END) + last)
      await vi.waitFor(() => expect(statuses()).toEqual([201, 201]), 5000)
    } finally {
      socket.destroy()
    }
  })

  test.each<[string, Handle, number]>([
    ['after the end of the form', collect, 413],
    [
      'after an early answer',
      (parts) =>
        parts
          .next()
          .then(() => parts.return())
          .then(() => undefined),
      204,
    ],
  ])('a client that goes on sending without end, %s, is cut off', async (_name, handle, status) => {
    const { port } = await start(handle, {}, 20 * KiB)
    const { socket, state, statuses } = raw(port)
    let timer: ReturnType<typeof setInterval> | undefined
    try {
      socket.write(HEAD + chunk(field('a', 'b') + (status === 413 ? END : field('c', 'd'))))
      timer = setInterval(() => socket.write(chunk('x'.repeat(1000))), 20)
      await vi.waitFor(() => expect(state.closed).toBe(true), 5000)
      expect(statuses()).toEqual([status])
    } finally {
      clearInterval(timer)
      socket.destroy()
    }
  })

  test('a file over the limit is a 413 for a client that is still sending', async () => {
    const { url } = await start(collect, { maxFileSize: 100 * KiB })
    const response = await post(url, pieces(file('doc', 'a', 'x'.repeat(600 * KiB)) + END, 32 * KiB))
    expect(response.status).toBe(413)
  })
})
