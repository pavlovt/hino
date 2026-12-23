import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  BodyLimit,
  Controller,
  createApp,
  ForbiddenException,
  Get,
  type GuardFunction,
  HttpException,
  Post,
  type ProblemRenderer,
  TooManyRequestsException,
  UseGuards,
  ValidationException,
} from '../../src/index.js'

const CODES = new Map([
  [400, 'invalid'],
  [403, 'forbidden'],
  [404, 'not_found'],
  [413, 'too_large'],
  [429, 'slow_down'],
  [500, 'internal'],
])

// An API whose clients read `{ error: 'code' }`.
const renderProblem: ProblemRenderer = (problem, _c, error) => {
  const body: Record<string, unknown> = { error: CODES.get(problem.status) ?? 'error' }
  if (error instanceof ValidationException)
    body.issues = error.issues.map((issue) => `${issue.in}.${issue.path}`)
  return Response.json(body, { status: problem.status })
}

const refuse: GuardFunction = () => false

@Controller('notes')
class NoteController {
  @Post('', { body: z.object({ text: z.string() }) })
  create() {
    return { ok: true }
  }

  @Get('secret')
  @UseGuards(refuse)
  secret() {
    return 'hidden'
  }

  @Get('thrown')
  thrown() {
    throw new ForbiddenException('No')
  }

  @Get('busy')
  busy() {
    throw new TooManyRequestsException('Later', { headers: { 'retry-after': '5' } })
  }

  @Get('broken')
  broken() {
    throw new Error('the database password is hunter2')
  }

  @Post('small')
  @BodyLimit(4)
  async small(_input: unknown, c: Context) {
    return { text: await c.req.text() }
  }
}

const boot = (options: { renderProblem?: ProblemRenderer } = { renderProblem }) =>
  createApp({ controllers: [NoteController], logger: false, ...options })

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

describe('renderProblem', () => {
  test('a request that fails its schema, with the issues of the exception', async () => {
    const app = await boot()
    const response = await app.request('/notes', post({ text: 1 }))
    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual({ error: 'invalid', issues: ['body.text'] })
  })

  test('a guard that refuses, and an exception from a handler', async () => {
    const app = await boot()
    for (const path of ['/notes/secret', '/notes/thrown']) {
      const response = await app.request(path)
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'forbidden' })
    }
  })

  test('a path with no route, where there is no error', async () => {
    const seen: unknown[] = []
    const app = await boot({
      renderProblem: (problem, c, error) => {
        seen.push(error)
        return renderProblem(problem, c, error)
      },
    })
    const response = await app.request('/nowhere')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
    expect(seen).toEqual([undefined])
  })

  test('a body over the limit', async () => {
    const app = await boot()
    const response = await app.request('/notes/small', post('far too long'))
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'too_large' })
  })

  test('an unknown error stays without its message', async () => {
    const app = await boot()
    const response = await app.request('/notes/broken')
    expect(response.status).toBe(500)
    expect(await response.text()).toBe('{"error":"internal"}')
  })

  test("the exception's headers are added to the response", async () => {
    const app = await boot()
    const response = await app.request('/notes/busy')
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('5')
    expect(await response.json()).toEqual({ error: 'slow_down' })
  })

  test('returning nothing leaves the problem document', async () => {
    const app = await boot({
      renderProblem: (problem) => (problem.status === 404 ? new Response(null, { status: 404 }) : undefined),
    })
    const thrown = await app.request('/notes/thrown')
    expect(thrown.headers.get('content-type')).toBe('application/problem+json')
    expect(thrown.status).toBe(403)
    expect((await app.request('/nowhere')).headers.get('content-type')).toBeNull()
  })

  test('a renderer that throws falls back to the problem document', async () => {
    const app = await boot({
      renderProblem: () => {
        throw new Error('broken renderer')
      },
    })
    const response = await app.request('/notes/thrown')
    expect(response.status).toBe(403)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
  })

  test('it is given the exception that mapError returned', async () => {
    class OutOfStock extends Error {}
    @Controller('shop')
    class ShopController {
      @Get('buy')
      buy() {
        throw new OutOfStock()
      }
    }
    const app = await createApp({
      controllers: [ShopController],
      logger: false,
      mapError: (error) => (error instanceof OutOfStock ? new HttpException('Gone for now', 409) : undefined),
      renderProblem: (problem, _c, error) =>
        Response.json(
          { status: problem.status, mapped: error instanceof HttpException },
          { status: problem.status },
        ),
    })
    expect(await (await app.request('/shop/buy')).json()).toEqual({ status: 409, mapped: true })
  })
})

describe('routes that come from data', () => {
  // A controller per entry of a list: the class is made in a function, with its decorators.
  test('a class made in a function has its own routes', async () => {
    const make = (name: string, answer: string) => {
      @Controller(name)
      class Made {
        @Get('hello')
        hello() {
          return { answer }
        }
      }
      return Made
    }
    const app = await createApp({ controllers: [make('one', 'first'), make('two', 'second')], logger: false })
    expect(await (await app.request('/one/hello')).json()).toEqual({ answer: 'first' })
    expect(await (await app.request('/two/hello')).json()).toEqual({ answer: 'second' })
    expect(app.routes().map((route) => route.path)).toEqual(['/one/hello', '/two/hello'])
  })
})
