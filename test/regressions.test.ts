// One test for each mistake that a review of the whole project found, so that none comes back.
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createClient } from '../src/client/index.js'
import {
  App,
  Controller,
  createToken,
  Get,
  type HealthIndicator,
  Injectable,
  type Input,
  inject,
  type LogFields,
  type OnRequestEnd,
  Render,
  Scope,
  Sse,
  Use,
  VIEW_RENDERER,
  type ViewRenderer,
} from '../src/index.js'
import { Tool, tools } from '../src/mcp/index.js'
import { createTestApp } from '../src/testing/index.js'

const soon = (ms: number) => new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), ms))

describe('error pages', () => {
  const renderer: ViewRenderer = {
    render: (view, data) => `<h1>${view} ${String(data.status ?? '')}</h1>`,
    errorView: () => 'error',
  }
  const feed = { query: z.object({ limit: z.coerce.number() }) }
  const shared = async (_c: unknown, next: () => Promise<void>) => next()

  @Controller('posts')
  class PostController {
    @Get('feed', feed)
    feed({ query }: Input<typeof feed>) {
      return { limit: query.limit }
    }

    @Get('broken/page')
    @Render('post')
    broken(): object {
      throw new Error('on purpose')
    }

    // Its pattern also matches `/posts/feed`.
    @Get(':slug')
    @Use(shared, shared)
    @Render('post')
    show() {
      return {}
    }
  }

  @Controller('api')
  class ApiController {
    @Get('things', feed)
    @Use(shared, shared)
    things({ query }: Input<typeof feed>) {
      return { limit: query.limit }
    }
  }

  const build = () =>
    createTestApp({
      controllers: [PostController, ApiController],
      providers: [{ provide: VIEW_RENDERER, useValue: renderer }],
    })

  test('an error on a JSON route is a problem document, also when a page route matches the path', async () => {
    const app = await build()
    const response = await app.request('/posts/feed?limit=x')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain('application/problem+json')
    await app.close()
  })

  test('and also when the JSON route shares a middleware function with a page route', async () => {
    const app = await build()
    const response = await app.request('/api/things?limit=x')

    expect(response.headers.get('content-type')).toContain('application/problem+json')
    await app.close()
  })

  test('an error on a page route is still a page', async () => {
    const app = await build()
    const response = await app.request('/posts/broken/page')

    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toBe('<h1>error 500</h1>')
    await app.close()
  })
})

describe('the request scope', () => {
  test('ends when the result does not match the response schema, on a route without middleware', async () => {
    const ended: unknown[] = []

    @Injectable({ scope: Scope.REQUEST })
    class Unit implements OnRequestEnd {
      onRequestEnd(error?: unknown) {
        ended.push(error)
      }
    }

    const result = { response: z.object({ id: z.number() }) }

    @Controller('units')
    class UnitController {
      private app = inject(App)

      @Get('now', result)
      now(_input: Input<typeof result>, c: Parameters<App['resolve']>[1]): unknown {
        this.app.resolve(Unit, c)
        return { id: 'not a number' }
      }

      @Get('later', result)
      async later(_input: Input<typeof result>, c: Parameters<App['resolve']>[1]): Promise<unknown> {
        this.app.resolve(Unit, c)
        return { id: 'not a number' }
      }
    }

    const app = await createTestApp({ controllers: [UnitController] })

    expect((await app.request('/units/now')).status).toBe(500)
    expect((await app.request('/units/later')).status).toBe(500)
    expect(ended).toHaveLength(2)
    expect(ended.every((error) => error instanceof Error)).toBe(true)
    await app.close()
  })
})

describe('a handler that a decorator wrapped', () => {
  test('gets its input and the context on a route without guards and schemas', async () => {
    /** As a project's own decorator would: the method it returns declares no parameters. */
    function wrapped<This, Args extends unknown[], Result>(
      method: (this: This, ...args: Args) => Result,
      _context: ClassMethodDecoratorContext,
    ) {
      return function (this: This, ...args: Args): Result {
        return method.apply(this, args)
      }
    }

    @Controller('wrapped')
    class WrappedController {
      @Get(':id')
      @wrapped
      get({ params }: Input, c: { req: { method: string } }) {
        return { id: params.id, method: c.req.method }
      }
    }

    const app = await createTestApp({ controllers: [WrappedController] })
    const response = await app.request('/wrapped/7')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '7', method: 'GET' })
    await app.close()
  })
})

describe('a value provider that another one replaces', () => {
  test('takes no part in the lifecycle', async () => {
    const calls: string[] = []
    const hooks = (name: string) => ({
      onApplicationBootstrap: () => void calls.push(`${name} bootstrap`),
      checkHealth: () => void calls.push(`${name} health`),
      onApplicationShutdown: () => void calls.push(`${name} shutdown`),
    })
    const Mailer = createToken<object>('Mailer')
    const real = hooks('real')
    const fake = hooks('fake')

    const app = await createTestApp({
      providers: [{ provide: Mailer, useValue: real }],
      overrides: [{ provide: Mailer, useValue: fake }],
    })
    await app.health()
    await app.close()

    expect(app.instances()).not.toContain(real)
    expect(calls).toEqual(['fake bootstrap', 'fake health', 'fake shutdown'])
  })

  test('stays when another token still gives it', async () => {
    const value = { name: 'shared' }
    const First = createToken<object>('First')
    const Second = createToken<object>('Second')

    const app = await createTestApp({
      providers: [
        { provide: First, useValue: value },
        { provide: Second, useValue: value },
      ],
      overrides: [{ provide: First, useValue: { name: 'other' } }],
    })

    expect(app.instances()).toContain(value)
    await app.close()
  })
})

