import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { requestId } from 'hono/request-id'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { SignedIn } from '../../src/auth/index.js'
import { jwtAuth } from '../../src/auth/jwt.js'
import {
  Controller,
  Get,
  Header,
  HttpCode,
  Injectable,
  type Input,
  NotFoundException,
  type OnRequestEnd,
  Public,
  Redirect,
  Render,
  Scope,
  Sse,
  Use,
  UseGuards,
  Version,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'
import { connect } from '../../src/testing/index.js'
import { webhookSignature } from '../../src/webhooks/index.js'
import { type Connection, type Handlers, Socket, sockets } from '../../src/ws/index.js'
import {
  as,
  ChatController,
  chat,
  HANDSHAKE,
  handmade,
  lines,
  refusal,
  signedIn,
  socketApp,
  User,
} from './fixture.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('before the upgrade', () => {
  test('a guarded socket without credentials is refused before the upgrade', async () => {
    const app = await socketApp([ChatController], { sockets: { maxPerCaller: 1 } })
    const refused = await refusal(connect(app, '/chat/lobby'))
    expect(refused.status).toBe(401)
    expect(refused.response.headers.get('www-authenticate')).toBe('Bearer')
    expect(app.get(ChatController).joined).toBe(0)
    // It has taken no place.
    await connect(app, '/chat/lobby', as('ada'))
  })

  test('invalid params and query are a 400 before the upgrade', async () => {
    const app = await socketApp([ChatController])
    for (const [path, where] of [
      ['/chat/L0BBY', 'params'],
      ['/chat/lobby?since=x', 'query'],
    ] as const) {
      const refused = await refusal(connect(app, path, as('ada')))
      expect(refused.status).toBe(400)
      expect(await refused.response.json()).toMatchObject({ errors: [{ in: where }] })
    }
    expect(app.get(ChatController).joined).toBe(0)
  })

  test('what the method throws is an HTTP error, and nothing leaks', async () => {
    const ended: number[] = []
    const seen: AbortSignal[] = []
    @Controller('rooms')
    class RoomController {
      @Socket(':id', { params: z.object({ id: z.string() }) })
      async open({ params, signal }: Input, socket: Connection) {
        socket.join('all')
        socket.onClose(({ code }) => void ended.push(code))
        seen.push(signal)
        if (params.id === 'none') throw new NotFoundException('No such room')
        if (params.id === 'broken') throw new Error('secret')
      }
    }
    const app = await socketApp([RoomController], { sockets: { maxPerCaller: 1 } })
    const refused = await refusal(connect(app, '/rooms/none'))
    expect(refused.status).toBe(404)
    expect(await refused.response.json()).toMatchObject({ detail: 'No such room' })
    const broken = await refusal(connect(app, '/rooms/broken'))
    expect(broken.status).toBe(500)
    expect(await broken.response.text()).not.toContain('secret')
    expect(ended).toEqual([1006, 1006])
    expect(seen.every((signal) => signal.aborted)).toBe(true)
    // Both places are free again.
    await connect(app, '/rooms/one')
  })

  test('a request without Upgrade is a 426, after the guards', async () => {
    const app = await socketApp([ChatController])
    expect((await app.request('/chat/lobby')).status).toBe(401)
    const response = await app.request('/chat/lobby', as('ada'))
    expect(response.status).toBe(426)
    expect(response.headers.get('upgrade')).toBe('websocket')
    expect(await response.json()).toMatchObject({ title: 'Upgrade Required', status: 426 })
  })

  test('a request that a server would not upgrade is a 426, and its method does not run', async () => {
    const app = await socketApp([ChatController])
    for (const [method, headers] of [
      ['GET', { upgrade: 'websocket' }],
      ['GET', { upgrade: 'websocket', connection: 'keep-alive' }],
      ['GET', { upgrade: 'websocket', connection: 'x-upgrade, close' }],
      ['GET', { upgrade: 'h2c', connection: 'Upgrade' }],
      ['HEAD', HANDSHAKE],
    ] as const) {
      const response = await app.request('/chat/lobby', { method, ...as('ada', headers) })
      expect(response.status, JSON.stringify([method, headers])).toBe(426)
    }
    expect((await app.request('/chat/lobby', { method: 'POST', ...as('ada', HANDSHAKE) })).status).toBe(404)
    expect(app.get(ChatController).joined).toBe(0)
    for (const connection of ['upgrade', 'Keep-Alive , UPGRADE']) {
      await handmade(app, '/chat/lobby', { 'x-user': 'ada', connection }).answered()
    }
    expect(app.get(ChatController).joined).toBe(2)
  })

  test('an app that nothing can upgrade for says how to serve it', async () => {
    const { all, logger } = lines()
    const app = await socketApp([ChatController], { logger })
    const response = await app.request('/chat/lobby', as('ada', HANDSHAKE))
    expect(response.status).toBe(500)
    expect(String(all.find((line) => line.level === 'error')?.fields.error)).toContain(
      'listen() of hinojs/node',
    )
  })

  test('a method without a function for an event is a 500 that names the event', async () => {
    @Controller('a')
    class A {
      @Socket('', { receive: { say: z.string(), toString: z.string() } })
      open(): Handlers<any> {
        return { say: () => {} } as never
      }
    }
    const { all, logger } = lines()
    const app = await socketApp([A], { logger })
    expect((await refusal(connect(app, '/a'))).status).toBe(500)
    expect(String(all.find((line) => line.level === 'error')?.fields.error)).toContain('Missing: toString')
  })

  test('the access log says 101 for an upgrade, and the status of a refusal', async () => {
    const { all, logger } = lines()
    const app = await socketApp([ChatController], { logger, accessLog: true, middleware: [requestId()] })
    await connect(app, '/chat/lobby?since=1', as('ada'))
    await refusal(connect(app, '/chat/lobby'))
    const requests = all.filter((line) => line.message === 'Request')
    expect(requests.map(({ fields }) => fields.status)).toEqual([101, 401])
    expect(Object.keys(requests[0]!.fields).sort()).toEqual([
      'duration',
      'method',
      'path',
      'requestId',
      'status',
    ])
    expect(requests[0]!.fields.path).toBe('/chat/lobby')
  })

  test('@Header() is on the answer, and @Use() middleware runs', async () => {
    const seen: string[] = []
    @Controller('a')
    class A {
      @Socket()
      @Header('x-feed', 'yes')
      @Use(async (c, next) => {
        seen.push(c.req.path)
        await next()
      })
      open() {}
    }
    const app = await socketApp([A])
    const { answered, response } = handmade(app, '/a')
    await answered()
    expect((await response).headers.get('x-feed')).toBe('yes')
    expect(seen).toEqual(['/a'])
  })

  test('an error in front of the route after the upgrade closes the socket', async () => {
    const app = await socketApp([ChatController], {
      middleware: [
        async (_c, next) => {
          await next()
          throw new Error('late')
        },
      ],
    })
    const socket = await connect(app, '/chat/lobby', as('ada'))
    expect(await socket.closed).toEqual({ code: 1011, reason: 'The upgrade was refused' })
  })
})

