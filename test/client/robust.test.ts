// What the client makes of answers and arguments that are not as they should be.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ClientError, type ClientManifest, type ClientSocket, createClient } from '../../src/client/index.js'

const manifest: ClientManifest = {
  a: {
    get: { method: 'GET', path: '/a' },
    root: { method: 'GET', path: '/:id?' },
    named: { method: 'GET', path: '/x/:constructor' },
    socket: { method: 'GET', path: '/s', socket: true },
  },
}
type Method = (input?: object, options?: object) => Promise<unknown>
const make = (options: Parameters<typeof createClient>[1]) =>
  createClient(manifest, options) as unknown as Record<string, Record<string, Method>>

const stream = (chunks: string[]) => {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return make({ fetch: () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }) })
}
async function read(chunks: string[]) {
  const seen: unknown[] = []
  for await (const event of (await stream(chunks).a!.get!()) as AsyncIterable<unknown>) seen.push(event)
  return seen
}

describe('a stream', () => {
  test('whose lines end in any way, cut anywhere', async () => {
    for (const end of ['\n', '\r\n', '\r']) {
      const whole = [`id: 1${end}data: 1${end}${end}`, `data: "a${'b'.repeat(5)}"${end}${end}`].join('')
      expect(await read([whole]), JSON.stringify(end)).toEqual([1, 'abbbbb'])
      expect(await read([...whole]), JSON.stringify(end)).toEqual([1, 'abbbbb'])
    }
    expect(await read(['data: 1\n\ndata: 2'])).toEqual([1])
    expect(await read(['data: [1,\ndata: 2]\n\n'])).toEqual([[1, 2]])
  })

  test('an event in many pieces takes time in proportion to its size', async () => {
    const time = async (pieces: number) => {
      const chunks = ['data: "', ...new Array<string>(pieces).fill('x'.repeat(256)), '"\n\n']
      const start = performance.now()
      expect(((await read(chunks))[0] as string).length).toBe(pieces * 256)
      return performance.now() - start
    }
    await time(1_000)
    const [small, large] = [await time(1_000), await time(8_000)]
    // Eight times the size. Read again from its start with each piece it would be 64 times.
    expect(large / small).toBeLessThan(28)
  }, 60_000)

  test('an `error` event whose data is no object has no problem', async () => {
    for (const data of ['null', '[1]', '"text"', 'plain']) {
      const failing = read([`event: error\ndata: ${data}\n\n`])
      await expect(failing, data).rejects.toBeInstanceOf(ClientError)
      await expect(failing, data).rejects.toMatchObject({ status: 500, problem: undefined })
    }
  })
})

test('a refusal whose JSON is no object has no problem', async () => {
  for (const body of ['null', '[1]', '"text"']) {
    const client = make({
      fetch: () => new Response(body, { status: 418, headers: { 'content-type': 'application/json' } }),
    })
    await expect(client.a!.get!(), body).rejects.toMatchObject({ status: 418, problem: undefined })
  }
})

describe('a request', () => {
  const sent: Array<{ url: string; headers: Record<string, string> }> = []
  const recording = (options: Parameters<typeof createClient>[1] = {}) => {
    sent.length = 0
    return make({
      ...options,
      fetch: (url, init) => {
        sent.push({ url, headers: init.headers as Record<string, string> })
        return new Response(null, { status: 204 })
      },
    })
  }

  test('to the root goes to the root, not to the page that is open', async () => {
    const client = recording()
    await client.a!.root!()
    await client.a!.root!({ query: { q: 1 } })
    await client.a!.root!({ params: { id: 5 } })
    expect(sent.map(({ url }) => url)).toEqual(['/', '/?q=1', '/5'])
  })

  test('leaves out a cookie without a value, and keeps those of `headers`', async () => {
    const client = recording({ headers: { cookie: 'theme=dark; session=old' } })
    await client.a!.get!({ cookies: { session: 'new', gone: undefined, none: null } })
    await client.a!.get!({ cookies: { gone: undefined } })
    expect(sent.map(({ headers }) => headers.cookie)).toEqual([
      'theme=dark; session=new',
      'theme=dark; session=old',
    ])
  })

  test('takes no parameter and no route from what every object has', async () => {
    const client = recording()
    await expect(client.a!.named!({ params: {} })).rejects.toThrow('missing path parameter constructor')
    await client.a!.named!({ params: { constructor: 'given' } })
    // An instance whose class has the parameter as a getter is as good as a plain object.
    class Input {
      get id() {
        return 7
      }
    }
    await client.a!.root!({ params: new Input() })
    expect(sent.map(({ url }) => url)).toEqual(['/x/given', '/7'])
    await expect(client.a!.constructor!()).rejects.toThrow('is not a route in the manifest')
    await expect((client.constructor as unknown as Record<string, Method>).name!()).rejects.toThrow(
      'is not a route in the manifest',
    )
  })
})

