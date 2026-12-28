// The Worker's side of `socketObjects` that needs no workerd. The rest is in sockets.workers.ts.
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { background, invocation } from '../../src/background.js'
import { type CreateWorkerOptions, createWorker, type WorkerContext } from '../../src/cloudflare/index.js'
import { socketObject } from '../../src/cloudflare/objects.js'
import { wireOf } from '../../src/cloudflare/socket-object.js'
import { memoryTransport } from '../../src/events/index.js'
import { Controller, ForbiddenException, Get, type Input, inject } from '../../src/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'
import { Socket, Sockets, type SocketsOptions, sockets } from '../../src/ws/index.js'

// Only workerd has it.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}))

const chat = {
  send: { said: { '~standard': { version: 1, vendor: 't', validate: (value: unknown) => ({ value }) } } },
} as const

/** What `invocation()` was while the method ran. */
const invocations: unknown[] = []

@Controller()
class Chat {
  private sockets = inject(Sockets)

  @Socket('chat', chat as never)
  open(_input: Input) {
    invocations.push(invocation())
    void background(Promise.resolve())
    throw new ForbiddenException('Not today')
  }

  @Get('send')
  async send() {
    const room = (this.sockets.of as any)(Chat, 'open').room('lobby')
    const sent = await Promise.allSettled([room.send('said', 1), room.send('said', 2)])
    return sent.map(({ status }) => status)
  }

  @Get('sign-out')
  async signOut() {
    await this.sockets.disconnect('ada')
    return {}
  }
}

const env = {} as Cloudflare.Env
const context = (): WorkerContext & { work: Promise<unknown>[] } => {
  const work: Promise<unknown>[] = []
  return { work, waitUntil: (promise) => void work.push(promise) }
}

/** A binding whose objects note what is asked of them, or do what `act` does. */
function binding(act: (method: string) => unknown = () => {}) {
  const calls: unknown[][] = []
  let stubs = 0
  const getByName = (name: string) => {
    const stub = ++stubs
    const call =
      (method: string) =>
      async (...args: unknown[]) => {
        calls.push([stub, name, method, ...args])
        return act(method)
      }
    return { fetch: call('fetch'), roomSend: call('roomSend'), callerDisconnect: call('callerDisconnect') }
  }
  return { calls, getByName }
}

const lines: string[] = []
const note = (message: string) => void lines.push(message)
const options = (more: Partial<CreateWorkerOptions>, of: SocketsOptions = {}): CreateWorkerOptions => ({
  controllers: [Chat],
  plugins: [sockets({ caller: () => 'ada', ...of })],
  logger: { debug() {}, info() {}, warn: note, error: note },
  ...more,
})
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://app.test${path}`, { headers })