describe('the request scope', () => {
  const events: string[] = []
  @Injectable({ scope: Scope.REQUEST })
  class Unit implements OnRequestEnd {
    onRequestEnd() {
      events.push('request over')
    }
  }

  test('it ends when the upgrade is answered, and resolving in it afterwards throws', async () => {
    events.length = 0
    const { all, logger } = lines()
    @Controller('a')
    class A {
      @Socket('', { receive: { ask: z.undefined() } })
      open(_input: Input, socket: Connection) {
        app.resolve(Unit, socket.c)
        events.push('method')
        return { ask: () => void app.resolve(Unit, socket.c) }
      }
    }
    const app = await socketApp([A], { logger, providers: [Unit] })
    const socket = await connect(app, '/a')
    expect(events).toEqual(['method', 'request over'])
    socket.send('ask')
    expect((await socket.next('error')).data).toMatchObject({ status: 500 })
    expect(String(all.find((line) => line.level === 'error')?.fields.error)).toMatch(
      /request-scoped Unit was resolved for the request that opened a socket.*use a singleton/s,
    )
  })
})

describe('the origin', () => {
  @Controller('open')
  class OpenController {
    @Socket()
    @Public()
    open() {}
  }
  const from = (origin: string, headers: Record<string, string> = {}) => ({
    headers: { origin, host: 'app.example.com', ...headers },
  })

  test('an origin of another host is refused before the guards; the same host and no origin pass', async () => {
    const { all, logger } = lines()
    const app = await socketApp([OpenController, ChatController], { logger })
    for (const origin of [
      'https://evil.example.com',
      'https://app.example.com.evil.com',
      'https://app.example.com:8443',
      'null',
      'app.example.com',
      'file://',
      'https://evil.com, https://app.example.com',
      '',
    ]) {
      expect((await refusal(connect(app, '/open', from(origin)))).status, origin).toBe(403)
    }
    // Nobody is signed in: the origin is looked at first.
    expect((await refusal(connect(app, '/chat/lobby', from('https://evil.example.com')))).status).toBe(403)
    // One line for the operator, whatever the number of refusals.
    expect(all.filter((line) => line.message.includes('origins'))).toHaveLength(1)

    await connect(app, '/open', from('https://app.example.com'))
    await connect(app, '/open', from('http://app.example.com'))
    await connect(app, '/open', from('https://app.example.com', { host: 'APP.example.com:443' }))
    await connect(app, '/open')
    await connect(app, '/open', { headers: { origin: 'http://localhost' } })
  })

  test('a page of http is another origin for a server that has TLS itself', async () => {
    const app = await socketApp([OpenController])
    const url = 'https://app.example.com/open'
    await connect(app, url, from('https://app.example.com'))
    expect((await refusal(connect(app, url, from('http://app.example.com')))).status).toBe(403)
  })

  test('`origins` lists what may connect, and the same host is then not enough', async () => {
    const app = await socketApp([OpenController], { sockets: { origins: ['https://web.example.com'] } })
    await connect(app, '/open', from('https://web.example.com'))
    await connect(app, '/open')
    expect((await refusal(connect(app, '/open', from('https://app.example.com')))).status).toBe(403)
    expect((await refusal(connect(app, '/open', from('http://web.example.com')))).status).toBe(403)
  })

  test('a function decides with `true` and nothing else, so an async one allows nobody', async () => {
    const app = await socketApp([OpenController], {
      sockets: { origins: (origin) => origin.endsWith('.example.com') },
    })
    await connect(app, '/open', from('https://any.example.com'))
    expect((await refusal(connect(app, '/open', from('https://any.example.org')))).status).toBe(403)
    const broken = await socketApp([OpenController], { sockets: { origins: (async () => true) as never } })
    expect((await refusal(connect(broken, '/open', from('https://any.example.com')))).status).toBe(403)
  })

  test('an entry that no browser sends stops the program', () => {
    for (const origin of [
      'https://a.example.com/',
      'a.example.com',
      '*',
      'https://A.example.com',
      'https://a.example.com:443',
    ]) {
      expect(() => sockets({ origins: [origin] }), origin).toThrow(/which no browser sends/)
    }
    sockets({ origins: ['https://a.example.com:8443', 'capacitor://localhost'] })
  })
})

