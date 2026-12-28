// Cookies as a schema, 415 for a body that is neither JSON nor a form, body size limits,
// and routes that answer with more than one status.
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  BodyLimit,
  Controller,
  createApp,
  Get,
  type Input,
  type LogFields,
  Logger,
  Patch,
  Post,
  reply,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'

class Recorder extends Logger {
  errors: Array<{ message: string; fields: LogFields | undefined }> = []
  debug() {}
  info() {}
  warn() {}
  error(message: string, fields?: LogFields) {
    this.errors.push({ message, fields })
  }
}

const json = (body: unknown, type = 'application/json') => ({
  method: 'POST',
  headers: { 'content-type': type },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

describe('cookies', () => {
  const session = {
    cookies: z.object({ session: z.string().min(4), theme: z.enum(['light', 'dark']).default('light') }),
  }

  @Controller('me')
  class MeController {
    @Get('', session)
    me({ cookies }: Input<typeof session>) {
      return cookies
    }

    @Get('all')
    all({ cookies }: Input) {
      return cookies
    }
  }

  test('a cookies schema validates the cookies and types the handler', async () => {
    const app = await createApp({ controllers: [MeController], logger: false })

    const ok = await app.request('/me', { headers: { cookie: 'session=abcd; other=1' } })
    expect(await ok.json()).toEqual({ session: 'abcd', theme: 'light' })

    const bad = await app.request('/me', { headers: { cookie: 'session=ab; theme=blue' } })
    expect(bad.status).toBe(400)
    const problem = (await bad.json()) as { errors: Array<{ in: string; path: string }> }
    expect(problem.errors.map((issue) => [issue.in, issue.path])).toEqual([
      ['cookies', 'session'],
      ['cookies', 'theme'],
    ])

    expect((await app.request('/me')).status).toBe(400)
  })

  test('without a schema, input.cookies holds every cookie, decoded', async () => {
    const app = await createApp({ controllers: [MeController], logger: false })
    const response = await app.request('/me/all', { headers: { cookie: 'a=1; name=Ada%20L' } })
    expect(await response.json()).toEqual({ a: '1', name: 'Ada L' })
  })
})

describe('the content type of a body', () => {
  const note = { body: z.object({ text: z.string() }) }

  @Controller('notes')
  class NoteController {
    @Post('', note)
    create({ body }: Input<typeof note>) {
      return body
    }

    @Patch(':id', note)
    update({ body }: Input<typeof note>) {
      return body
    }
  }

  test('a body that is neither JSON nor a form is a 415', async () => {
    const app = await createApp({ controllers: [NoteController], logger: false })

    const plain = await app.request('/notes', json({ text: 'hello' }, 'text/plain;charset=UTF-8'))
    expect(plain.status).toBe(415)
    expect(plain.headers.get('content-type')).toBe('application/problem+json')
    expect(await plain.json()).toMatchObject({
      title: 'Unsupported Media Type',
      detail: 'This route takes application/json or a form, not text/plain',
    })

    expect((await app.request('/notes', json('<note/>', 'application/xml'))).status).toBe(415)
  })

  test('JSON, the types built on JSON and forms are read', async () => {
    const app = await createApp({ controllers: [NoteController], logger: false })

    expect((await app.request('/notes', json({ text: 'a' }))).status).toBe(201)
    expect((await app.request('/notes', json({ text: 'a' }, 'application/json; charset=utf-8'))).status).toBe(
      201,
    )

    const patch = await app.request('/notes/1', {
      ...json({ text: 'b' }, 'application/merge-patch+json'),
      method: 'PATCH',
    })
    expect(await patch.json()).toEqual({ text: 'b' })

    const form = await app.request('/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'text=from+a+form',
    })
    expect(await form.json()).toEqual({ text: 'from a form' })
  })

  test('a body without a Content-Type is a 415, and no body at all is no body', async () => {
    const optional = { body: note.body.optional() }
    @Controller('optional')
    class OptionalController {
      @Post('', optional)
      create({ body }: Input<typeof optional>) {
        return { body: body ?? null }
      }
    }
    const app = await createApp({ controllers: [NoteController, OptionalController], logger: false })
    const send = (path: string, body?: Blob) => app.request(path, { method: 'POST', body: body ?? null })

    // What a page of another site can send with `mode: 'no-cors'`, and no preflight comes before.
    const untyped = await send('/notes', new Blob(['{"text":"c"}']))
    expect(untyped.status).toBe(415)
    expect(await untyped.json()).toMatchObject({
      detail:
        'This route takes application/json or a form, and the request has a body without a Content-Type',
    })
    expect((await send('/optional', new Blob(['{"text":"c"}']))).status).toBe(415)
    for (const nothing of [undefined, new Blob([])]) {
      expect(await (await send('/optional', nothing)).json()).toEqual({ body: null })
    }
  })
})

describe('body size', () => {
  const upload = { body: z.object({ data: z.string() }) }

  @Controller('files')
  class FileController {
    @Post('', upload)
    small({ body }: Input<typeof upload>) {
      return { length: body.data.length }
    }

    @Post('large', upload)
    @BodyLimit(10_000)
    large({ body }: Input<typeof upload>) {
      return { length: body.data.length }
    }

    @Get()
    list() {
      return []
    }
  }

  @Controller('avatars')
  @BodyLimit(50)
  class AvatarController {
    @Post('', upload)
    set({ body }: Input<typeof upload>) {
      return { length: body.data.length }
    }
  }

  const build = () =>
    createApp({ controllers: [FileController, AvatarController], bodyLimit: 200, logger: false })
  const sized = (length: number) => json({ data: 'x'.repeat(length) })

  test('createApp({ bodyLimit }) answers a larger body with a 413 problem document', async () => {
    const app = await build()

    expect(await (await app.request('/files', sized(100))).json()).toEqual({ length: 100 })

    const tooLarge = await app.request('/files', sized(500))
    expect(tooLarge.status).toBe(413)
    expect(tooLarge.headers.get('content-type')).toBe('application/problem+json')
    expect(await tooLarge.json()).toMatchObject({
      title: 'Payload Too Large',
      detail: 'The request body may be 200 bytes at most',
    })
  })

  test('@BodyLimit() on a route or a controller wins over the app', async () => {
    const app = await build()

    expect((await app.request('/files/large', sized(500))).status).toBe(201)
    expect((await app.request('/files/large', sized(20_000))).status).toBe(413)
    expect((await app.request('/avatars', sized(100))).status).toBe(413)

    const limits = app.routes().map((route) => [route.method, route.path, route.bodyLimit])
    expect(limits).toEqual([
      ['POST', '/files', 200],
      ['POST', '/files/large', 10_000],
      ['GET', '/files', undefined],
      ['POST', '/avatars', 50],
    ])
  })

  test('a body without Content-Length is counted while it is read', async () => {
    const app = await build()
    const streamed = (length: number) => {
      const bytes = new TextEncoder().encode(JSON.stringify({ data: 'x'.repeat(length) }))
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let at = 0; at < bytes.length; at += 64) controller.enqueue(bytes.subarray(at, at + 64))
          controller.close()
        },
      })
      return new Request('http://localhost/files', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        duplex: 'half',
      } as RequestInit)
    }

    expect(await (await app.request(streamed(100))).json()).toEqual({ length: 100 })
    expect((await app.request(streamed(500))).status).toBe(413)
  })

  test('without the option there is no limit', async () => {
    const app = await createApp({ controllers: [FileController], logger: false })
    expect((await app.request('/files', sized(100_000))).status).toBe(201)
  })
})