describe('socketObjects', () => {
  it('stops the boot without it, or without its binding', async () => {
    await expect(createWorker(options({})).fetch(get('/send'), env, context())).rejects.toThrow(
      /@Socket\) at: \/chat.*socketObjects/,
    )
    const unbound = createWorker(options({ socketObjects: undefined }))
    await expect(unbound.fetch(get('/send'), env, context())).rejects.toThrow('got undefined')
  })

  it('refuses a transport', async () => {
    const worker = createWorker(options({ socketObjects: binding() }, { transport: memoryTransport() }))
    await expect(worker.fetch(get('/send'), env, context())).rejects.toThrow(/sockets\(\{ transport \}\)/)
  })

  it('sends over one stub in a request, so in order, and tells waitUntil', async () => {
    const objects = binding()
    const worker = createWorker(options({ socketObjects: objects }))
    const ctx = context()
    expect(await (await worker.fetch(get('/send'), env, ctx)).json()).toEqual(['fulfilled', 'fulfilled'])
    await worker.fetch(get('/send'), env, context())
    const frame = (data: number) => JSON.stringify({ event: 'said', data })
    expect(objects.calls).toEqual(
      [
        [1, 1],
        [1, 2],
        [2, 1],
        [2, 2],
      ].map(([stub, data]) => [stub, 'main', 'roomSend', '/chat', 'lobby', [], frame(data!)]),
    )
    // The boot, the answer, and the two messages.
    expect(ctx.work).toHaveLength(4)
  })

  it('rejects and logs a message that did not arrive, and does not send it twice', async () => {
    const objects = binding(() => {
      throw Object.assign(new Error('Reset'), { retryable: true })
    })
    const worker = createWorker(options({ socketObjects: objects }))
    lines.length = 0
    expect(await (await worker.fetch(get('/send'), env, context())).json()).toEqual(['rejected', 'rejected'])
    expect(objects.calls).toHaveLength(2)
    expect(lines).toEqual(Array(2).fill('A message did not reach the sockets'))
  })

  it('asks again for a disconnect, with another stub', async () => {
    let failures = 2
    const objects = binding(() => {
      if (failures-- > 0) throw Object.assign(new Error('Reset'), { retryable: true })
    })
    const worker = createWorker(options({ socketObjects: objects }))
    expect((await worker.fetch(get('/sign-out'), env, context())).status).toBe(200)
    expect(objects.calls.map(([stub, , ...rest]) => [stub, ...rest])).toEqual(
      [1, 2, 3].map((stub) => [stub, 'callerDisconnect', 'key:ada']),
    )
  })

  it('answers a handshake with 503 when the object does not', async () => {
    const objects = binding(() => {
      throw Object.assign(new Error('Too much'), { overloaded: true })
    })
    const worker = createWorker(options({ socketObjects: objects }))
    lines.length = 0
    const answer = await worker.fetch(get('/chat', { upgrade: 'websocket' }), env, context())
    expect([answer.status, answer.headers.get('retry-after')]).toEqual([503, '10'])
    expect(lines).toEqual(['The Durable Object of the sockets did not answer'])
    // Not for a route without a socket.
    expect((await worker.fetch(get('/none', { upgrade: 'websocket' }), env, context())).status).toBe(404)
    expect(objects.calls).toHaveLength(1)
  })
})

describe('what is a handshake for the object', () => {
  @Controller('rooms')
  class Rooms {
    @Get('list')
    list() {
      return ['lobby']
    }

    @Socket(':id', chat as never)
    open(_input: Input) {
      return {}
    }
  }

  @Controller({ path: 'news', version: '1' })
  class NewsOne {
    @Get()
    read() {
      return 'one'
    }
  }

  @Controller({ path: 'news', version: '2' })
  class NewsTwo {
    @Socket('', chat as never)
    open(_input: Input) {
      return {}
    }
  }

  /** Whether the Worker hands the request to the object. */
  const handedOver = async (more: Partial<CreateWorkerOptions>, path: string, headers = {}) => {
    const objects = binding(() => new Response(null))
    const worker = createWorker(() => options({ socketObjects: objects, ...more }))
    await worker.fetch(get(path, { upgrade: 'websocket', ...headers }), env, context())
    return objects.calls.length === 1
  }

  it('is one for the route that answers, and not for one behind it', async () => {
    const controllers = [Rooms]
    expect(await handedOver({ controllers }, '/rooms/list')).toBe(false)
    expect(await handedOver({ controllers }, '/rooms/lobby')).toBe(true)
  })

  it.each([
    [{ type: 'header', header: 'x-version' } as const, (version: string) => ({ 'x-version': version })],
    [{ type: 'media-type' } as const, (version: string) => ({ accept: `application/json;v=${version}` })],
  ])('is one for the route of the version that is asked for: %o', async (versioning, headers) => {
    for (const controllers of [
      [NewsOne, NewsTwo],
      [NewsTwo, NewsOne],
    ]) {
      expect(await handedOver({ controllers, versioning }, '/news', headers('1'))).toBe(false)
      expect(await handedOver({ controllers, versioning }, '/news', headers('2'))).toBe(true)
      expect(await handedOver({ controllers, versioning }, '/news')).toBe(false)
    }
  })

  it('looks past middleware, and not past a plain handler that answers', async () => {
    const controllers = [Rooms]
    const passing = () => new Hono().use('/rooms/*', (_c, next) => next())
    expect(await handedOver({ controllers, hono: passing() }, '/rooms/lobby')).toBe(true)
    const answering = () => new Hono().get('/rooms/plain', (c) => c.text('mine'))
    expect(await handedOver({ controllers, hono: answering() }, '/rooms/plain')).toBe(false)
  })
})

