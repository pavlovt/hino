// The endpoint of mcp() as a mounted router: which guards run in front of it, and what runs in front of them.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  StreamableHTTPClientTransport,
  type StreamableHTTPClientTransportOptions,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Context, Hono } from 'hono'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  type App,
  type AppOptions,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Public,
  rawBody,
  UnauthorizedException,
  UseGuards,
} from '../../src/index.js'
import { type McpOptions, mcp, Prompt, Resource, Tool } from '../../src/mcp/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'

const CHALLENGE = 'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"'

/** What each guard was asked for: its name, and the handler it stood in front of. */
let asked: string[] = []
const guard = (name: string, token = 'secret') => ({
  canActivate({ c, route }: ExecutionContext) {
    asked.push(`${name} ${String(route.handlerName)}`)
    if (c.req.header('authorization') === `Bearer ${token}`) return true
    throw new UnauthorizedException('Sign in', { headers: { 'www-authenticate': CHALLENGE } })
  },
})

const byName = { params: z.object({ name: z.string() }) }

@Controller('notes')
class Notes {
  @Get()
  @UseGuards(guard('route'))
  @Tool({ description: 'All notes' })
  list() {
    return { notes: ['a'] }
  }

  @Get('open')
  @Public()
  @Tool({ description: 'Notes for everybody' })
  open() {
    return { notes: [] }
  }

  @Get('one/:name', byName)
  @Resource({ uri: 'notes://{name}', description: 'One note' })
  one() {
    return 'a'
  }

  @Get('ask')
  @Prompt({ description: 'Asks about the notes' })
  ask() {
    return 'What do they say?'
  }
}

const make = (options: Partial<McpOptions> = {}, app: Partial<AppOptions> = {}) => {
  asked = []
  return createApp({
    controllers: [Notes],
    plugins: [mcp({ name: 'notes', version: '1', ...options })],
    logger: false,
    ...app,
  })
}

const TOKEN = { authorization: 'Bearer secret' }
const send = (app: App, method: string, headers: Record<string, string> = {}, params = {}, path = '/mcp') =>
  app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
const INITIALIZE = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'test', version: '1' },
}
const LISTS = ['tools/list', 'resources/list', 'resources/templates/list', 'prompts/list']

