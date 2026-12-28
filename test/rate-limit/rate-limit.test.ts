import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { betterAuthPlugin } from '../../src/better-auth/index.js'
import * as hino from '../../src/index.js'
import {
  All,
  type AppOptions,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  type Input,
  type LogFields,
  Post,
  Public,
  Redirect,
  Sse,
  UnauthorizedException,
  Use,
  Version,
} from '../../src/index.js'
import { mcp, Tool, tools } from '../../src/mcp/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import {
  memoryStore,
  RateLimit,
  type RateLimitCount,
  type RateLimitOptions,
  type RateLimitStore,
  rateLimit,
  redisStore,
} from '../../src/rate-limit/index.js'
import { createTestApp } from '../../src/testing/index.js'

afterEach(() => {
  vi.useRealTimers()
})

const from = (address: string) => ({ incoming: { socket: { remoteAddress: address } } })
const ADA = from('203.0.113.1')
const BOB = from('203.0.113.2')

@Controller('things')
class ThingController {
  @Get()
  list() {
    return []
  }
  @Get('other')
  other() {
    return 'other'
  }
  @Get('strict')
  @RateLimit({ limit: 1, window: 1000 })
  strict() {
    return 'strict'
  }
  @Get('free')
  @RateLimit(false)
  free() {
    return 'free'
  }
}

@Controller()
class StreamOnly {
  @Get()
  get() {}
}

function recorder() {
  const lines: Array<{ level: string; message: string; fields: LogFields | undefined }> = []
  const at = (level: string) => (message: string, fields?: LogFields) =>
    void lines.push({ level, message, fields })
  return { lines, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } }
}

const make = (options: Partial<AppOptions> = {}, limit: Partial<RateLimitOptions> = {}) =>
  createApp({
    controllers: [ThingController],
    plugins: [rateLimit({ limit: 2, window: 60_000, ...limit })],
    logger: false,
    ...options,
  })

type App = Awaited<ReturnType<typeof make>>
const statuses = async (
  app: App,
  path: string,
  times: number,
  env: unknown = ADA,
  init: RequestInit = {},
) => {
  const found: number[] = []
  for (let i = 0; i < times; i++) found.push((await app.request(path, init, env)).status)
  return found
}

describe('the answer', () => {
  test('a request over the limit is a 429 problem with Retry-After', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const app = await make()
    const first = await app.request('/things', {}, ADA)
    expect(first.status).toBe(200)
    expect(first.headers.get('ratelimit-policy')).toBe('"default";q=2;w=60')
    expect(first.headers.get('ratelimit')).toBe('"default";a=1;w=60')
    expect(first.headers.has('retry-after')).toBe(false)
    vi.advanceTimersByTime(20_500)
    expect((await app.request('/things', {}, ADA)).headers.get('ratelimit')).toBe('"default";a=0;w=40')

    const refused = await app.request('/things', {}, ADA)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('content-type')).toBe('application/problem+json')
    expect(refused.headers.get('retry-after')).toBe('40')
    expect(refused.headers.get('ratelimit')).toBe('"default";a=0;w=40')
    expect(refused.headers.get('ratelimit-policy')).toBe('"default";q=2;w=60')
    expect(await refused.json()).toEqual({
      type: 'about:blank',
      title: 'Too Many Requests',
      status: 429,
      detail: 'Try again in 40 seconds',
    })
  })

  test('the window ends a fixed time after its first request', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const app = await make()
    expect(await statuses(app, '/things', 3)).toEqual([200, 200, 429])
    vi.advanceTimersByTime(59_999)
    expect(await statuses(app, '/things', 1)).toEqual([429])
    vi.advanceTimersByTime(1)
    expect(await statuses(app, '/things', 3)).toEqual([200, 200, 429])
  })

  test('goes through renderProblem, and keeps its headers', async () => {
    const app = await make({
      renderProblem: (problem, c) => c.json({ failed: problem.title }, problem.status as 429),
    })
    await statuses(app, '/things', 2)
    const refused = await app.request('/things', {}, ADA)
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({ failed: 'Too Many Requests' })
    expect(refused.headers.get('retry-after')).toBe('60')
  })

  test('the headers are on an error and on a Response of the handler, and not on a redirect', async () => {
    @Controller()
    class Mixed {
      @Get('raw')
      raw() {
        return new Response('raw')
      }
      @Get('fails')
      fails() {
        throw new Error('no')
      }
      @Get('away')
      @Redirect('/raw')
      away() {}
    }
    const app = await make({ controllers: [Mixed] }, { limit: 9 })
    expect((await app.request('/raw', {}, ADA)).headers.get('ratelimit')).toBe('"default";a=8;w=60')
    const failed = await app.request('/fails', {}, ADA)
    expect([failed.status, failed.headers.get('ratelimit')]).toEqual([500, '"default";a=7;w=60'])
    const redirect = await app.request('/away', {}, ADA)
    expect([redirect.status, redirect.headers.has('ratelimit')]).toEqual([302, false])
  })
})

