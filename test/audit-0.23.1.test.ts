// One test for each bug that the second audit of the whole project found (0.23.1). What it
// found in `hinojs/drizzle` is in test/drizzle/additions.test.ts, and the shutdown timer of
// `listen()` in test/node/signals.test.ts.

import {
  BadRequestException,
  ConsoleLogger,
  Controller,
  createApp,
  Get,
  type Input,
  Post,
  Render,
  reply,
  VIEW_RENDERER,
} from 'hinojs'
import { RolesGuard, SignedIn } from 'hinojs/auth'
import { type BetterAuthInstance, betterAuthPlugin } from 'hinojs/better-auth'
import { createClient } from 'hinojs/client'
import { mcp, Tool, tools } from 'hinojs/mcp'
import { createOpenApiDocument } from 'hinojs/openapi'
import { memoryQueue } from 'hinojs/queue'
import { Interval, Timeout } from 'hinojs/schedule'
import { createTestApp } from 'hinojs/testing'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('tools', () => {
  @Controller('orgs')
  class OrgController {
    @Get(':org/members')
    @Tool({ description: 'Lists the members of an organisation.' })
    members({ params }: Input) {
      return { org: params.org }
    }

    // Not a tool, and the path that is left when `:org` is left out.
    @Get('members')
    everyone() {
      return { everyone: true }
    }

    @Get('by-name/:name?')
    @Tool({ description: 'Finds organisations, by name when one is given.' })
    find({ params }: Input) {
      return { name: params.name ?? null }
    }
  }

  test('a tool call without a required path argument is refused, and reaches no other route', async () => {
    const app = await createTestApp({ controllers: [OrgController] })
    const named = (name: string) => tools(app).find((tool) => tool.name === name)!

    for (const input of [{}, { org: undefined }, { org: null }, { org: '' }]) {
      const result = await named('org_members').execute(input)
      expect(result).toEqual({
        status: 400,
        isError: true,
        data: {
          type: 'about:blank',
          title: 'Bad Request',
          status: 400,
          detail: 'The argument "org" is required: it is a part of the path',
        },
      })
    }
    expect((await named('org_members').execute({ org: 'acme' })).data).toEqual({ org: 'acme' })
    // A parameter that the route marks with `?` may still be left out.
    expect((await named('org_find').execute({})).data).toEqual({ name: null })
    expect((await named('org_find').execute({ name: 'acme' })).data).toEqual({ name: 'acme' })
    await app.close()
  })

  test('the MCP endpoint reads a body up to its limit', async () => {
    const call = (app: { request: (path: string, init: RequestInit) => Response | Promise<Response> }) =>
      app.request('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: { pad: 'x'.repeat(2_000) },
        }),
      })
    const boot = (limit?: number | false) =>
      createTestApp({
        controllers: [OrgController],
        plugins: [mcp({ name: 't', version: '1', ...(limit === undefined ? {} : { bodyLimit: limit }) })],
      })

    const small = await boot(500)
    const refused = await call(small)
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32600, message: 'The request body is too large.' },
      id: null,
    })
    // 1 MB by default, and no limit with `false`.
    expect((await call(await boot())).status).toBe(200)
    expect((await call(await boot(false))).status).toBe(200)
  })
})

describe('the client', () => {
  test('a path parameter cannot make "//", which at the start of a path is another host', async () => {
    const asked: string[] = []
    const client = createClient<never>(
      { files: { get: { method: 'GET', path: '/*' }, one: { method: 'GET', path: '/users/:id/files/*' } } },
      {
        fetch: (url) => {
          asked.push(url)
          return new Response('{}', { headers: { 'content-type': 'application/json' } })
        },
      },
    ) as unknown as Record<
      string,
      Record<string, (input: { params: Record<string, string> }) => Promise<unknown>>
    >

    await expect(client.files!.get!({ params: { path: '/evil.example/steal' } })).rejects.toThrow(
      /cannot be empty, or start or end with "\/"/,
    )
    await expect(client.files!.one!({ params: { id: '', path: 'a' } })).rejects.toThrow(/cannot be empty/)
    await expect(client.files!.one!({ params: { id: '7', path: 'a//b' } })).rejects.toThrow(/"\/\/"/)

    await client.files!.get!({ params: { path: 'a/b.txt' } })
    // The whole of a wildcard may be empty: that is the path in front of it.
    await client.files!.one!({ params: { id: '7', path: '' } })
    expect(asked).toEqual(['/a/b.txt', '/users/7/files/'])
  })
})

