import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { ClientError, createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  ConflictException,
  Controller,
  createApp,
  Delete,
  Get,
  type Input,
  NotFoundException,
  Post,
} from '../../src/index.js'

const User = z.object({ id: z.number(), email: z.email(), createdAt: z.date() })
const getUser = { params: z.object({ id: z.coerce.number() }), response: User }
const listUsers = {
  query: z.object({ tag: z.array(z.string()).or(z.string()).optional(), page: z.coerce.number().default(1) }),
}
const createUser = {
  body: z.object({ email: z.email() }),
  headers: z.object({ 'x-tenant': z.string() }),
  response: User,
}

@Controller('users')
class UserController {
  @Get('', listUsers)
  list({ query }: Input<typeof listUsers>) {
    return { page: query.page, tags: query.tag ?? [] }
  }

  @Get(':id{[0-9]+}', getUser)
  get({ params }: Input<typeof getUser>) {
    if (params.id === 404) throw new NotFoundException('No user with id 404')
    return { id: params.id, email: 'ada@example.com', createdAt: new Date('2026-01-02T03:04:05Z') }
  }

  @Post('', createUser)
  create({ body, headers }: Input<typeof createUser>) {
    if (body.email === 'taken@example.com') throw new ConflictException({ detail: 'Taken', field: 'email' })
    return { id: 2, email: body.email, createdAt: new Date(0), tenant: headers['x-tenant'] }
  }

  @Delete(':id')
  remove() {}

  @Get('files/*')
  file(_input: { params: Record<string, string> }, c: { req: { path: string } }) {
    return `file ${c.req.path}`
  }

  helper() {
    return 1
  }
}

@Controller()
class RootController {
  @Get('search/:term?')
  search({ params }: { params: { term?: string } }) {
    return { term: params.term ?? null }
  }
}

const api = { users: UserController, root: RootController }
type Api = typeof api

describe('typed client', () => {
  test('calls routes by controller method, with typed input and output', async () => {
    const app = await createApp({
      controllers: [UserController, RootController],
      prefix: 'api',
      logger: false,
    })
    const manifest = createClientManifest(app, api)
    expect(manifest).toEqual({
      users: {
        list: { method: 'GET', path: '/api/users' },
        get: { method: 'GET', path: '/api/users/:id{[0-9]+}' },
        create: { method: 'POST', path: '/api/users' },
        remove: { method: 'DELETE', path: '/api/users/:id' },
        file: { method: 'GET', path: '/api/users/files/*' },
      },
      root: { search: { method: 'GET', path: '/api/search/:term?' } },
    })

    const requests: string[] = []
    const client = createClient<Api>(JSON.parse(JSON.stringify(manifest)), {
      baseUrl: 'http://localhost/',
      headers: async () => ({ authorization: 'Bearer test-only' }),
      fetch: (url, init) => {
        requests.push(`${init.method} ${url} ${(init.headers as Record<string, string>).authorization}`)
        return app.request(url, init)
      },
    })

    const user = await client.users.get({ params: { id: 7 } })
    expect(user).toEqual({ id: 7, email: 'ada@example.com', createdAt: '2026-01-02T03:04:05.000Z' })
    const created: string = user.createdAt
    expect(created).toBeTypeOf('string')

    expect(await client.users.list()).toEqual({ page: 1, tags: [] })
    expect(await client.users.list({ query: { tag: ['a', 'b c'], page: 3 } })).toEqual({
      page: 3,
      tags: ['a', 'b c'],
    })

    const made = await client.users.create({
      body: { email: 'new@example.com' },
      headers: { 'x-tenant': 'acme' },
    })
    expect(made).toMatchObject({ id: 2, email: 'new@example.com' })
    expect(made).not.toHaveProperty('tenant')

    expect(await client.users.remove({ params: { id: 5 } })).toBeUndefined()
    expect(await client.users.file({ params: { path: 'a b/c.txt' } })).toBe('file /api/users/files/a b/c.txt')
    expect(await client.root.search({ params: { term: 'x/y' } })).toEqual({ term: 'x/y' })
    expect(await client.root.search({ params: {} })).toEqual({ term: null })

    expect(requests).toEqual([
      'GET http://localhost/api/users/7 Bearer test-only',
      'GET http://localhost/api/users Bearer test-only',
      'GET http://localhost/api/users?tag=a&tag=b+c&page=3 Bearer test-only',
      'POST http://localhost/api/users Bearer test-only',
      'DELETE http://localhost/api/users/5 Bearer test-only',
      'GET http://localhost/api/users/files/a%20b/c.txt Bearer test-only',
      'GET http://localhost/api/search/x%2Fy Bearer test-only',
      'GET http://localhost/api/search Bearer test-only',
    ])
  })

  test('errors carry the status and the problem document', async () => {
    const app = await createApp({ controllers: [UserController], logger: false })
    const client = createClient<Pick<Api, 'users'>>(createClientManifest(app, { users: UserController }), {
      baseUrl: 'http://localhost',
      fetch: (url, init) => app.request(url, init),
    })

    const missing = await client.users.get({ params: { id: 404 } }).catch((error) => error)
    expect(missing).toBeInstanceOf(ClientError)
    expect(missing).toMatchObject({
      status: 404,
      message: 'No user with id 404',
      problem: { title: 'Not Found' },
    })

    const conflict = await client.users
      .create({ body: { email: 'taken@example.com' }, headers: { 'x-tenant': 'acme' } })
      .catch((error) => error)
    expect(conflict).toMatchObject({ status: 409, problem: { detail: 'Taken', field: 'email' } })

    const invalid = await client.users
      .create({ body: { email: 'nope' }, headers: { 'x-tenant': 'acme' } })
      .catch((error) => error)
    expect(invalid.status).toBe(400)
    expect(invalid.problem.errors).toMatchObject([{ in: 'body', path: 'email' }])

    await expect(client.users.remove()).rejects.toThrow(/missing path parameter id/)
    await expect((client.users.helper as () => Promise<unknown>)()).rejects.toThrow(
      /users.helper is not a route/,
    )
    expect(() => createClientManifest(app, { root: RootController })).toThrow(
      /RootController .* has no routes in this app/,
    )
  })
})