describe('a token in the hino.bearer subprotocol', () => {
  const secret = 'a-secret-of-at-least-thirty-two-bytes'
  @Controller('feed')
  @UseGuards(SignedIn)
  class FeedController {
    headers: Record<string, string> = {}
    @Socket()
    open(_input: Input, socket: Connection) {
      this.headers = socket.c.req.header()
    }
  }

  test('it reaches the authenticator, and stays out of the log and the answer', async () => {
    const { all, logger } = lines()
    const app = await socketApp([FeedController], {
      logger,
      accessLog: true,
      plugins: [jwtAuth({ secret, alg: 'HS256' })],
    })
    const token = await sign({ sub: '1' }, secret, 'HS256')
    await connect(app, '/feed', { headers: { 'sec-websocket-protocol': `hino.bearer, ${token}` } })
    expect(app.get(FeedController).headers).toMatchObject({
      authorization: `Bearer ${token}`,
      'sec-websocket-protocol': 'hino.bearer',
    })
    const wrong = `${token}x`
    const refused = await refusal(
      connect(app, '/feed', { headers: { 'sec-websocket-protocol': `hino.bearer, ${wrong}` } }),
    )
    expect(refused.status).toBe(401)
    const shown = JSON.stringify([all, [...refused.response.headers], await refused.response.text()])
    expect(shown).not.toContain(token)
  })

  test('an Authorization header wins, and another subprotocol is left alone', async () => {
    const app = await socketApp([FeedController], { plugins: [jwtAuth({ secret, alg: 'HS256' })] })
    const token = await sign({ sub: '1' }, secret, 'HS256')
    await connect(app, '/feed', {
      headers: { authorization: `Bearer ${token}`, 'sec-websocket-protocol': 'hino.bearer, other' },
    })
    for (const protocols of [`other, ${token}`, 'hino.bearer', `${token}`]) {
      const connecting = connect(app, '/feed', { headers: { 'sec-websocket-protocol': protocols } })
      expect((await refusal(connecting)).status, protocols).toBe(401)
    }
  })
})