describe('the origin of a handshake', () => {
  const refused = async (origin: string | undefined, of: SocketsOptions = {}) => {
    const objects = binding(() => new Response(null))
    const worker = createWorker(options({ socketObjects: objects }, of))
    const headers = {
      upgrade: 'websocket',
      connection: 'Upgrade',
      host: 'app.test',
      ...(origin !== undefined && { origin }),
    }
    const { status } = await worker.fetch(get('/chat', headers), env, context())
    expect(objects.calls).toHaveLength(status === 403 ? 0 : 1)
    return status === 403
  }

  it('is refused by the Worker, without the object, when it is refused in any case', async () => {
    expect(await refused('https://evil.example')).toBe(true)
    expect(await refused('http://app.test')).toBe(false)
    expect(await refused(undefined)).toBe(false)
    const origins = ['https://web.test']
    expect(await refused('http://app.test', { origins })).toBe(true)
    expect(await refused('https://web.test', { origins })).toBe(false)
    // Only the object asks the function.
    expect(await refused('https://evil.example', { origins: () => false })).toBe(false)
  })
})

describe('the socket in the object', () => {
  /** A socket of workerd without its other end. */
  function socket() {
    const listeners: Record<string, (event: any) => void> = {}
    const sent: string[] = []
    const closed: Array<[number, string]> = []
    const heard: unknown[] = []
    const over = vi.fn()
    const wire = wireOf(
      {
        readyState: 1,
        accept() {},
        send: (text) => void sent.push(text),
        close: (code, reason) => void closed.push([code, reason]),
        addEventListener: (type: string, listener: (event: any) => void) => {
          listeners[type] = listener
        },
      },
      { _sockets: { maxMessage: 1000, maxBuffered: 5000 }, logger: { info() {} } } as never,
      over,
    )
    wire.onMessage = (text) => void heard.push(text)
    wire.onClose = (code) => void heard.push(code)
    const message = (data: unknown) => listeners.message!({ data })
    return {
      wire,
      sent,
      closed,
      heard,
      over,
      message,
      left: (code: number) => listeners.close!({ code, reason: '' }),
    }
  }

  it('hands over what came while a handler ran, in order and before the end', () => {
    const { wire, heard, over, message, left } = socket()
    wire.pause()
    message('a')
    message('b')
    left(4001)
    expect(heard).toEqual([])
    wire.resume()
    expect(heard).toEqual(['a', 'b', 4001])
    expect(over).toHaveBeenCalledTimes(1)
  })

  it('counts small messages that wait by more than their text', () => {
    const { wire, heard, closed, message } = socket()
    wire.pause()
    for (let sent = 0; sent < 100_000; sent++) message('x')
    expect(closed).toEqual([[1008, 'Too many messages']])
    expect(heard).toEqual([1008])
  })

  it('keeps no binary message', () => {
    const { wire, heard, closed, message } = socket()
    wire.pause()
    message('a')
    for (let sent = 0; sent < 1000; sent++) message(new ArrayBuffer(1))
    expect(closed.map(([code]) => code)).toEqual([1003])
    expect(heard).toEqual([1003])
  })

  it('writes to a client when nothing went either way, and not else', () => {
    const { wire, sent, message } = socket()
    wire.ping()
    wire.ping()
    expect(sent).toEqual(['{}', '{}'])
    message('a')
    wire.ping()
    wire.send('b')
    wire.ping()
    expect(sent).toEqual(['{}', '{}', 'b'])
    wire.ping()
    expect(sent).toEqual(['{}', '{}', 'b', '{}'])
  })

  it('says at the next sweep that the client left a handler that hangs', () => {
    const { wire, heard, left } = socket()
    wire.pause()
    left(1006)
    expect(heard).toEqual([])
    wire.ping()
    expect(heard).toEqual([1006])
  })
})