describe('problems', () => {
  test("a field of an exception cannot replace the problem's status, type or title", async () => {
    const problem = new BadRequestException({
      status: 200,
      title: 'Fine',
      type: 'x',
      code: 'E1',
    }).getResponse()
    expect(problem).toEqual({ type: 'about:blank', title: 'Bad Request', status: 400, code: 'E1' })

    @Controller()
    class Thrower {
      @Get('bad')
      bad() {
        throw new BadRequestException({ status: 200, detail: 'no' })
      }

      @Get('typed')
      typed() {
        throw new BadRequestException('no', { headers: { 'Content-Type': 'text/plain', 'x-reason': 'r' } })
      }

      @Get('page')
      @Render('page')
      page() {
        throw new BadRequestException('no', { headers: { 'Content-Type': 'text/plain' } })
      }
    }
    const app = await createTestApp({
      controllers: [Thrower],
      providers: [
        { provide: VIEW_RENDERER, useValue: { render: () => '<p>bad</p>', errorView: () => 'error' } },
      ],
    })
    expect((await app.request('/bad')).status).toBe(400)

    // One content type, whatever the case of the header's name.
    const typed = await app.request('/typed')
    expect(typed.headers.get('content-type')).toBe('application/problem+json')
    expect(typed.headers.get('x-reason')).toBe('r')
    const page = await app.request('/page', { headers: { accept: 'text/html' } })
    expect(page.headers.get('content-type')).toBe('text/html; charset=UTF-8')
  })
})

describe('better-auth', () => {
  /** A stand-in whose session is always renewed: every read has a cookie to send. */
  const renewing = (): BetterAuthInstance => ({
    handler: async () => new Response('auth'),
    api: {
      getSession: async () => ({
        headers: new Headers({ 'set-cookie': 'session=renewed; Path=/; HttpOnly' }),
        response: { user: { role: 'user' }, session: {} },
      }),
    },
    $context: Promise.resolve({ options: {} }),
    $Infer: { Session: {} },
  })

  test('the cookie of a renewed session is sent with every kind of response', async () => {
    @Controller()
    class Routes {
      @Get('json')
      json() {
        return { ok: true }
      }

      @Get('raw')
      raw() {
        return new Response('raw')
      }

      @Get('fetched')
      fetched() {
        // As a response that came from `fetch`: its headers cannot be changed.
        return Response.redirect('http://localhost/elsewhere')
      }

      @Get('refused')
      refused() {
        throw new BadRequestException('no')
      }
    }
    const app = await createTestApp({
      controllers: [Routes],
      plugins: [betterAuthPlugin({ auth: renewing })],
      guards: [SignedIn, RolesGuard],
    })
    for (const [path, status] of [
      ['/json', 200],
      ['/raw', 200],
      ['/fetched', 302],
      ['/refused', 400],
    ] as const) {
      const response = await app.request(path)
      expect([path, response.status]).toEqual([path, status])
      // Once, also where the response took it from the context already.
      expect([path, response.headers.getSetCookie()]).toEqual([path, ['session=renewed; Path=/; HttpOnly']])
    }
    expect(await (await app.request('/raw')).text()).toBe('raw')
  })
})

describe('the console logger', () => {
  test('a field that throws when it is read does not make the logger throw', () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
    const bad = {
      get boom(): never {
        throw new Error('getter threw')
      },
    }
    const inherited = Object.create({ fromPrototype: 1 }) as Record<string, unknown>
    inherited.own = 2

    expect(() => new ConsoleLogger().info('row', { bad })).not.toThrow()
    new ConsoleLogger().info('fields', inherited)

    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: 'info',
      message: 'row',
      logError: 'The fields could not be written: getter threw',
    })
    // Only the fields of the object itself are written.
    expect(JSON.parse(lines[1]!)).toMatchObject({ message: 'fields', own: 2 })
    expect(JSON.parse(lines[1]!)).not.toHaveProperty('fromPrototype')
  })
})