describe('which limit', () => {
  test('the default is one count over the routes; a route with its own is counted apart', async () => {
    const app = await make()
    expect(await statuses(app, '/things', 1)).toEqual([200])
    expect(await statuses(app, '/things/other', 2)).toEqual([200, 429])
    expect(await statuses(app, '/things/strict', 2)).toEqual([200, 429])
    expect(await statuses(app, '/things/free', 5)).toEqual([200, 200, 200, 200, 200])
    const free = await app.request('/things/free', {}, ADA)
    expect(free.headers.has('ratelimit')).toBe(false)
    expect(await statuses(app, '/things', 1, BOB)).toEqual([200])
  })

  test('route over controller, controller over default', async () => {
    @Controller('a')
    @RateLimit({ limit: 3, window: 1000 })
    class A {
      @Get('one')
      one() {
        return 1
      }
      @Get('two')
      two() {
        return 2
      }
      @Get('own')
      @RateLimit({ limit: 1, window: 1000 })
      own() {
        return 3
      }
      @Get('free')
      @RateLimit(false)
      free() {
        return 4
      }
    }
    @Controller('b')
    @RateLimit(false)
    class B {
      @Get()
      get() {
        return 1
      }
      @Get('own')
      @RateLimit({ limit: 1, window: 1000 })
      own() {
        return 2
      }
    }
    const app = await make({ controllers: [A, B] })
    // One count for the controller.
    expect(await statuses(app, '/a/one', 2)).toEqual([200, 200])
    expect(await statuses(app, '/a/two', 2)).toEqual([200, 429])
    expect(await statuses(app, '/a/own', 2)).toEqual([200, 429])
    expect(await statuses(app, '/a/free', 4)).toEqual([200, 200, 200, 200])
    expect(await statuses(app, '/b', 4)).toEqual([200, 200, 200, 200])
    expect(await statuses(app, '/b/own', 2)).toEqual([200, 429])
    const policy = async (path: string) =>
      (await app.request(path, {}, ADA)).headers.get('ratelimit-policy')?.split(';')[0]
    // Clients can tell the limits apart, and learn no name of a class or a method.
    const names = [await policy('/a/one'), await policy('/a/own'), await policy('/b/own')]
    expect(new Set(names).size).toBe(3)
    for (const name of names) expect(name).toMatch(/^"limit-[0-9a-f]{8}"$/)
  })

  test('two controllers of one name do not share a count', async () => {
    const one = (path: string) => {
      @Controller(path)
      @RateLimit({ limit: 1, window: 1000 })
      class Same {
        @Get()
        get() {
          return path
        }
      }
      return Same
    }
    const app = await make({ controllers: [one('a'), one('b')] })
    expect(await statuses(app, '/a', 2)).toEqual([200, 429])
    expect(await statuses(app, '/b', 2)).toEqual([200, 429])

    // In another order, over the same store: each still has the count it had.
    const store = memoryStore()
    const [a, b] = [one('a'), one('b')]
    const first = await make({ controllers: [a, b] }, { store })
    const second = await make({ controllers: [b, a] }, { store })
    expect(await statuses(first, '/a', 1)).toEqual([200])
    expect(await statuses(second, '/b', 1)).toEqual([200])
    expect(await statuses(second, '/a', 1)).toEqual([429])
  })

  test('limits with one name share a count, and must be equal', async () => {
    const Strict = RateLimit({ name: 'sign "in" ü', limit: 2, window: 1000 })
    @Controller()
    class Accounts {
      @Get('login')
      @Strict
      login() {
        return 1
      }
      @Get('reset')
      @Strict
      reset() {
        return 2
      }
    }
    const app = await make({ controllers: [Accounts] })
    expect(await statuses(app, '/login', 1)).toEqual([200])
    expect(await statuses(app, '/reset', 2)).toEqual([200, 429])
    expect((await app.request('/login', {}, ADA)).headers.get('ratelimit-policy')).toBe(
      '"sign \\"in\\" _";q=2;w=1',
    )

    @Controller()
    class Differ {
      @Get('a')
      @RateLimit({ name: 'x', limit: 2, window: 1000 })
      a() {}
      @Get('b')
      @RateLimit({ name: 'X', limit: 3, window: 1000 })
      b() {}
    }
    await expect(make({ controllers: [Differ] })).rejects.toThrow('two rate limits are named "X"')
  })

  test('a limit that is not one is refused where it is written', () => {
    for (const wrong of [
      { limit: 0, window: 1000 },
      { limit: 1.5, window: 1000 },
      { limit: 1, window: Number.NaN },
      { limit: 1, window: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => RateLimit(wrong)).toThrow('hino: @RateLimit()')
      expect(() => rateLimit(wrong)).toThrow('hino: rateLimit()')
    }
  })
})

describe('whom it counts', () => {
  const forged = (n: number) => ({ headers: { 'x-forwarded-for': `6.6.6.${n}` } })

  test('a forged X-Forwarded-For changes nothing without a trusted proxy', async () => {
    const app = await make()
    const found: number[] = []
    for (let n = 0; n < 3; n++) found.push((await app.request('/things', forged(n), ADA)).status)
    expect(found).toEqual([200, 200, 429])
  })

  test('behind a trusted proxy the client is counted, and what it wrote itself is not believed', async () => {
    const app = await make({ trustProxy: ['10.0.0.0/8'] })
    const proxy = from('10.0.0.1')
    const send = async (client: string, n: number) =>
      (
        await app.request(
          '/things',
          { headers: { 'x-forwarded-for': `6.6.6.${n}, garbage, ${client}` } },
          proxy,
        )
      ).status
    expect([
      await send('203.0.113.1', 1),
      await send('203.0.113.1', 2),
      await send('203.0.113.1', 3),
    ]).toEqual([200, 200, 429])
    expect(await send('203.0.113.2', 4)).toBe(200)
  })

  test('IPv6 is counted by /64, and an IPv4 address in IPv6 form is IPv4', async () => {
    const app = await make()
    expect(await statuses(app, '/things', 2, from('2001:db8:1:2::1'))).toEqual([200, 200])
    expect(await statuses(app, '/things', 1, from('2001:db8:1:2:ffff::9'))).toEqual([429])
    expect(await statuses(app, '/things', 1, from('2001:db8:1:3::1'))).toEqual([200])
    expect(await statuses(app, '/things', 2, ADA)).toEqual([200, 200])
    expect(await statuses(app, '/things', 1, from('::ffff:203.0.113.1'))).toEqual([429])
  })

  test('requests without an address share one count, and the log says so once', async () => {
    const { lines, logger } = recorder()
    const app = await make({ logger }, { store: memoryStore() })
    expect(await statuses(app, '/things', 3, {})).toEqual([200, 200, 429])
    expect(lines.map(({ level, message }) => [level, message.slice(0, 45)])).toEqual([
      ['warn', 'The rate limit cannot tell clients apart: not'],
    ])
  })

  test('a key function counts the caller; without a value the address is counted', async () => {
    const app = await make({}, { key: async (c) => c.req.header('x-user') })
    const as = (user: string) => ({ headers: { 'x-user': user } })
    expect(await statuses(app, '/things', 3, ADA, as('ada'))).toEqual([200, 200, 429])
    expect(await statuses(app, '/things', 1, BOB, as('ada'))).toEqual([429])
    // The user "203.0.113.1" is not the address 203.0.113.1.
    expect(await statuses(app, '/things', 3, ADA, as('203.0.113.1'))).toEqual([200, 200, 429])
    expect(await statuses(app, '/things', 3, ADA)).toEqual([200, 200, 429])
    expect(await statuses(app, '/things', 3, BOB, as(''))).toEqual([200, 200, 429])
  })

  test('skip leaves requests out', async () => {
    const app = await make({}, { skip: (c) => c.req.path.endsWith('/other') })
    expect(await statuses(app, '/things/other', 4)).toEqual([200, 200, 200, 200])
    expect(await statuses(app, '/things', 3)).toEqual([200, 200, 429])
  })
})

describe('the order', () => {
  test('by address: before the middleware, the guards and the body', async () => {
    const calls: string[] = []
    @Controller('login')
    class Login {
      @Post('', { body: z.object({ name: z.string() }) })
      @Use(async (_c, next) => {
        calls.push('middleware')
        await next()
      })
      login() {
        calls.push('handler')
      }
    }
    const app = await make({
      controllers: [Login],
      guards: [
        () => {
          calls.push('guard')
          throw new UnauthorizedException()
        },
      ],
    })
    expect(await statuses(app, '/login', 4, ADA, { method: 'POST' })).toEqual([401, 401, 429, 429])
    expect(calls).toEqual(['middleware', 'guard', 'middleware', 'guard'])
  })

  test('by a function: after the guards and before validation, so it can use the caller', async () => {
    const calls: string[] = []
    @Controller('orders')
    class Orders {
      @Post('', { body: z.object({ name: z.string() }) })
      create() {
        calls.push('handler')
      }
      @Get()
      @Public()
      list() {
        return []
      }
      @Get('strict')
      @RateLimit({ limit: 1, window: 1000, key: 'address' })
      strict() {}
    }
    const app = await make(
      {
        controllers: [Orders],
        guards: [
          ({ c }) => {
            const user = c.req.header('authorization')
            if (!user) throw new UnauthorizedException()
            c.set('user', user)
            return true
          },
        ],
      },
      {
        key: (c) => {
          calls.push(`key ${c.get('user')}`)
          return c.get('user')
        },
      },
    )
    const as = (user: string) => ({ method: 'POST', headers: { authorization: user } })
    expect(await statuses(app, '/orders', 3, from('203.0.113.3'), { method: 'POST' })).toEqual([
      401, 401, 429,
    ])
    expect(calls).toEqual([])
    expect(await statuses(app, '/orders', 3, ADA, as('ada'))).toEqual([400, 400, 429])
    expect(await statuses(app, '/orders', 1, ADA, as('bob'))).toEqual([400])
    expect(calls).toEqual(['key ada', 'key ada', 'key ada', 'key bob'])
    // A public route has no caller: its address. A route may go back to the address.
    expect(await statuses(app, '/orders', 3, ADA)).toEqual([200, 200, 429])
    expect(await statuses(app, '/orders/strict', 2, ADA)).toEqual([401, 429])
  })
})

describe('the store', () => {
  test('two apps with one store share the count; one plugin in two apps does not', async () => {
    const store = memoryStore()
    const [a, b] = [await make({}, { store }), await make({}, { store })]
    expect(await statuses(a, '/things', 1)).toEqual([200])
    expect(await statuses(b, '/things', 2)).toEqual([200, 429])
    expect(await statuses(a, '/things', 1)).toEqual([429])

    const plugins = [rateLimit({ limit: 2, window: 60_000 })]
    const [c, d] = [await make({ plugins }), await make({ plugins })]
    expect(await statuses(c, '/things', 3)).toEqual([200, 200, 429])
    expect(await statuses(d, '/things', 1)).toEqual([200])
  })

  test('requests at the same time do not pass together', async () => {
    const inner = memoryStore()
    const store: RateLimitStore = {
      async hit(key, window, limit) {
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 5))
        return inner.hit(key, window, limit)
      },
    }
    const app = await make({}, { store, limit: 5 })
    const all = await Promise.all(Array.from({ length: 40 }, () => app.request('/things', {}, ADA)))
    expect(all.filter((response) => response.status === 200)).toHaveLength(5)
    expect(all.filter((response) => response.status === 429)).toHaveLength(35)
  })

  test('the memory store drops counts whose window has ended', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const remove = vi.spyOn(Map.prototype, 'delete')
    try {
      const store = memoryStore()
      for (let i = 0; i < 100; i++) store.hit(`k${i}`, 1000, 5)
      store.hit('long', 60_000, 5)
      vi.advanceTimersByTime(10_000)
      remove.mockClear()
      store.hit('new', 1000, 5)
      expect(remove).toHaveBeenCalledTimes(100)
      expect(store.hit('long', 60_000, 5)).toEqual({ count: 2, resetIn: 50_000 })
    } finally {
      remove.mockRestore()
    }
  })

  test('redisStore runs one script on the prefixed key', async () => {
    const calls: unknown[][] = []
    const redis = {
      eval: async (_script: string, ...rest: unknown[]) => {
        calls.push(rest)
        return [3, '250']
      },
    }
    expect(await redisStore(redis).hit('default:address:1.2.3.4', 1000, 5)).toEqual({
      count: 3,
      resetIn: 250,
    })
    await redisStore(redis, { prefix: 'shop:' }).hit('k', 5, 1)
    expect(calls).toEqual([
      [1, 'hino:rate-limit:default:address:1.2.3.4', 1000],
      [1, 'shop:k', 5],
    ])
  })

  const down: RateLimitStore = { hit: () => Promise.reject(new Error('down')) }

  test('a store that fails lets requests through, and is logged once a minute', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const { lines, logger } = recorder()
    const app = await make({ logger }, { store: down })
    expect(await statuses(app, '/things', 20)).toEqual(Array(20).fill(200))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ level: 'error', fields: { requests: 1, error: { message: 'down' } } })
    vi.advanceTimersByTime(60_000)
    await statuses(app, '/things', 1)
    expect(lines).toHaveLength(2)
    expect(lines[1]!.fields).toMatchObject({ requests: 20 })
  })

  test("with onStoreError: 'refuse' it is a 503, logged as seldom", async () => {
    const { lines, logger } = recorder()
    const app = await make({ logger }, { store: down, onStoreError: 'refuse' })
    expect(await statuses(app, '/things', 5)).toEqual([503, 503, 503, 503, 503])
    expect(await (await app.request('/things', {}, ADA)).json()).toEqual({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
      detail: 'The rate limit could not be checked',
    })
    expect(lines.map(({ level }) => level)).toEqual(['error'])
    expect(await statuses(app, '/things/free', 1)).toEqual([200])
  })

  test('a try that never comes to its end does not keep the store away for good', async () => {
    vi.useFakeTimers()
    const hit = vi.fn<RateLimitStore['hit']>(() => new Promise(() => {}))
    const app = await make({}, { store: { hit } })
    const first = app.request('/things', {}, ADA)
    await vi.advanceTimersByTimeAsync(1000)
    await first
    await vi.advanceTimersByTimeAsync(2000)
    // As when Cloudflare ends the request: its time limit goes with it.
    vi.spyOn(globalThis, 'setTimeout').mockReturnValueOnce(0 as never)
    void app.request('/things', {}, ADA)
    await vi.advanceTimersByTimeAsync(1000)
    expect(hit).toHaveBeenCalledTimes(2)
    hit.mockImplementation(() => ({ count: 100, resetIn: 1000 }))
    expect(await statuses(app, '/things', 1)).toEqual([200])
    await vi.advanceTimersByTimeAsync(1)
    expect(await statuses(app, '/things', 2)).toEqual([429, 429])
  })

  test('a store that does not answer, or answers nonsense, has failed', async () => {
    vi.useFakeTimers()
    const app = await make({}, { store: { hit: () => new Promise(() => {}) } })
    const pending = app.request('/things', {}, ADA)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await pending).status).toBe(200)

    const { lines, logger } = recorder()
    const wrong = await make({ logger }, { store: { hit: () => ({ count: Number.NaN, resetIn: 1 }) } })
    expect(await statuses(wrong, '/things', 1)).toEqual([200])
    expect(lines).toHaveLength(1)
  })

  test('the memory store is warned about at boot, unless it was asked for or limits nothing', async () => {
    const warnings = async (options: Partial<AppOptions>, limit: Partial<RateLimitOptions> = {}) => {
      const { lines, logger } = recorder()
      await make({ logger, ...options }, limit)
      return lines.map((line) => line.message)
    }
    expect(await warnings({})).toEqual([expect.stringContaining('rateLimit({ store: redisStore(redis) })')])
    expect(await warnings({}, { store: memoryStore() })).toEqual([])
    expect(await warnings({ controllers: [] })).toEqual([])
  })
})

