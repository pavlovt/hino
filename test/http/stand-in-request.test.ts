import type { Context } from 'hono'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Idempotent, idempotency, memoryStore } from '../../src/idempotency/index.js'
import {
  BodyLimit,
  Controller,
  createApp,
  Delete,
  type Input,
  keepRawBody,
  Post,
  rawBody,
  Use,
} from '../../src/index.js'

/**
 * What Nuxt 4 gives a route for a request with a body: a `Proxy` around the request, whose body can be
 * read any number of times. `new Request()` refuses it.
 */
function standIn(path: string, init: RequestInit): Request {
  const target = new Request(`http://localhost${path}`, init)
  const bytes = target.arrayBuffer()
  const read = ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']
  const proxy: Request = new Proxy(target, {
    get(request, property) {
      if (property === 'bodyUsed') return false
      if (property === 'clone') return () => proxy
      if (property === 'body') {
        return new ReadableStream({
          async start(controller) {
            const all = new Uint8Array(await bytes)
            if (all.byteLength) controller.enqueue(all)
            controller.close()
          },
        })
      }
      if (typeof property === 'string' && read.includes(property)) {
        return async () => {
          const response = new Response(await bytes, { headers: request.headers })
          return (response[property as 'text'] as () => Promise<unknown>)()
        }
      }
      const value = Reflect.get(request, property, request)
      return typeof value === 'function' ? value.bind(request) : value
    },
  })
  return proxy
}

const named = { body: z.object({ name: z.string() }) }

@Controller('things')
class Things {
  calls = 0

  @Delete(':id')
  remove(_input: unknown, c: Context) {
    return { removed: c.req.param('id'), by: c.req.header('x-user'), aborted: c.req.raw.signal.aborted }
  }

  @Post('', named)
  @BodyLimit(40)
  add({ body }: Input<typeof named>) {
    return body
  }

  @Post('raw', named)
  @Use(keepRawBody)
  async raw({ body }: Input<typeof named>, c: Context) {
    return { ...body, bytes: (await rawBody(c)).byteLength }
  }

  @Post('once', named)
  @Idempotent()
  once({ body }: Input<typeof named>) {
    this.calls++
    return { ...body, calls: this.calls }
  }
}

const start = () =>
  createApp({
    controllers: [Things],
    plugins: [idempotency({ store: memoryStore(), caller: () => 'ana' })],
    logger: false,
  })
const json = (name: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ name }),
})

describe('a request that only looks like one', () => {
  it('is what the platform refuses to copy', () => {
    const request = standIn('/things', json('a'))
    expect(request).toBeInstanceOf(Request)
    expect(() => new Request(request)).toThrow(TypeError)
  })

  it('reaches a route without a length, with its headers and its signal', async () => {
    const app = await start()
    const leave = new AbortController()
    const init = { method: 'DELETE', headers: { 'x-user': 'ana' }, signal: leave.signal }
    const response = await app.fetch(standIn('/things/7', init))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ removed: '7', by: 'ana', aborted: false })
    leave.abort()
    const late = await app.fetch(standIn('/things/7', init))
    expect(await late.json()).toMatchObject({ aborted: true })
  })

  it('has its body read, and refused over the limit', async () => {
    const app = await start()
    const fits = await app.fetch(standIn('/things', json('a')))
    expect(await fits.json()).toEqual({ name: 'a' })
    expect((await app.fetch(standIn('/things', json('a'.repeat(100))))).status).toBe(413)
  })

  it('gives its raw body, and the body after it', async () => {
    const app = await start()
    const response = await app.fetch(standIn('/things/raw', json('a')))
    expect(await response.json()).toEqual({ name: 'a', bytes: 12 })
  })

  it('is done once with an idempotency key', async () => {
    const app = await start()
    const send = () => app.fetch(standIn('/things/once', json('a', { 'idempotency-key': 'k1' })))
    expect(await (await send()).json()).toEqual({ name: 'a', calls: 1 })
    expect(await (await send()).json()).toEqual({ name: 'a', calls: 1 })
  })
})