describe('the boot', () => {
  const boot = (cls: new () => object) => socketApp([cls])

  test('stops for a socket route with what only an answer has', async () => {
    @Controller('a')
    class WithSse {
      @Socket()
      @(Sse() as any)
      open() {}
    }
    @Controller('a')
    class WithRender {
      @Socket()
      @Render('x')
      open() {}
    }
    @Controller('a')
    class WithCode {
      @Socket()
      @HttpCode(200)
      open() {}
    }
    @Controller('a')
    class WithRedirect {
      @Socket()
      @Redirect('/')
      open() {}
    }
    for (const [cls, name] of [
      [WithSse, '@Sse()'],
      [WithRender, '@Render()'],
      [WithCode, '@HttpCode()'],
      [WithRedirect, '@Redirect()'],
    ] as const) {
      await expect(boot(cls)).rejects.toThrow(`has both @Socket() and ${name}`)
    }
  })

  test('stops for schemas that do not fit the route', async () => {
    for (const key of ['body', 'response'] as const) {
      @Controller('a')
      class A {
        @Socket('', { [key]: z.string() } as {})
        open() {}
      }
      await expect(boot(A)).rejects.toThrow(`has @Socket() and a \`${key}\` schema`)
    }
    for (const key of ['receive', 'send'] as const) {
      @Controller('a')
      class A {
        @Get('', { [key]: { x: z.string() } } as {})
        list() {}
      }
      await expect(boot(A)).rejects.toThrow(`has a \`${key}\` schema, which is for a route with @Socket()`)
    }
  })

  test('stops for two route decorators, a taken event name and another scope', async () => {
    @Controller('a')
    class Two {
      @Get()
      @Socket('b')
      open() {}
    }
    await expect(boot(Two)).rejects.toThrow('@Socket() and another route decorator')
    for (const schemas of [
      { send: { error: z.string() } },
      { send: { open: z.string() } },
      { send: { close: z.string() } },
      { receive: { error: z.string() } },
    ]) {
      @Controller('a')
      class Taken {
        @Socket('', schemas as {})
        open() {}
      }
      await expect(boot(Taken)).rejects.toThrow(/has an event named "(error|open|close)"/)
    }
    @Controller({ path: 'a', scope: Scope.REQUEST })
    class Scoped {
      @Socket()
      open() {}
    }
    await expect(boot(Scoped)).rejects.toThrow('its controller must be a singleton')
  })

  test('stops without the plugin, and for an option that is no number', async () => {
    const { createTestApp } = await import('../../src/testing/index.js')
    await expect(createTestApp({ controllers: [ChatController] })).rejects.toThrow(
      'ChatController.join: @Socket() needs sockets() from hinojs/ws in the `plugins`',
    )
    expect(() => sockets({ maxPerCaller: 0 })).toThrow('`maxPerCaller` is 0')
    expect(() => sockets({ maxAge: 1.5 })).toThrow('`maxAge` is 1.5')
    expect(() => sockets({ rate: { limit: 5 } as never })).toThrow('`rate.window` is undefined')
  })

  test('follows the rules of guards: @Public() beside a guard stops it, a signature stays', async () => {
    @Controller('a')
    class Both {
      @Socket()
      @Public()
      @UseGuards(signedIn)
      open() {}
    }
    await expect(boot(Both)).rejects.toThrow('@Public() takes off the guard signedIn')

    @Controller('hooks')
    class Signed {
      @Socket()
      @Public()
      @UseGuards(webhookSignature({ secret: 'whsec', scheme: 'stripe' }))
      open() {}
    }
    const app = await boot(Signed)
    expect(app.routes()[0]!.guards).toHaveLength(1)
    expect((await refusal(connect(app, '/hooks'))).status).toBe(401)

    @Controller('open')
    class Open {
      @Socket()
      open() {}
    }
    await expect(socketApp([Open], { requireGuards: true })).rejects.toThrow('GET /open (Open.open)')
  })
})