describe('where it applies', () => {
  test('not to the health endpoints, to plain routes or to a path with no route', async () => {
    const app = await make({ health: { path: 'health', live: true, ready: true } }, { limit: 1 })
    app.hono.get('/plain', (c) => c.text('plain'))
    for (const path of ['/health', '/health/live', '/health/ready', '/plain']) {
      expect(await statuses(app, path, 3)).toEqual([200, 200, 200])
    }
    expect(await statuses(app, '/nowhere', 3)).toEqual([404, 404, 404])
  })

  test('to unknown paths when their guards are asked, so credentials are not tried there uncounted', async () => {
    const guards = [
      ({ c }: { c: Context }) => {
        if (c.req.header('authorization') !== 'right') throw new UnauthorizedException()
        return true
      },
    ]
    const app = await make({ guards, guardUnknownPaths: true, health: true })
    expect(await statuses(app, '/nowhere', 1)).toEqual([401])
    expect(await statuses(app, '/things/nowhere', 2)).toEqual([401, 429])
    expect(await statuses(app, '/health', 3)).toEqual([200, 200, 200])
    const right = { headers: { authorization: 'right' } }
    expect(await statuses(app, '/nowhere', 3, BOB, right)).toEqual([404, 404, 429])
  })

  test('to a mounted router, guarded or public, before its guards', async () => {
    const router = () => new Hono().post('/login', (c) => c.text('in'))
    const refuse = () => false
    const app = await make({
      mount: [
        { path: '/open', router: router(), public: true },
        { path: '/closed', router: router(), guards: [refuse] },
      ],
    })
    const post = { method: 'POST' }
    const first = await app.request('/open/login', post, ADA)
    expect([first.status, first.headers.get('ratelimit')]).toEqual([200, '"default";a=1;w=60'])
    // The default is one count, over mounted routers and controllers.
    expect(await statuses(app, '/closed/login', 2, ADA, post)).toEqual([403, 429])
    expect(await statuses(app, '/things', 1)).toEqual([429])
  })

  test('once for a request that a mounted router leaves to a controller below its path', async () => {
    const app = await make({ mount: [{ path: '/', router: new Hono(), public: true }] })
    expect(await statuses(app, '/things', 3)).toEqual([200, 200, 429])
  })

  test('by a function, to a mounted router: after its guards', async () => {
    const app = await make(
      {
        mount: [
          {
            path: '/m',
            router: new Hono().get('/', (c) => c.text('m')),
            guards: [({ c }) => c.set('user', 'ada') === undefined],
          },
        ],
      },
      { key: (c) => c.get('user') },
    )
    expect(await statuses(app, '/m', 2, ADA)).toEqual([200, 200])
    expect(await statuses(app, '/m', 1, BOB)).toEqual([429])
  })

  test('not to a preflight that cors() answers; an OPTIONS request that reaches a route counts', async () => {
    @Controller('any')
    class Any {
      @All()
      any() {
        return 'any'
      }
    }
    const preflight = {
      method: 'OPTIONS',
      headers: { origin: 'https://a.example', 'access-control-request-method': 'POST' },
    }
    const app = await make({ controllers: [Any], middleware: [cors()] })
    expect(await statuses(app, '/any', 4, ADA, preflight)).toEqual([204, 204, 204, 204])
    expect(await statuses(app, '/any', 3)).toEqual([200, 200, 429])
    // cors() is in front, so a browser can read the refusal.
    const refused = await app.request('/any', { headers: { origin: 'https://a.example' } }, ADA)
    expect([refused.status, refused.headers.get('access-control-allow-origin')]).toEqual([429, '*'])

    const bare = await make({ controllers: [Any] })
    expect(await statuses(bare, '/any', 3, ADA, preflight)).toEqual([200, 200, 429])
  })

  test('to a stream once, when it is opened', async () => {
    @Controller('feed')
    class Feed {
      @Get()
      @Sse()
      async *feed() {
        yield 1
        yield 2
      }
    }
    const app = await make({ controllers: [Feed] }, { limit: 1 })
    const response = await app.request('/feed', {}, ADA)
    expect(response.headers.get('ratelimit')).toBe('"default";a=0;w=60')
    expect(await response.text()).toContain('data: 2')
    expect(await statuses(app, '/feed', 1)).toEqual([429])
  })

  test.each(['path', 'header'] as const)('to the versions of a route together (%s)', async (type) => {
    @Controller('users')
    class Users {
      @Get()
      @Version(['1', '2'])
      @RateLimit({ limit: 2, window: 1000 })
      list() {
        return []
      }
      @Get()
      @Version('3')
      three() {
        return []
      }
    }
    const versioning = type === 'path' ? { type } : { type, header: 'x-version' }
    const app = await make({ controllers: [Users], versioning })
    const ask = async (version: string) =>
      (
        await app.request(
          type === 'path' ? `/v${version}/users` : '/users',
          { headers: { 'x-version': version } },
          ADA,
        )
      ).status
    expect([await ask('1'), await ask('2'), await ask('1'), await ask('2')]).toEqual([200, 200, 429, 429])
    expect([await ask('3'), await ask('3'), await ask('3')]).toEqual([200, 200, 429])
  })

  test('app.routes() and the OpenAPI document have the 429 of limited routes only', async () => {
    const app = await make({}, { onStoreError: 'refuse' })
    const { paths } = createOpenApiDocument(app, { info: { title: 'T', version: '1' } })
    const listed = (path: string) => Object.keys(paths[path]!.get!.responses as object)
    expect(listed('/things')).toEqual(['200', '429', '503'])
    expect(listed('/things/strict')).toEqual(['200', '429', '503'])
    expect(listed('/things/free')).toEqual(['200'])
    const plain = await createApp({ controllers: [StreamOnly], logger: false })
    expect(plain.routes().every((route) => route.problems === undefined)).toBe(true)
  })

  test('two versions that a header tells apart, in two controllers, are two limits', async () => {
    const version = (name: string) => {
      @Controller({ path: 'users', version: name })
      @RateLimit({ limit: 1, window: 1000 })
      class Users {
        @Get()
        list() {
          return name
        }
      }
      return Users
    }
    const app = await make({
      controllers: [version('1'), version('2')],
      versioning: { type: 'header', header: 'x-version' },
    })
    const as = (name: string) => ({ headers: { 'x-version': name } })
    expect(await statuses(app, '/users', 2, ADA, as('1'))).toEqual([200, 429])
    expect(await statuses(app, '/users', 2, ADA, as('2'))).toEqual([200, 429])
  })
})