describe('the guards in front of the endpoint', () => {
  test("the app's guards are asked for the lists and for initialize", async () => {
    const app = await make({}, { guards: [guard('app')] })
    for (const method of ['initialize', ...LISTS]) {
      const params = method === 'initialize' ? INITIALIZE : {}
      const refused = await send(app, method, {}, params)
      expect([refused.status, refused.headers.get('www-authenticate')], method).toEqual([401, CHALLENGE])
      expect((await send(app, method, TOKEN, params)).status, method).toBe(200)
    }
    expect(new Set(asked)).toEqual(new Set(['app (mounted router)']))
  })

  test("its own run after the app's", async () => {
    const app = await make({ guards: [guard('own')] }, { guards: [guard('app')] })
    expect((await send(app, 'tools/list', TOKEN)).status).toBe(200)
    expect(asked).toEqual(['app (mounted router)', 'own (mounted router)'])
    expect(app.mounts()).toMatchObject([{ path: '/mcp', public: false, guards: [{}, {}] }])
  })

  test('its own alone close it too', async () => {
    const app = await make({ guards: [guard('own')] }, { requireGuards: false })
    expect((await send(app, 'tools/list')).status).toBe(401)
    expect((await send(app, 'tools/list', TOKEN)).status).toBe(200)
  })

  test('`public: true` runs none, and a tool still has the guards of its route', async () => {
    const app = await make({ public: true }, { guards: [guard('app')], requireGuards: true })
    for (const list of LISTS) expect((await send(app, list)).status, list).toBe(200)
    expect(asked).toEqual([])

    const call = async (name: string, headers = {}) => {
      const answer = await send(app, 'tools/call', headers, { name, arguments: {} })
      return [answer.status, ((await answer.json()) as { result: { isError?: boolean } }).result.isError]
    }
    expect(await call('notes_list')).toEqual([200, true])
    expect(asked).toEqual(['app list'])
    expect(await call('notes_list', TOKEN)).toEqual([200, undefined])
    expect(asked.slice(1)).toEqual(['app list', 'route list'])
    expect(await call('notes_open')).toEqual([200, undefined])
  })

  test('a call is asked about at the endpoint, and then by the guards of the route', async () => {
    const app = await make({ guards: [guard('own')] }, { guards: [guard('app')] })
    const answer = await send(app, 'tools/call', TOKEN, { name: 'notes_list', arguments: {} })
    expect(((await answer.json()) as { result: object }).result).toMatchObject({
      content: [{ text: `{"notes":["a"]}` }],
    })
    expect(asked).toEqual(['app (mounted router)', 'own (mounted router)', 'app list', 'route list'])
  })

  test('the endpoint sees every header, and the route those of `forward`', async () => {
    const byKey = {
      canActivate({ c, route }: ExecutionContext) {
        asked.push(`${String(route.handlerName)} ${c.req.header('x-api-key')}`)
        if (c.req.header('x-api-key') !== 'k') throw new UnauthorizedException()
        return true
      },
    }
    const call = async (options: Partial<McpOptions>) => {
      const app = await make(options, { guards: [byKey] })
      const answer = await send(app, 'tools/call', { 'x-api-key': 'k', ...TOKEN }, { name: 'notes_list' })
      return ((await answer.json()) as { result: { isError?: boolean } }).result.isError
    }
    expect(await call({})).toBe(true)
    expect(asked).toEqual(['(mounted router) k', 'list undefined'])
    expect(await call({ forward: ['authorization', 'x-api-key'] })).toBeUndefined()
  })

  test('GET, DELETE and any other method pass them, and a session header opens nothing', async () => {
    const app = await make({}, { guards: [guard('app')] })
    for (const method of ['GET', 'DELETE', 'PUT', 'OPTIONS']) {
      const headers = { accept: 'text/event-stream', 'mcp-session-id': 'known' }
      expect((await app.request('/mcp', { method, headers })).status, method).toBe(401)
    }
    for (const method of ['GET', 'DELETE']) {
      const open = await app.request('/mcp', { method, headers: TOKEN })
      expect([open.status, open.headers.get('allow')], method).toEqual([405, 'POST'])
    }
  })

  test('requireGuards stops the boot when it has neither guards nor `public`', async () => {
    @Controller()
    class Empty {}
    const boot = (options: Partial<McpOptions>, app: Partial<AppOptions> = {}) =>
      make(options, { controllers: [Empty], requireGuards: true, ...app })
    await expect(boot({})).rejects.toThrow(
      'hino: `requireGuards` is on, and these mounted routers have neither guards nor `public: true`:\n  /mcp',
    )
    // Middleware may check who calls, or not: the app has to say that it does.
    await expect(boot({ middleware: [(_c, next) => next()] })).rejects.toThrow('/mcp')
    await (await boot({ public: true })).close()
    await (await boot({ guards: [guard('own')] })).close()
    await (await boot({}, { guards: [guard('app')] })).close()
  })
})

describe('what an MCP client sees', () => {
  const connect = async (app: App, options: StreamableHTTPClientTransportOptions = {}) => {
    const urls: string[] = []
    const client = new Client({ name: 'test', version: '1' })
    const fetch = async (input: string | URL, init?: RequestInit) => {
      urls.push(String(input))
      return app.fetch(new Request(input, init))
    }
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      ...options,
      fetch,
    })
    const error = await client.connect(transport).then(
      () => undefined,
      (reason: Error) => reason,
    )
    return { client, urls, error }
  }

  test('with a token it connects, although GET is a 405', async () => {
    const app = await make({}, { guards: [guard('app')] })
    const { client, error } = await connect(app, { requestInit: { headers: TOKEN } })
    expect(error).toBeUndefined()
    expect((await client.listTools()).tools).toHaveLength(2)
    await client.close()
  })

  test('the challenge of a guard starts its authorization', async () => {
    const app = await make({}, { guards: [guard('app')] })
    const authProvider = {
      redirectUrl: 'http://localhost/callback',
      clientMetadata: { redirect_uris: ['http://localhost/callback'] },
      clientInformation: () => undefined,
      tokens: () => undefined,
      saveTokens() {},
      redirectToAuthorization() {},
      saveCodeVerifier() {},
      codeVerifier: () => 'v',
    }
    const { error, urls } = await connect(app, { authProvider })
    expect(error).toBeDefined()
    // The address is that of the challenge.
    expect(urls[1]).toBe('http://localhost/.well-known/oauth-protected-resource/mcp')
  })
})