describe('socketObject()', () => {
  // So `defineDatabase()` and `smtp()` keep one connection for the object, as on Node. In workerd the call
  // of the Worker is another event, and here it is around the object: that must make no difference.
  it('runs its handlers in no invocation, so what they connect to is kept', async () => {
    let object: { fetch(request: Request): Promise<Response> } | undefined
    const objects = { getByName: () => object! }
    const worker = createWorker(options({ socketObjects: objects }))
    object = new (socketObject(worker))({ waitUntil() {} }, env)
    const answer = await worker.fetch(get('/chat', { upgrade: 'websocket' }), env, context())
    expect(answer.status).toBe(403)
    expect(invocations).toEqual([undefined])
  })

  it('gives what goes on in the background to waitUntil of the object', async () => {
    const ctx = context()
    const object = new (socketObject(createWorker(options({}))))(ctx, env) as unknown as {
      fetch(request: Request): Promise<Response>
    }
    const headers = { upgrade: 'websocket', connection: 'Upgrade' }
    expect((await object.fetch(get('/chat', headers))).status).toBe(403)
    expect(ctx.work).toHaveLength(1)
  })

  it('takes what createWorker() returned, and a whole number of sockets', () => {
    const worker = createWorker(options({}))
    expect(() => socketObject({ ...worker })).toThrow('takes what createWorker() returned')
    expect(() => socketObject(worker, { maxSockets: 0 })).toThrow('`maxSockets` is 0')
  })

  it('makes an app of its own, which does not warn of memory that the sockets share', async () => {
    const make = vi.fn(() => options({ plugins: [sockets(), rateLimit({ limit: 5, window: 1000 })] }))
    const object = new (socketObject(createWorker(make)))({ waitUntil() {} }, env) as unknown as {
      fetch(request: Request): Promise<Response>
      roomSend(...args: unknown[]): void
    }
    lines.length = 0
    // Nobody has a socket, so no app is needed.
    object.roomSend('/chat', null, [], '{}')
    expect(make).not.toHaveBeenCalled()
    await Promise.all([object.fetch(get('/none')), object.fetch(get('/none'))])
    expect(make).toHaveBeenCalledTimes(1)
    expect(lines).toEqual([])
  })

  it('keeps no place for a socket that a plain handler opened', async () => {
    // As `upgradeWebSocket()` of Hono does it. Node makes no `Response` with 101.
    const hono = () =>
      new Hono().get('/chat', async (_c, _next) =>
        Object.defineProperty(new Response(null), 'status', { value: 101 }),
      )
    const worker = createWorker(() => options({ hono: hono() }))
    const object = new (socketObject(worker, { maxSockets: 1 }))(context(), env) as unknown as {
      fetch(request: Request): Promise<Response>
    }
    for (let n = 0; n < 3; n++) expect((await object.fetch(get('/chat'))).status).toBe(101)
  })

  it('makes the app again after a boot that failed', async () => {
    let boots = 0
    const worker = createWorker(() => {
      if (++boots === 1) throw new Error('Not yet')
      return options({})
    })
    const object = new (socketObject(worker))({ waitUntil() {} }, env) as unknown as {
      fetch(request: Request): Promise<Response>
    }
    await expect(object.fetch(get('/none'))).rejects.toThrow('Not yet')
    expect((await object.fetch(get('/none'))).status).toBe(404)
  })
})