describe('tool calls', () => {
  const note = { body: z.object({ text: z.string() }) }
  @Controller('notes')
  class Notes {
    @Post('', note)
    @Tool({ description: 'Adds a note' })
    create({ body }: Input<typeof note>) {
      return { text: body.text }
    }
  }
  const call = (id: number) => ({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name: 'notes_create', arguments: { text: 'é' } },
  })
  const send = async (app: App, client: string, body: unknown = call(1), headers = {}) => {
    const response = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-forwarded-for': client,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      from('10.0.0.1'),
    )
    expect(response.status).toBe(200)
    const answers = [await response.json()].flat() as Array<{
      result: { isError?: boolean; content: [{ text: string }] }
    }>
    return answers.map(({ result }) => (result.isError ? JSON.parse(result.content[0].text).status : 201))
  }
  const options = (rest: Partial<AppOptions> = {}, limit: Partial<RateLimitOptions> = {}) =>
    make(
      {
        controllers: [Notes],
        trustProxy: 1,
        bodyLimit: 1000,
        plugins: [rateLimit({ limit: 2, window: 60_000, ...limit }), mcp({ name: 't', version: '1' })],
        ...rest,
      },
      {},
    )

  /** The endpoint is a mounted router, which has the default limit. Without it only the calls are counted. */
  const callsOnly = { skip: (c: Context) => c.req.path === '/mcp' }

  test('one call counts once, for the client that sent it', async () => {
    const app = await options({}, callsOnly)
    expect([
      await send(app, '203.0.113.1'),
      await send(app, '203.0.113.1'),
      await send(app, '203.0.113.1'),
    ]).toEqual([[201], [201], [429]])
    expect(await send(app, '203.0.113.2')).toEqual([201])
    // The same count as over HTTP.
    const direct = await app.request(
      '/notes',
      { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.1' } },
      from('10.0.0.1'),
    )
    expect(direct.status).toBe(429)
  })

  test('also after the body limit has run, with a key function that falls back to the address', async () => {
    const app = await options({}, { ...callsOnly, key: () => undefined })
    expect([
      await send(app, '203.0.113.1'),
      await send(app, '203.0.113.1'),
      await send(app, '203.0.113.1'),
    ]).toEqual([[201], [201], [429]])
    expect(await send(app, '203.0.113.2')).toEqual([201])
  })

  test('also when the endpoint itself was counted, which then refuses the one too many itself', async () => {
    for (const rest of [{}, { guards: [() => true], guardUnknownPaths: true }]) {
      const app = await options(rest)
      expect([await send(app, '203.0.113.1'), await send(app, '203.0.113.1')]).toEqual([[201], [201]])
      const headers = { 'x-forwarded-for': '203.0.113.1' }
      const refused = await app.request('/mcp', { method: 'POST', headers }, from('10.0.0.1'))
      expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, expect.any(String)])
      expect(await send(app, '203.0.113.2')).toEqual([201])
    }
  })

  test('a limit by user holds for the calls of an endpoint without guards, from any address', async () => {
    const users = new WeakMap<Context, string>()
    const guards = [
      ({ c }: ExecutionContext) => {
        users.set(c, c.req.header('authorization') ?? '')
        return true
      },
    ]
    const key = (c: Context) => users.get(c)
    const plugins = [
      rateLimit({ limit: 2, window: 60_000, key }),
      mcp({ name: 't', version: '1', public: true }),
    ]
    const app = await options({ guards, plugins })
    // Each from an address of its own, by which the endpoint has counted it.
    const as = (user: string, client: string) => send(app, client, call(1), { authorization: user })
    expect([
      await as('ada', '203.0.113.1'),
      await as('ada', '203.0.113.2'),
      await as('ada', '203.0.113.3'),
      await as('bob', '203.0.113.4'),
    ]).toEqual([[201], [201], [429], [201]])
  })

  test('two calls in one request by user are two, and the endpoint has counted one of them', async () => {
    const app = await options({}, { key: () => 'ada' })
    expect(await send(app, '203.0.113.1', [call(1), call(2), call(3)])).toEqual([201, 201, 429])
  })

  test('a limit of the route is counted besides that of the endpoint, and its refusal is a result', async () => {
    @Controller('notes')
    class Few {
      @Post('', note)
      @RateLimit({ limit: 1, window: 60_000 })
      @Tool({ name: 'notes_create', description: 'Adds a note' })
      create({ body }: Input<typeof note>) {
        return { text: body.text }
      }
    }
    const app = await options({ controllers: [Few] }, { limit: 10 })
    expect([await send(app, '203.0.113.1'), await send(app, '203.0.113.1')]).toEqual([[201], [429]])
  })

  test('tools() in a handler counts for the request it is given', async () => {
    const app = await options()
    const [tool] = tools(app)
    app.hono.post('/chat', async (c) =>
      c.json(await tool!.execute({ text: 'a' }, { from: c, env: c.env }), 200),
    )
    const chat = async (client: string) => {
      const response = await app.request(
        '/chat',
        { method: 'POST', headers: { 'x-forwarded-for': client } },
        from('10.0.0.1'),
      )
      return ((await response.json()) as { status: number }).status
    }
    expect([await chat('1.1.1.1'), await chat('1.1.1.1'), await chat('1.1.1.1')]).toEqual([201, 201, 429])
    expect(await chat('1.1.1.2')).toBe(201)
  })
})