describe('what runs in front of the guards', () => {
  test('a wrong origin and a wrong host are refused and no guard is asked', async () => {
    const guards = { guards: [guard('app')] }
    const app = await make({ guards: [guard('own')], allowedHosts: ['a.example'] }, guards)
    const host = { host: 'a.example' }
    const refused = await send(app, 'tools/list', { ...TOKEN, ...host, origin: 'https://evil.example' })
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 } })
    expect((await send(app, 'tools/list', { ...TOKEN, host: 'b.example' })).status).toBe(403)
    expect(asked).toEqual([])
    expect((await send(app, 'tools/list', { ...TOKEN, ...host })).status).toBe(200)
    expect(asked).toHaveLength(2)
  })

  test('a body over the limit is refused and no guard is asked', async () => {
    const app = await make({ bodyLimit: 300 }, { guards: [guard('app')] })
    const pad = { pad: 'x'.repeat(1_000) }
    const refused = await send(app, 'tools/list', { ...TOKEN, 'content-length': '1100' }, pad)
    expect(refused.status).toBe(413)
    expect(await refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32600 } })
    expect(asked).toEqual([])
    expect((await send(app, 'tools/list', TOKEN)).status).toBe(200)
  })

  test('a guard that reads a body without a length gets no more than the limit', async () => {
    let read = 0
    const reads = {
      async canActivate({ c }: ExecutionContext) {
        read = (await rawBody(c)).byteLength
        return true
      },
    }
    const app = await make({ bodyLimit: 300 }, { guards: [reads] })
    const refused = await send(app, 'tools/list', {}, { pad: 'x'.repeat(1_000) })
    expect([refused.status, read]).toEqual([413, 0])
    expect(await refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32600 } })
    // What it has read is still there for the endpoint.
    expect((await send(app, 'tools/list')).status).toBe(200)
    expect(read).toBeGreaterThan(0)
  })

  test('the limit holds for a body that a guard puts there', async () => {
    const puts = {
      canActivate({ c }: ExecutionContext) {
        c.req.raw = new Request(c.req.raw.url, {
          method: 'POST',
          headers: c.req.raw.headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
            params: { pad: 'x'.repeat(999) },
          }),
        })
        return true
      },
    }
    const app = await make({ bodyLimit: 300 }, { guards: [puts] })
    expect((await send(app, 'tools/list')).status).toBe(413)
  })

  test('`middleware` runs after the guards', async () => {
    const middleware = [
      async (c: Context, next: () => Promise<void>) => {
        asked.push('middleware')
        if (c.req.header('x-pass') !== 'yes') return c.text('No', 418 as never)
        await next()
      },
    ]
    const app = await make({ middleware }, { guards: [guard('app')] })
    expect((await send(app, 'tools/list')).status).toBe(401)
    expect(asked).toEqual(['app (mounted router)'])
    expect((await send(app, 'tools/list', TOKEN)).status).toBe(418)
    expect((await send(app, 'tools/list', { ...TOKEN, 'x-pass': 'yes' })).status).toBe(200)
    expect(asked.slice(1)).toEqual([
      'app (mounted router)',
      'middleware',
      'app (mounted router)',
      'middleware',
    ])
  })

  test('only the endpoint has these checks, not another router whose path ends like it', async () => {
    const page = { origin: 'https://evil.example' }
    const router = new Hono().post('/', (c) => c.text('mine'))
    const mount = [
      { path: 'v1/mcp', router, public: true },
      { path: 'mcp/more', router, public: true },
    ]
    const app = await make({ public: true }, { mount, prefix: 'api' })
    for (const path of ['/api/v1/mcp', '/api/mcp/more']) {
      expect((await send(app, 'x', page, {}, path)).status, path).toBe(200)
    }
    expect((await send(app, 'tools/list', page, {}, '/api/mcp')).status).toBe(403)
    expect((await send(app, 'tools/list', {}, {}, '/api/mcp')).status).toBe(200)
  })
})