describe('more than one response', () => {
  const Order = z.object({ id: z.number(), total: z.number() })
  const Queued = z.object({ jobId: z.string() })
  const createOrder = {
    body: z.object({
      total: z.number(),
      mode: z.enum(['now', 'later', 'drop', 'broken', 'teapot', 'plain']),
    }),
    responses: { 201: Order, 202: Queued, 204: null },
  }
  const one = { response: Order }

  @Controller('orders')
  class OrderController {
    @Post('', createOrder)
    create({ body }: Input<typeof createOrder>) {
      if (body.mode === 'later') return reply(202, { jobId: 'job-1', internal: 'not sent' })
      if (body.mode === 'drop') return reply(204)
      // The cases below are what the compiler refuses; the casts let them reach the run time.
      if (body.mode === 'broken') return reply(202, { jobId: 7 } as unknown as { jobId: string })
      if (body.mode === 'teapot') return reply(418 as 201, { id: 1, total: 1 })
      if (body.mode === 'plain') return { id: 2, total: body.total, secret: 'x' } as never
      return reply(201, { id: 1, total: body.total, secret: 'not sent' })
    }

    @Get(':id', one)
    get() {
      return reply(203, { id: 1, total: 5, secret: 'not sent' })
    }
  }

  const order = (mode: string) => json({ total: 9, mode })

  test('reply() picks the status, and the value passes through the schema of that status', async () => {
    const app = await createApp({ controllers: [OrderController], logger: false })

    const now = await app.request('/orders', order('now'))
    expect(now.status).toBe(201)
    expect(await now.json()).toEqual({ id: 1, total: 9 })

    const later = await app.request('/orders', order('later'))
    expect(later.status).toBe(202)
    expect(await later.json()).toEqual({ jobId: 'job-1' })

    const dropped = await app.request('/orders', order('drop'))
    expect(dropped.status).toBe(204)
    expect(await dropped.text()).toBe('')
  })

  test('a plain value has the default status and its schema', async () => {
    const app = await createApp({ controllers: [OrderController], logger: false })
    const plain = await app.request('/orders', order('plain'))
    expect(plain.status).toBe(201)
    expect(await plain.json()).toEqual({ id: 2, total: 9 })
  })

  test('a value that does not match, or a status that is not declared, is a logged 500', async () => {
    const logger = new Recorder()
    const app = await createApp({ controllers: [OrderController], logger })

    expect((await app.request('/orders', order('broken'))).status).toBe(500)
    expect(logger.errors[0]).toMatchObject({
      message: 'Response does not match the route schema',
      fields: { route: 'POST /orders (OrderController.create)', status: 202 },
    })

    expect((await app.request('/orders', order('teapot'))).status).toBe(500)
    expect(logger.errors.map((entry) => entry.message)).toContain(
      "reply(418): the route's `responses` does not declare that status",
    )
  })

  test('on a route with one `response`, reply() changes the status and keeps the schema', async () => {
    const app = await createApp({ controllers: [OrderController], logger: false })
    const response = await app.request('/orders/1')
    expect(response.status).toBe(203)
    expect(await response.json()).toEqual({ id: 1, total: 5 })
  })

  test('`response` and `responses` together stop the boot', async () => {
    const both = { response: Order, responses: { 200: Order } }
    @Controller('both')
    class BothController {
      @Get('', both as { responses: { 200: typeof Order } })
      get() {
        return reply(200, { id: 1, total: 1 })
      }
    }
    await expect(createApp({ controllers: [BothController], logger: false })).rejects.toThrow(
      /BothController\.get has both `response` and `responses`/,
    )
  })
})