describe('without the plugin', () => {
  test('@RateLimit() stops the boot and says what to add; @RateLimit(false) does not', async () => {
    @Controller('a')
    @RateLimit({ limit: 1, window: 1000 })
    class Limited {
      @Get()
      get() {}
    }
    @Controller('b')
    @RateLimit(false)
    class Free extends Limited {}
    await expect(createTestApp({ controllers: [ThingController] })).rejects.toThrow(
      'hino: ThingController.strict: @RateLimit() needs rateLimit({ limit, window }) from hinojs/rate-limit in ' +
        "the `plugins` of the app. In a test, give createTestApp the app's `plugins` too.",
    )
    await expect(createTestApp({ controllers: [Limited] })).rejects.toThrow('hino: Limited: @RateLimit()')
    await (await createTestApp({ controllers: [Free] })).close()
    const plugins = [rateLimit({ limit: 1, window: 1000 })]
    await (await createTestApp({ controllers: [Limited, ThingController], plugins })).close()
  })

  test('the internals of the core are not exports', () => {
    for (const name of ['alreadyLogged', 'isLogged', 'arrive', 'madeFor', 'networkOf']) {
      expect(hino).not.toHaveProperty(name)
    }
  })
})

describe('the headers option', () => {
  test('false leaves out all but Retry-After', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // or a slow machine has 59 seconds left
    const app = await make({}, { headers: false })
    await statuses(app, '/things', 2)
    const refused = await app.request('/things', {}, ADA)
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60'])
    expect(refused.headers.has('ratelimit') || refused.headers.has('ratelimit-policy')).toBe(false)
  })
})