test("it is under the app's prefix, and app.mounts() lists it", async () => {
  const app = await make({ public: true }, { prefix: 'api' })
  expect((await send(app, 'tools/list')).status).toBe(404)
  expect((await send(app, 'tools/list', {}, {}, '/api/mcp')).status).toBe(200)
  const routes = ['GET', 'DELETE', 'POST'].map((method) => ({ method, path: '/api/mcp' }))
  expect(app.mounts()).toEqual([{ path: '/api/mcp', public: true, guards: [], routes }])
  expect(app.plainRoutes()).toEqual([])
})

test('two endpoints each have their own checks and guards', async () => {
  const plugins = [
    mcp({ name: 'a', version: '1', path: 'mcp', public: true, allowedOrigins: ['https://a.example'] }),
    mcp({ name: 'b', version: '1', path: 'staff/mcp', guards: [guard('own')] }),
  ]
  const app = await make({}, { plugins })
  const page = { origin: 'https://a.example' }
  expect((await send(app, 'tools/list', page)).status).toBe(200)
  expect((await send(app, 'tools/list', { ...TOKEN, ...page }, {}, '/staff/mcp')).status).toBe(403)
  expect((await send(app, 'tools/list', {}, {}, '/staff/mcp')).status).toBe(401)
  expect((await send(app, 'tools/list', TOKEN, {}, '/staff/mcp')).status).toBe(200)
})

test('the default rate limit counts a request to the endpoint, and its tool call no second time', async () => {
  const plugins = [rateLimit({ limit: 2, window: 60_000 }), mcp({ name: 'notes', version: '1' })]
  const app = await make({}, { plugins, guards: [guard('app')] })
  const call = () => send(app, 'tools/call', TOKEN, { name: 'notes_list', arguments: {} })
  expect((await call()).headers.get('ratelimit')).toContain('a=1')
  expect((await send(app, 'tools/list', TOKEN)).headers.get('ratelimit')).toContain('a=0')
  const refused = await call()
  expect([refused.status, refused.headers.has('retry-after')]).toEqual([429, true])
})

test('a limit by user counts the calls of a public endpoint by user when `skip` leaves the endpoint out', async () => {
  const users = new WeakMap<Context, string>()
  const known = {
    canActivate({ c }: ExecutionContext) {
      users.set(c, c.req.header('authorization')!)
      return true
    },
  }
  @Controller('mine')
  class Mine {
    @Get()
    @Tool({ name: 'mine', description: 'What is mine' })
    list() {}
  }
  const passed = async (skip?: (c: Context) => boolean) => {
    const limit = rateLimit({ limit: 1, window: 60_000, key: (c) => users.get(c), ...(skip && { skip }) })
    const plugins = [limit, mcp({ name: 'notes', version: '1', public: true })]
    const app = await make({}, { controllers: [Mine], plugins, guards: [known] })
    const call = async (authorization: string) => {
      const answer = await send(app, 'tools/call', { authorization }, { name: 'mine', arguments: {} })
      return answer.status === 200 && !(await answer.text()).includes('"isError":true')
    }
    return [await call('ada'), await call('bob'), await call('ada')]
  }
  // No guard has run at the endpoint, so there is no user to count by: both have one address.
  expect(await passed()).toEqual([true, false, false])
  expect(await passed((c) => c.req.path === '/mcp')).toEqual([true, true, false])
})