test('the route is in app.routes() with kind socket, and not in the OpenAPI document', async () => {
  const app = await socketApp([ChatController])
  expect(app.routes()).toMatchObject([{ kind: 'socket', method: 'GET', path: '/chat/:room' }])
  const document = createOpenApiDocument(app, { info: { title: 'x', version: '1' } })
  expect(document.paths).toEqual({})
})

test('versions of a route in the path are rows of their own and share their rooms', async () => {
  @Controller('chat')
  @UseGuards(signedIn)
  class Versioned {
    @Socket(':room', chat)
    @Version(['1', '2'])
    join(_input: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
      socket.join('all')
      const from = User.get(socket.c)
      return { say: ({ text }) => socket.room('all').send('said', { from, text }), bye: () => {} }
    }
  }
  const app = await socketApp([Versioned], { versioning: { type: 'path' } })
  const one = await connect(app, '/v1/chat/a', as('ada'))
  const two = await connect(app, '/v2/chat/a', as('grace'))
  one.send('say', { text: 'hi' })
  expect((await two.next('said')).data).toEqual({ from: 'ada', text: 'hi' })
})

test('a guard sees the context that the socket keeps', async () => {
  let c: Context | undefined
  @Controller('a')
  @UseGuards(signedIn)
  class A {
    @Socket('', { send: { you: z.string() } })
    open(_input: Input, socket: Connection<{ send: { you: z.ZodString } }>) {
      c = socket.c
      void socket.send('you', User.get(socket.c))
    }
  }
  const app = await socketApp([A])
  const socket = await connect(app, '/a', as('ada'))
  expect(await socket.next()).toEqual({ event: 'you', data: 'ada' })
  expect(User.get(c!)).toBe('ada')
})

test('rateLimit() counts upgrades as it counts requests', async () => {
  const app = await socketApp([ChatController], { plugins: [rateLimit({ limit: 2, window: 60_000 })] })
  await connect(app, '/chat/lobby', as('ada'))
  await connect(app, '/chat/lobby', as('ada'))
  const refused = await refusal(connect(app, '/chat/lobby', as('ada')))
  expect(refused.status).toBe(429)
  expect(refused.response.headers.get('retry-after')).toBe('60')
})