describe('what the guards refuse, with a key function', () => {
  @Controller('data')
  class Data {
    @Get()
    get() {
      return 'data'
    }
    @Get('open')
    @Public()
    open() {
      return 'open'
    }
    @Get('denied')
    denied() {
      throw new UnauthorizedException()
    }
  }
  let asked = 0
  // `ada` and `bob` are known, and `eve` too, but she may read nothing.
  const guard = ({ c }: ExecutionContext) => {
    asked++
    const user = c.req.header('authorization') ?? ''
    if (!['ada', 'bob', 'eve'].includes(user)) throw new UnauthorizedException()
    c.set('user', user)
    return user !== 'eve'
  }
  const guarded = (limit: Partial<RateLimitOptions> = {}, options: Partial<AppOptions> = {}) =>
    make(
      { controllers: [Data], guards: [guard], ...options },
      { limit: 3, key: (c) => c.get('user'), ...limit },
    )
  const as = (user: string) => ({ headers: { authorization: user } })

  test('used up, the address is refused in front of the guards, also with a right credential', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // or a slow machine has 59 seconds left
    const app = await guarded()
    // In use from the same address, and from another.
    expect(await statuses(app, '/data', 1, ADA, as('ada'))).toEqual([200])
    expect(await statuses(app, '/data', 1, BOB, as('bob'))).toEqual([200])
    asked = 0
    expect(await statuses(app, '/data', 5, ADA, as('guess'))).toEqual([401, 401, 401, 429, 429])
    expect(asked).toBe(3)
    for (const user of ['ada', 'bob']) {
      const right = await app.request('/data', as(user), ADA)
      expect([right.status, right.headers.get('retry-after')]).toEqual([429, '60'])
      expect(right.headers.get('ratelimit')).toBe('"default-refusals";a=0;w=60')
    }
    expect(asked).toBe(3)
    // Not another address, and not a route that no guard is in front of.
    expect(await statuses(app, '/data', 1, BOB, as('bob'))).toEqual([200])
    expect(await statuses(app, '/data/open', 1, ADA)).toEqual([200])
  })

  test('until the window ends', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const app = await guarded()
    expect(await statuses(app, '/data', 4, ADA, as('guess'))).toEqual([401, 401, 401, 429])
    vi.advanceTimersByTime(59_999)
    expect(await statuses(app, '/data', 1, ADA, as('ada'))).toEqual([429])
    vi.advanceTimersByTime(1)
    expect(await statuses(app, '/data', 1, ADA, as('ada'))).toEqual([200])
    expect(await statuses(app, '/data', 4, ADA, as('guess'))).toEqual([401, 401, 401, 429])
  })

  test('a 403 of a guard, and any refusal of the handler, block nobody', async () => {
    const app = await guarded()
    expect(await statuses(app, '/data', 5, ADA, as('eve'))).toEqual([403, 403, 403, 403, 403])
    expect(await statuses(app, '/data/denied', 4, ADA, as('ada'))).toEqual([401, 401, 401, 429])
    expect(await statuses(app, '/data', 1, ADA, as('bob'))).toEqual([200])
  })

  test('statuses says what counts', async () => {
    const app = await guarded({ refusals: { statuses: [401, 403] } })
    expect(await statuses(app, '/data', 2, ADA, as('eve'))).toEqual([403, 403])
    expect(await statuses(app, '/data', 2, ADA, as('guess'))).toEqual([401, 429])
  })

  test('refusals may have a limit of their own, or none', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const own = await guarded({ limit: 9, refusals: { limit: 1, window: 5000 } })
    expect(await statuses(own, '/data', 1, ADA, as('guess'))).toEqual([401])
    const refused = await own.request('/data', as('ada'), ADA)
    expect([refused.status, refused.headers.get('ratelimit-policy')]).toEqual([
      429,
      '"default-refusals";q=1;w=5',
    ])
    vi.advanceTimersByTime(5000)
    expect(await statuses(own, '/data', 1, ADA, as('ada'))).toEqual([200])

    const none = await guarded({ refusals: false })
    expect(await statuses(none, '/data', 8, ADA, as('guess'))).toEqual(Array(8).fill(401))
  })

  test('@RateLimit() has its own refusals, or those of the plugin', async () => {
    @Controller('a')
    @RateLimit({ limit: 9, window: 1000, refusals: false })
    class Off {
      @Get()
      get() {}
      @Get('one')
      @RateLimit({ limit: 9, window: 1000, refusals: { limit: 1 } })
      one() {}
      @Get('plugin')
      @RateLimit({ limit: 9, window: 1000 })
      plugin() {}
    }
    const app = await guarded({ refusals: { limit: 2 } }, { controllers: [Off] })
    expect(await statuses(app, '/a', 5, ADA, as('guess'))).toEqual([401, 401, 401, 401, 401])
    expect(await statuses(app, '/a/one', 2, ADA, as('guess'))).toEqual([401, 429])
    expect(await statuses(app, '/a/plugin', 3, ADA, as('guess'))).toEqual([401, 401, 429])

    for (const refusals of [{ limit: 0 }, { window: 0.5 }, { statuses: [] }, { statuses: [200] }]) {
      expect(() => RateLimit({ limit: 1, window: 1, refusals })).toThrow('hino: @RateLimit(): refusals')
      expect(() => rateLimit({ limit: 1, window: 1, refusals })).toThrow('hino: rateLimit(): refusals')
    }
  })

  describe('and guards that are slow', () => {
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const slow = (ms: number) => async (context: ExecutionContext) => {
      await pause(ms)
      return guard(context)
    }
    /** `stuck` never hears from the guard. */
    const stuck = ({ c }: ExecutionContext) => {
      asked++
      return c.req.header('authorization') === 'stuck' ? new Promise<boolean>(() => {}) : true
    }
    const burst = (app: App, user: string, times: number, address = ADA) =>
      Array.from({ length: times }, async () => (await app.request('/data', as(user), address)).status)

    beforeEach(() => {
      vi.useFakeTimers()
      asked = 0
    })

    // Twice the limit less one, and the limit again for each ten seconds that a guard takes.
    test.each([
      [300, 5],
      [1200, 5],
      [9000, 5],
      [15_000, 8],
      [25_000, 11],
    ])('of %i ms, a burst of guesses is bounded', async (ms, most) => {
      const app = await guarded({}, { guards: [slow(ms)] })
      const wrong = burst(app, 'guess', 100)
      const right = burst(app, 'ada', 1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await Promise.all(right)).toEqual([429])
      const all = await Promise.all(wrong)
      expect(all.filter((status) => status === 401).length).toBeGreaterThanOrEqual(3)
      expect(asked).toBeLessThanOrEqual(most)
      expect(all.filter((status) => status === 429)).toHaveLength(100 - asked)
    })

    test('ten callers behind one address all get in', async () => {
      const app = await guarded({ limit: 50, refusals: { limit: 5 } }, { guards: [slow(1200)] })
      const all = burst(app, 'ada', 10)
      await vi.advanceTimersByTimeAsync(2400)
      expect(await Promise.all(all)).toEqual(Array(10).fill(200))
    })

    test('for good hold their address for ten seconds at most', async () => {
      const app = await guarded({ limit: 50, key: () => 'n', refusals: { limit: 2 } }, { guards: [stuck] })
      void burst(app, 'stuck', 2)
      // Another address does not wait.
      expect(await statuses(app, '/data', 1, BOB, as('ada'))).toEqual([200])
      await vi.advanceTimersByTimeAsync(4000)
      const waiting = burst(app, 'ada', 5)
      await vi.advanceTimersByTimeAsync(6000)
      expect(await Promise.all(waiting)).toEqual(Array(5).fill(200))
      // No timer runs here: a request that waited would hang.
      expect(await statuses(app, '/data', 5, ADA, as('ada'))).toEqual(Array(5).fill(200))
      // And when nobody was there to wait.
      void burst(app, 'stuck', 2)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await statuses(app, '/data', 5, ADA, as('ada'))).toEqual(Array(5).fill(200))
    })

    test('who waits longer than that, or behind too many, is told to come again soon', async () => {
      const app = await guarded({ limit: 5000, key: () => 'n', refusals: { limit: 1 } }, { guards: [stuck] })
      void burst(app, 'stuck', 2)
      const late = app.request('/data', as('ada'), ADA)
      await vi.advanceTimersByTimeAsync(10_000)
      const refused = await late
      expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '1'])
      expect(refused.headers.has('ratelimit')).toBe(false)
      // The second one has the turn now.
      await vi.advanceTimersByTimeAsync(1000)
      const all = burst(app, 'ada', 1001)
      expect(await all.at(-1)).toBe(429)
      expect(asked).toBe(2)
      await vi.advanceTimersByTimeAsync(10_000)
      expect((await Promise.all(all)).filter((status) => status === 200)).toHaveLength(1000)
    })

    test('a client that leaves gives up its place', async () => {
      const app = await guarded({ limit: 50, refusals: { limit: 1 } }, { guards: [slow(1000)] })
      const first = burst(app, 'ada', 1)
      const leaves = new AbortController()
      const gone = Array.from({ length: 5 }, () =>
        app.request('/data', { ...as('ada'), signal: leaves.signal }, ADA),
      )
      const last = burst(app, 'ada', 1)
      await vi.advanceTimersByTimeAsync(500)
      leaves.abort()
      await Promise.all(gone)
      await vi.advanceTimersByTimeAsync(1500)
      expect(await Promise.all([...first, ...last])).toEqual([200, 200])
      expect(asked).toBe(2)
    })

    test('a guard that asks the app itself is answered, however many do, and its guesses count', async () => {
      let app: App
      const asks = async ({ c }: ExecutionContext) => {
        const user = c.req.header('authorization') ?? ''
        if (c.req.header('x-inner')) {
          asked++
          if (user !== 'ada') throw new UnauthorizedException()
          return true
        }
        const headers = { authorization: user, 'x-inner': '1' }
        const { status } = await app.request('/data', { headers }, ADA)
        if (status !== 200) throw new UnauthorizedException()
        return true
      }
      app = await guarded({ limit: 500, key: () => 'n', refusals: { limit: 2 } }, { guards: [asks] })
      // No timer runs here: one that waited for the request it was made for would hang.
      expect(await Promise.all(burst(app, 'ada', 20))).toEqual(Array(20).fill(200))
      asked = 0
      await Promise.all(burst(app, 'guess', 20))
      expect(asked).toBeLessThanOrEqual(3)
    })

    test('a handler that asks the app itself gets no more guesses through than anyone', async () => {
      let app: App
      @Controller('batch')
      class Batch {
        @Get()
        async get() {
          return Promise.all(burst(app, 'guess', 50))
        }
      }
      app = await guarded(
        { limit: 500, refusals: { limit: 3 } },
        { controllers: [Data, Batch], guards: [slow(100)] },
      )
      const batch = app.request('/batch', as('ada'), ADA)
      await vi.advanceTimersByTimeAsync(5000)
      const all = (await (await batch).json()) as number[]
      expect(all.filter((status) => status === 401).length).toBeLessThanOrEqual(5)
    })
  })

  test('many guesses at once are no more than twice the limit, and a right one among them is refused too', async () => {
    const store = memoryStore()
    const slow = async (context: ExecutionContext) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return guard(context)
    }
    const one = await guarded({ store }, { guards: [slow] })
    const two = await guarded({ store }, { guards: [slow] })
    asked = 0
    const burst = (app: App, user: string, times: number) =>
      Array.from({ length: times }, async () => (await app.request('/data', as(user), ADA)).status)
    const all = await Promise.all([
      ...burst(one, 'guess', 100),
      ...burst(one, 'ada', 1),
      ...burst(one, 'guess', 50),
    ])
    expect(all[100]).toBe(429)
    expect(asked).toBeGreaterThanOrEqual(3)
    expect(asked).toBeLessThanOrEqual(5)
    // An instance that has not heard of it lets no more than the limit reach its guards.
    asked = 0
    await Promise.all(burst(two, 'guess', 100))
    expect(asked).toBeLessThanOrEqual(3)
  })

  test('a request that meets one limit twice, at a mounted router and a controller, does not wait for itself', async () => {
    const mount = [{ path: '/data', router: new Hono() }]
    const app = await guarded({ limit: 9, refusals: { limit: 1 } }, { mount })
    vi.useFakeTimers({ toFake: ['setTimeout'] }) // one that waited would hang
    expect(await statuses(app, '/data', 2, ADA, as('ada'))).toEqual([200, 200])
  })

  test('many right requests at once all get through', async () => {
    const app = await guarded({ limit: 200, refusals: { limit: 2 } })
    const all = Array.from({ length: 100 }, async () => (await app.request('/data', as('ada'), ADA)).status)
    expect(await Promise.all(all)).toEqual(Array(100).fill(200))
  })

  test('a guard that asks a guarded route of the same limit is answered', async () => {
    let app: App
    const asks = async ({ c }: ExecutionContext) => {
      if (c.req.header('x-inner')) return true
      const inner = await app.request('/data', { headers: { 'x-inner': '1' } }, ADA)
      return inner.status === 200
    }
    app = await guarded({ limit: 1, key: (c) => c.req.header('x-inner') ?? 'outer' }, { guards: [asks] })
    expect(await statuses(app, '/data', 1, ADA)).toEqual([200])
  })

  test('instances share the count; a mounted router and unknown paths have it too', async () => {
    const store = memoryStore()
    const mount = [{ path: '/m', router: new Hono().get('/', (c) => c.text('m')) }]
    const a = await guarded({ store }, { mount, guardUnknownPaths: true })
    const b = await guarded({ store })
    expect(await statuses(a, '/m', 1, ADA, as('guess'))).toEqual([401])
    expect(await statuses(a, '/nowhere', 1, ADA, as('guess'))).toEqual([401])
    expect(await statuses(a, '/data', 2, ADA, as('guess'))).toEqual([401, 429])
    // The other instance learns it with the first refusal of its own.
    expect(await statuses(b, '/data', 2, ADA, as('guess'))).toEqual([401, 429])
  })

  test("with a store that is down, 'refuse' does not tell a wrong guess either", async () => {
    const down: RateLimitStore = { hit: () => Promise.reject(new Error('down')) }
    const strict = await guarded({ store: down, onStoreError: 'refuse' })
    expect(await statuses(strict, '/data', 2, ADA, as('guess'))).toEqual([503, 503])
    expect(await statuses(strict, '/data', 1, ADA, as('ada'))).toEqual([503])
    const open = await guarded({ store: down })
    expect(await statuses(open, '/data', 5, ADA, as('guess'))).toEqual([401, 401, 401, 401, 401])
  })

  test('a flood from other addresses does not let a refused one back in', async () => {
    const app = await guarded({ limit: 2, store: memoryStore({ max: 5 }) })
    expect(await statuses(app, '/data', 3, ADA, as('guess'))).toEqual([401, 401, 429])
    for (let i = 0; i < 50; i++) await app.request('/data', as('guess'), from(`198.51.100.${i}`))
    expect(await statuses(app, '/data', 1, ADA, as('ada'))).toEqual([429])
  })
})

