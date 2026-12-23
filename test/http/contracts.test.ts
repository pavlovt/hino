import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { Controller, createApp, Get, type Input, type LogFields, Logger, Post } from '../../src/index.js'

class MemoryLogger extends Logger {
  errors: Array<{ message: string; fields?: LogFields }> = []
  debug() {}
  info() {}
  warn() {}
  error(message: string, fields?: LogFields) {
    this.errors.push({ message, fields })
  }
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const createNote = {
  params: z.object({ id: z.coerce.number().int() }),
  body: z.object({ text: z.string().min(1), tags: z.array(z.string()).default([]) }),
}

const search = {
  query: z.object({
    tag: z.union([z.string(), z.array(z.string())]).optional(),
    limit: z.coerce.number().default(10),
  }),
  headers: z.object({ 'x-tenant': z.string() }),
}

const user = { response: z.object({ id: z.number(), name: z.string() }) }

@Controller('users')
class Users {
  @Post(':id/notes', createNote)
  create({ params, body }: Input<typeof createNote>) {
    return { userId: params.id, text: body.text, tags: body.tags }
  }

  @Get('search', search)
  search({ query, headers }: Input<typeof search>) {
    return { tag: query.tag, limit: query.limit, tenant: headers['x-tenant'] }
  }

  @Get('me', user)
  me() {
    return { id: 1, name: 'Ada', passwordHash: 'secret' }
  }

  @Get('broken', user)
  broken() {
    return { id: 'not-a-number' }
  }

  @Get('nothing', user)
  nothing() {}
}

describe('contracts', () => {
  test('validated input reaches the handler with schema output types', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const response = await app.request('/users/7/notes', json({ text: 'hi' }))
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ userId: 7, text: 'hi', tags: [] })
  })

  test('all invalid parts are reported together as a 400 problem', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const response = await app.request('/users/abc/notes', json({ text: '' }))
    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    const problem = (await response.json()) as { detail: string; errors: Array<{ in: string; path: string }> }
    expect(problem.detail).toBe('Request validation failed')
    expect(problem.errors.map((issue) => `${issue.in}:${issue.path}`)).toEqual(['params:id', 'body:text'])
  })

  test('a missing or malformed JSON body is a 400', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const missing = await app.request('/users/1/notes', { method: 'POST' })
    expect(missing.status).toBe(400)
    const malformed = await app.request('/users/1/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    })
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({ detail: 'Request body is not valid JSON' })
  })

  test('form bodies are validated too', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const response = await app.request('/users/2/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'text=from+a+form',
    })
    expect(await response.json()).toMatchObject({ userId: 2, text: 'from a form' })
  })

  test('query and headers: repeated keys become arrays, coercion applies', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const headers = { 'x-tenant': 'acme' }
    expect(await (await app.request('/users/search?tag=a&tag=b&limit=5', { headers })).json()).toEqual({
      tag: ['a', 'b'],
      limit: 5,
      tenant: 'acme',
    })
    expect(await (await app.request('/users/search?tag=a', { headers })).json()).toEqual({
      tag: 'a',
      limit: 10,
      tenant: 'acme',
    })
    const noTenant = await app.request('/users/search')
    expect(noTenant.status).toBe(400)
    expect(await noTenant.json()).toMatchObject({ errors: [{ in: 'headers', path: 'x-tenant' }] })
  })

  test('the response schema filters out fields that are not declared', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    const response = await app.request('/users/me')
    expect(await response.json()).toEqual({ id: 1, name: 'Ada' })
  })

  test('a result that breaks the response schema is a logged 500', async () => {
    const logger = new MemoryLogger()
    const app = await createApp({ controllers: [Users], logger })
    const response = await app.request('/users/broken')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    })
    expect(logger.errors[0]).toMatchObject({
      message: 'Response does not match the route schema',
      fields: { route: 'GET /users/broken (Users.broken)' },
    })
  })

  test('an empty result is not validated, and filtering can be turned off', async () => {
    const app = await createApp({ controllers: [Users], logger: false })
    expect((await app.request('/users/nothing')).status).toBe(204)

    const unfiltered = await createApp({ controllers: [Users], logger: false, validateResponses: false })
    expect(await (await unfiltered.request('/users/me')).json()).toHaveProperty('passwordHash')
  })
})