describe('a stream that has sent no event yet', () => {
  test('is told to stop when the app closes', async () => {
    let finished = false

    @Controller('quiet')
    class QuietController {
      @Get()
      @Sse()
      async *wait({ signal }: Input): AsyncGenerator<never> {
        try {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve()
            else signal.addEventListener('abort', () => resolve(), { once: true })
          })
        } finally {
          finished = true
        }
      }
    }

    const app = await createTestApp({ controllers: [QuietController] })
    const pending = Promise.resolve(app.request('/quiet'))
    await soon(20)
    await app.close()
    const response = await Promise.race([pending, soon(500)])

    expect(response).not.toBe('late')
    expect(finished).toBe(true)
    expect((response as Response).status).toBe(200)
  })
})

describe('the client', () => {
  test('a group of it can be awaited and returned from an async function', async () => {
    const client = createClient<{ users: typeof Object }>(
      { users: { list: { method: 'GET', path: '/users' } } },
      { fetch: () => new Response('[]', { headers: { 'content-type': 'application/json' } }) },
    )
    const group = async () => client.users

    const users = await Promise.race([group(), soon(200)])

    expect(users).not.toBe('late')
    expect(users).toBe(client.users)
  })
})

describe('tools', () => {
  test('two controllers with the same class name both have their tools', async () => {
    const make = (path: string, name: string) => {
      @Controller(path)
      class UserController {
        @Get()
        @Tool({ name, description: 'Lists the users.' })
        list() {
          return []
        }
      }
      return UserController
    }

    const app = await createTestApp({
      controllers: [make('admin/users', 'admin_users'), make('users', 'users')],
    })

    expect(tools(app).map((tool) => tool.name)).toEqual(['admin_users', 'users'])
    await app.close()
  })
})

describe('security', () => {
  test('a tool call cannot leave its route with "." or ".." as a path argument', async () => {
    @Controller('orgs')
    class OrgController {
      @Get(':org/members')
      @Tool({ description: 'Lists the members of an organisation.' })
      members({ params }: Input) {
        return { org: params.org }
      }
    }

    // Not a tool: an agent that has the tools must not reach it.
    @Controller('members')
    class MemberController {
      @Get()
      all() {
        return { everyone: true }
      }
    }

    const app = await createTestApp({ controllers: [OrgController, MemberController] })
    const [tool] = tools(app)

    expect((await tool!.execute({ org: 'acme' })).data).toEqual({ org: 'acme' })
    for (const org of ['..', '.']) {
      const result = await tool!.execute({ org })
      expect([result.status, result.isError]).toEqual([400, true])
      expect(result.data).toMatchObject({ status: 400, title: 'Bad Request' })
    }
    await app.close()
  })

  test('the client refuses "." and ".." as a path parameter', async () => {
    const asked: string[] = []
    const client = createClient<{ files: typeof Object }>(
      { files: { get: { method: 'GET', path: '/users/:id/files/*' } } },
      {
        fetch: (url) => {
          asked.push(url)
          return new Response('{}', { headers: { 'content-type': 'application/json' } })
        },
      },
    ) as unknown as { files: { get(input: { params: Record<string, string> }): Promise<unknown> } }

    await client.files.get({ params: { id: '7', path: 'a/b.txt' } })
    for (const params of [
      { id: '..', path: 'a' },
      { id: '7', path: 'a/../../admin' },
      { id: '7', path: './a' },
    ]) {
      await expect(client.files.get({ params })).rejects.toThrow(/path parameter/)
    }
    expect(asked).toEqual(['/users/7/files/a/b.txt'])
  })

  test('the health endpoint does not show the message of a failed check, and the log has it', async () => {
    const logged: Array<[string, LogFields | undefined]> = []
    const log = (message: string, fields?: LogFields) => void logged.push([message, fields])

    @Injectable()
    class Database implements HealthIndicator {
      checkHealth(): never {
        throw new Error('connect ECONNREFUSED 10.0.0.5:5432')
      }
    }

    const app = await createTestApp({
      providers: [Database],
      health: true,
      logger: { debug: log, info: log, warn: log, error: log },
    })
    const response = await app.request('/health')
    const text = await response.text()

    expect(response.status).toBe(503)
    expect(JSON.parse(text)).toEqual({ status: 'error', checks: { Database: { status: 'down' } } })
    expect(text).not.toContain('10.0.0.5')
    expect(logged).toContainEqual([
      'Health check failed',
      {
        check: 'Database',
        error: expect.objectContaining({ message: 'connect ECONNREFUSED 10.0.0.5:5432' }),
      },
    ])
    await app.close()
  })
})