describe('a store in trouble', () => {
  test('after a timeout it is left alone, and then one request at a time tries it', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    let calls = 0
    let answer: () => RateLimitCount | Promise<RateLimitCount> = () => new Promise(() => {})
    const store: RateLimitStore = {
      hit: () => {
        calls++
        return answer()
      },
    }
    const app = await make({}, { store })
    const first = app.request('/things', {}, ADA)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await first).status).toBe(200)
    // No timer runs here: a request that waited for the store would hang.
    expect(await statuses(app, '/things', 10)).toEqual(Array(10).fill(200))
    expect(calls).toBe(1)

    await vi.advanceTimersByTimeAsync(2000)
    const probe = app.request('/things', {}, ADA)
    expect(await statuses(app, '/things', 10)).toEqual(Array(10).fill(200))
    expect(calls).toBe(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await probe).status).toBe(200)

    answer = () => ({ count: 3, resetIn: 1000 })
    expect(await statuses(app, '/things', 1)).toEqual([200])
    await vi.advanceTimersByTimeAsync(2000)
    expect(await statuses(app, '/things', 3)).toEqual([429, 429, 429])
    expect(calls).toBe(5)
  })

  test('a clock that is set back does not make the rest longer', async () => {
    vi.useFakeTimers({ now: 10_000_000 })
    let fails = true
    const store: RateLimitStore = {
      hit: () => {
        if (fails) throw new Error('reset')
        return { count: 1, resetIn: 1000 }
      },
    }
    const app = await make({}, { store, onStoreError: 'refuse' })
    expect(await statuses(app, '/things', 3)).toEqual([503, 503, 503])
    fails = false
    vi.setSystemTime(Date.now() - 3_600_000)
    expect(await statuses(app, '/things', 1)).toEqual([503])
    vi.advanceTimersByTime(2000)
    expect(await statuses(app, '/things', 1)).toEqual([200])
  })

  test('after errors it is left alone from the third in a row; each failed call is answered', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    let calls = 0
    let fails = true
    const store: RateLimitStore = {
      hit: () => {
        calls++
        if (fails) throw new Error('reset')
        return { count: 1, resetIn: 1000 }
      },
    }
    const app = await make({}, { store, onStoreError: 'refuse' })
    expect(await statuses(app, '/things', 2)).toEqual([503, 503])
    fails = false
    expect(await statuses(app, '/things', 1)).toEqual([200])
    fails = true
    expect(await statuses(app, '/things', 3)).toEqual([503, 503, 503])
    expect(calls).toBe(6)
    fails = false
    expect(await statuses(app, '/things', 5)).toEqual(Array(5).fill(503))
    expect(calls).toBe(6)
    vi.advanceTimersByTime(2000)
    expect(await statuses(app, '/things', 2)).toEqual([200, 200])
    expect(calls).toBe(8)
  })

  test('may answer with any thenable', async () => {
    const inner = memoryStore()
    const store: RateLimitStore = {
      hit: (key, window, limit) => {
        const hit = inner.hit(key, window, limit) as RateLimitCount
        // biome-ignore lint/suspicious/noThenProperty: what some clients return in place of a promise
        return { then: (done: any) => done(hit) }
      },
    }
    expect(await statuses(await make({}, { store }), '/things', 3)).toEqual([200, 200, 429])
  })

  test('a window that was changed starts a count of its own', async () => {
    const store = memoryStore()
    const long = await make({}, { store, window: 3_600_000 })
    expect(await statuses(long, '/things', 3)).toEqual([200, 200, 429])
    const short = await make({}, { store, window: 1000 })
    const response = await short.request('/things', {}, ADA)
    expect([response.status, response.headers.get('ratelimit')]).toEqual([200, '"default";a=1;w=1'])
  })
})