describe('in the OpenAPI document and the typed client', () => {
  const Order = z.object({ id: z.number(), total: z.number() })
  const Queued = z.object({ jobId: z.string() })
  const create = {
    cookies: z.object({ session: z.string(), theme: z.string().optional() }),
    body: z.object({ total: z.number(), later: z.boolean().optional(), drop: z.boolean().optional() }),
    responses: { 201: Order, 202: Queued, 204: null },
  }

  @Controller('orders')
  class OrderController {
    @Post('', create)
    @BodyLimit(1000)
    create({ body, cookies }: Input<typeof create>) {
      if (body.drop) return reply(204)
      if (body.later) return reply(202, { jobId: `job-of-${cookies.session}` })
      return reply(201, { id: 1, total: body.total })
    }
  }

  test('the document has the cookies, every declared response, 413 and 415', async () => {
    const app = await createApp({ controllers: [OrderController], logger: false })
    const document = createOpenApiDocument(app, { info: { title: 'Orders', version: '1.0.0' } })
    const operation = document.paths['/orders']?.post as {
      parameters: unknown[]
      responses: Record<
        string,
        { description: string; content?: Record<string, { schema: { required: string[] } }> }
      >
    }

    expect(operation.parameters).toEqual([
      { name: 'session', in: 'cookie', required: true, schema: { type: 'string' } },
      { name: 'theme', in: 'cookie', required: false, schema: { type: 'string' } },
    ])
    expect(Object.keys(operation.responses)).toEqual(['201', '202', '204', '400', '413', '415'])
    expect(operation.responses['201']?.content?.['application/json']?.schema.required).toEqual([
      'id',
      'total',
    ])
    expect(operation.responses['202']?.content?.['application/json']?.schema.required).toEqual(['jobId'])
    expect(operation.responses['204']).toEqual({ description: 'Successful response' })
  })

  test('the client sends cookies and gets the status together with the data', async () => {
    const app = await createApp({ controllers: [OrderController], logger: false })
    const manifest = createClientManifest(app, { orders: OrderController })
    expect(manifest.orders?.create).toEqual({ method: 'POST', path: '/orders', withStatus: true })

    const client = createClient<{ orders: typeof OrderController }>(manifest, {
      fetch: (url, init) => app.request(url, init),
    })
    const cookies = { session: 'a b' }

    const now = await client.orders.create({ cookies, body: { total: 5 } })
    expect(now).toEqual({ status: 201, data: { id: 1, total: 5 } })
    // The status narrows the data.
    if (now.status === 201) expect(now.data.total).toBe(5)

    const later = await client.orders.create({ cookies, body: { total: 5, later: true } })
    expect(later).toEqual({ status: 202, data: { jobId: 'job-of-a b' } })

    const dropped = await client.orders.create({ cookies, body: { total: 5, drop: true } })
    expect(dropped).toEqual({ status: 204, data: undefined })
  })
})
