import { describe, expect, expectTypeOf, test, vi } from 'vitest'
import { z } from 'zod'
import { type ClientRequest, createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import { Controller, createApp, Get, type Input, Post, reply, Sse } from '../../src/index.js'

const getUser = {
  params: z.object({ id: z.coerce.number() }),
  query: z.object({ full: z.coerce.boolean().optional() }),
}
const createUser = { body: z.object({ name: z.string() }) }
const upload = { body: z.object({ title: z.string(), file: z.instanceof(File) }) }
const declared = {
  params: z.object({ id: z.coerce.number() }),
  responses: {
    200: z.object({ name: z.string(), at: z.date() }),
    202: z.object({ queued: z.boolean() }),
    404: z.object({ detail: z.string() }),
  },
}

@Controller('users')
class UserController {
  @Get(':id', getUser)
  get({ params }: Input<typeof getUser>) {
    return { id: params.id, at: new Date(0) }
  }

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return { name: body.name }
  }

  @Post('upload', upload)
  upload({ body }: Input<typeof upload>) {
    return body.title
  }

  @Get(':id/state', declared)
  state(_input: Input<typeof declared>) {
    return reply(200, { name: 'Ada', at: new Date(0) })
  }

  @Get('events')
  @Sse()
  async *events() {
    yield { n: 1 }
  }
}

const api = { users: UserController }
type Api = typeof api

const setup = async () => {
  const app = await createApp({ controllers: [UserController], prefix: 'api', logger: false })
  return { app, manifest: createClientManifest(app, api) }
}

describe('a request that is not sent', () => {
  test('is the request the call would send', async () => {
    const { app, manifest } = await setup()
    const sent: { url: string; init: RequestInit }[] = []
    const client = createClient<Api>(manifest, {
      baseUrl: 'http://app',
      fetch: (url, init) => {
        sent.push({ url: String(url), init: init! })
        return app.request(url, init)
      },
    })
    const inputs = { params: { id: 7 }, query: { full: true } }
    const request = client.users.get.request(inputs)
    expect(sent).toEqual([])
    await client.users.get(inputs)
    expect(request).toEqual({
      url: sent[0]!.url,
      method: 'GET',
      headers: sent[0]!.init.headers,
    })
    expect(request.url).toBe('http://app/api/users/7?full=true')

    const create = client.users.create.request({ body: { name: 'Ada' } })
    expect(create.method).toBe('POST')
    expect(create.headers['content-type']).toBe('application/json')
    expect(create.body).toBe('{"name":"Ada"}')
    const response = await app.request(create.url, create)
    expect(await response.json()).toEqual({ name: 'Ada' })
  })

  test('has a form for a file, with its content type left to fetch', async () => {
    const { manifest } = await setup()
    const client = createClient<Api>(manifest)
    const request = client.users.upload.request({ body: { title: 'x', file: new File(['1'], 'a.txt') } })
    expect(request.body).toBeInstanceOf(FormData)
    expect(request.headers['content-type']).toBeUndefined()
    expect(request.url).toBe('/api/users/upload')
  })

  test('has the headers of the client, and those of the call over them', async () => {
    const { manifest } = await setup()
    for (const headers of [
      { authorization: 'a', 'x-one': '1' },
      () => ({ authorization: 'a', 'x-one': '1' }),
    ]) {
      const client = createClient<Api>(manifest, { headers })
      const request = client.users.get.request({ params: { id: 1 } }, { headers: { 'x-one': '2' } })
      expect(request.headers).toMatchObject({ authorization: 'a', 'x-one': '2' })
    }
  })

  test('says so when the headers of the client are a promise', async () => {
    const { manifest } = await setup()
    const headers = vi.fn(async () => Promise.reject(new Error('no token')))
    const client = createClient<Api>(manifest, { headers })
    expect(() => client.users.get.request({ params: { id: 1 } })).toThrow(/are a promise/)
  })

  test('is not there for a socket', () => {
    const client = createClient<any>({ feed: { open: { method: 'GET', path: '/feed', socket: true } } })
    expect(() => client.feed!.open!.request()).toThrow(/socket/)
  })

  test('carries the type of the body of a 2xx answer', async () => {
    const { manifest } = await setup()
    const client = createClient<Api>(manifest)
    expectTypeOf(client.users.get.request).returns.toEqualTypeOf<ClientRequest<{ id: number; at: string }>>()
    expectTypeOf(client.users.state.request({ params: { id: 1 } })).toEqualTypeOf<
      ClientRequest<{ name: string; at: string } | { queued: boolean }>
    >()
    expectTypeOf(client.users.events.request()).toEqualTypeOf<ClientRequest<ReadableStream<Uint8Array>>>()
    // @ts-expect-error the input of the call is required here too
    ;() => client.users.get.request()
  })
})