describe('the memory store when it is full', () => {
  test('a flood of new keys does not take the place of one over its limit', () => {
    const store = memoryStore({ max: 10 })
    const hit = (key: string) => (store.hit(key, 60_000, 2) as RateLimitCount).count
    for (let i = 0; i < 3; i++) hit('blocked')
    hit('once')
    for (let i = 0; i < 100; i++) hit(`new${i}`)
    expect(hit('blocked')).toBe(4)
    expect(hit('once')).toBe(1)
    // The nine newest, of which `once` has taken the place of one.
    expect(hit('new99')).toBe(2)
    expect(hit('new50')).toBe(1)
  })

  test('what is over goes before a count that still runs', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const store = memoryStore({ max: 3 })
    const hit = (key: string, window: number) => (store.hit(key, window, 5) as RateLimitCount).count
    hit('long', 3_600_000)
    hit('a', 1000)
    hit('b', 1000)
    vi.advanceTimersByTime(1500)
    hit('c', 1000)
    expect(hit('long', 3_600_000)).toBe(2)
  })

  test('when all are over, the oldest goes; and max is a number of keys', () => {
    const store = memoryStore({ max: 2 })
    const hit = (key: string) => (store.hit(key, 60_000, 1) as RateLimitCount).count
    for (const key of ['a', 'a', 'b', 'b']) hit(key)
    expect(hit('c')).toBe(1)
    expect(hit('b')).toBe(3)
    expect(hit('a')).toBe(1)
    for (const max of [0, 1.5, Number.NaN]) expect(() => memoryStore({ max })).toThrow('memoryStore()')
  })
})

describe('with better-auth', () => {
  test("its routes have the default limit, in better-auth's own error shape", async () => {
    vi.useFakeTimers({ toFake: ['Date'] }) // or a slow machine has 59 seconds left
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      basePath: '/accounts',
      secret: 'a-secret-for-tests-only-0123456789abcdef',
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      emailAndPassword: { enabled: true },
      logger: { disabled: true },
    })
    const app = await make({
      plugins: [
        betterAuthPlugin({ auth: () => auth, bodyLimit: 200 }),
        rateLimit({ limit: 3, window: 60_000 }),
      ],
    })
    const signIn = (password: string) => ({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password }),
    })
    const path = '/accounts/sign-in/email'
    const wrong = await app.request(path, signIn('wrong-password'), ADA)
    expect([wrong.status, wrong.headers.get('ratelimit')]).toEqual([401, '"default";a=2;w=60'])
    const large = await app.request(path, signIn('x'.repeat(300)), ADA)
    expect([large.status, ((await large.json()) as { code: string }).code]).toEqual([
      413,
      'PAYLOAD_TOO_LARGE',
    ])
    expect((await app.request('/accounts/ok', {}, ADA)).status).toBe(200)

    const refused = await app.request(path, signIn('wrong-password'), ADA)
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60'])
    expect(refused.headers.get('content-type')).toContain('application/json')
    expect(await refused.json()).toEqual({ message: 'Try again in 60 seconds', code: 'TOO_MANY_REQUESTS' })
    // The one count of the default.
    expect(await statuses(app, '/things', 1)).toEqual([429])
  })
})