describe('a socket', () => {
  const caught: unknown[] = []
  const hear = (error: unknown) => void caught.push(error)
  const others = process.listeners('uncaughtException')
  afterEach(() => {
    process.off('uncaughtException', hear)
    for (const other of others)
      if (!process.listeners('uncaughtException').includes(other)) process.on('uncaughtException', other)
  })
  /** Takes the place of the test runner, which would fail the test. */
  const catching = () => {
    caught.length = 0
    process.removeAllListeners('uncaughtException')
    process.on('uncaughtException', hear)
  }

  class Fake {
    static last: Fake
    onopen: ((event: unknown) => void) | null = null
    onmessage: ((event: unknown) => void) | null = null
    onclose: ((event: unknown) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    constructor() {
      Fake.last = this
    }
    send() {}
    close() {}
  }
  const open = (options: object = {}) =>
    make({ baseUrl: 'http://x', WebSocket: Fake, ...options }).a!.socket!() as unknown as ClientSocket
  const turn = () => new Promise((resolve) => setTimeout(resolve, 5))

  test('drops a frame that is no message of Hino, and goes on', async () => {
    const socket = open()
    await turn()
    const heard: unknown[] = []
    socket.on('x' as never, ((data: unknown) => heard.push(data)) as never)
    Fake.last.onopen?.({})
    const frames = [
      '',
      'not JSON',
      'null',
      '5',
      '"x"',
      '[]',
      '{}',
      '{"event":5}',
      new Uint8Array([1]),
      undefined,
    ]
    for (const data of frames) expect(() => Fake.last.onmessage?.({ data }), String(data)).not.toThrow()
    Fake.last.onmessage?.({ data: '{"event":"x","data":1}' })
    expect(heard).toEqual([1])
    expect(socket.state).toBe('open')
    socket.close()
  })

  test('ends though a listener throws, tells the others, and the error is not lost', async () => {
    catching()
    const socket = open({ headers: { authorization: 'Basic abc' } })
    const told: string[] = []
    socket.on('error', () => {
      throw new Error('in a listener')
    })
    socket.on('error', () => told.push('error'))
    socket.on('close', ({ code }) => told.push(`close ${code}`))
    await vi.waitFor(() => expect(socket.state).toBe('closed'))
    await turn()
    expect(told).toEqual(['error', 'close 4400'])
    expect(caught).toMatchObject([{ message: 'in a listener' }])
  })
})

test('an optional path parameter behind one that is left out is refused, and not sent as the first', async () => {
  const paths: string[] = []
  const send = async (path: string, params?: object) => {
    const client = createClient(
      { a: { get: { method: 'GET', path } } },
      {
        fetch: (url) => {
          paths.push(String(url))
          return new Response('')
        },
      },
    ) as unknown as Record<string, Record<string, Method>>
    await client.a!.get!({ params })
    return paths.pop()
  }
  const two = '/items/:a?/:b{[0-9]+}?'
  expect(await send(two)).toBe('/items')
  expect(await send(two, { a: 1 })).toBe('/items/1')
  expect(await send(two, { a: 1, b: 42 })).toBe('/items/1/42')
  await expect(send(two, { b: 42 })).rejects.toThrow(/"b".*needs "a"/)
  await expect(send(two, { a: null, b: 42 })).rejects.toThrow(/"b".*needs "a"/)
  // The text between the two goes with the first, or it would be taken for it.
  expect(await send('/items/:a?/x/:b?')).toBe('/items')
  expect(await send('/items/:a?/x/:b?', { a: 1 })).toBe('/items/1/x')
  // Hono reads a `?` only when the path ends with one.
  await expect(send('/items/:a?/x')).rejects.toThrow(/missing path parameter a/)
  expect(paths).toEqual([])
})