describe('the health endpoint', () => {
  test('the single endpoint says that the app is closing, and asks no check', async () => {
    let checks = 0
    const app = await createApp({ logger: false, health: true })
    const health = vi.spyOn(app, 'health').mockImplementation(async () => {
      checks++
      return { status: 'ok', checks: {} }
    })
    expect((await app.request('/health')).status).toBe(200)
    expect(checks).toBe(1)

    app.beginShutdown()
    const closing = await app.request('/health')
    expect([closing.status, await closing.json()]).toEqual([503, { status: 'closing', checks: {} }])
    expect(checks).toBe(1)
    health.mockRestore()
    await app.close()
  })
})

describe('the memory queue', () => {
  test('an id belongs to its queue, and a job without one never takes the id of another', async () => {
    const adapter = memoryQueue()
    const ran: string[] = []
    const options = { attempts: 1, backoff: 0 }
    for (const queue of ['q1', 'q2']) {
      await adapter.consume(queue, { concurrency: 1 }, async (job) => {
        ran.push(`${queue}:${job.payload as string}`)
      })
    }

    await adapter.add('q1', 'first', { ...options, id: '1', delay: 20 })
    // Its id would have been "1", which is taken.
    const auto = await adapter.add('q1', 'no id', options)
    await adapter.add('q2', 'other queue', { ...options, id: '1' })
    // The same id in the same queue, while the first job waits, is still one job.
    await adapter.add('q1', 'again', { ...options, id: '1' })
    await adapter.idle()

    expect(auto.id).not.toBe('1')
    expect(ran.sort()).toEqual(['q1:first', 'q1:no id', 'q2:other queue'])
  })

  test('closing frees the ids of delayed jobs, and lets idle() end', async () => {
    const adapter = memoryQueue()
    const ran: string[] = []
    await adapter.consume('q', { concurrency: 1 }, async (job) => {
      ran.push(job.payload as string)
    })
    await adapter.add('q', 'late', { attempts: 1, backoff: 0, id: 'a', delay: 60_000 })
    const idle = adapter.idle()
    await adapter.close()
    await idle

    await adapter.add('q', 'now', { attempts: 1, backoff: 0, id: 'a' })
    await adapter.idle()
    expect(ran).toEqual(['now'])
  })
})

describe('schedules', () => {
  test('a time that a timer cannot keep is refused where it is written', () => {
    const month = 30 * 24 * 60 * 60 * 1000
    expect(() => Interval(month)).toThrow(
      `hino: @Interval(${month}): the time is a number of milliseconds from 1 to 2147483647, ` +
        'which is about 24 days. For a longer one, use @Cron().',
    )
    for (const ms of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => Interval(ms)).toThrow(/@Interval\(/)
      expect(() => Timeout(ms)).toThrow(/@Timeout\(/)
    }
    expect(() => Interval(1)).not.toThrow()
    expect(() => Timeout(2_147_483_647)).not.toThrow()
  })
})

describe('the OpenAPI document', () => {
  test('a response that the route declares keeps its schema', async () => {
    const contract = {
      body: z.object({ name: z.string() }),
      responses: {
        201: z.object({ id: z.number() }),
        400: z.object({ myError: z.string() }),
      },
    }
    @Controller('things')
    class ThingController {
      @Post('', contract)
      add() {
        return reply(201, { id: 1 })
      }

      @Post('plain', { body: contract.body })
      plain() {}
    }
    const app = await createTestApp({ controllers: [ThingController] })
    const document = createOpenApiDocument(app, { info: { title: 't', version: '1' } }) as unknown as {
      paths: Record<string, { post: { responses: Record<string, unknown> } }>
    }
    const own = JSON.stringify(document.paths['/things']!.post.responses['400'])
    expect(own).toContain('myError')
    expect(own).not.toContain('ValidationProblem')
    // A route that declares none still has the one for a request that fails validation.
    expect(JSON.stringify(document.paths['/things/plain']!.post.responses['400'])).toContain(
      'ValidationProblem',
    )
  })
})
