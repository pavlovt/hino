// `@Header('content-type')`, in the process and over HTTP: the server's `Response` gives itself a type
// that the one of the runtime does not have.
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import type { Context } from 'hono'
import { stream } from 'hono/streaming'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type App, Controller, createApp, Get, Header } from '../../src/index.js'

@Controller()
class Files {
  @Get('text')
  @Header('Content-Type', 'text/csv')
  text() {
    return 'a,b'
  }

  @Get('object')
  @Header('content-type', 'application/vnd.api+json')
  object() {
    return { data: null }
  }

  @Get('stream')
  @Header('content-type', 'text/csv')
  stream(_input: unknown, c: Context) {
    return stream(c, async (out) => void (await out.write('a,b')))
  }

  @Get('context')
  @Header('content-type', 'text/csv')
  context(_input: unknown, c: Context) {
    return c.text('a,b')
  }

  @Get('own')
  @Header('content-type', 'text/csv')
  own() {
    return new Response('<p>', { headers: { 'content-type': 'text/html' } })
  }

  @Get('none')
  none() {
    return 'a,b'
  }
}

describe('@Header(content-type)', () => {
  let app: App
  let server: ReturnType<typeof serve>
  beforeAll(async () => {
    app = await createApp({ logger: false, controllers: [Files] })
    server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  })
  afterAll(async () => {
    server.close()
    await app.close()
  })

  test.each([
    ['text', 'text/csv', 'a,b'],
    ['object', 'application/vnd.api+json', '{"data":null}'],
    ['stream', 'text/csv', 'a,b'],
    ['context', 'text/csv', 'a,b'],
    ['own', 'text/html', '<p>'],
    ['none', 'text/plain; charset=UTF-8', 'a,b'],
  ])('/%s is %s', async (path, type, body) => {
    const { port } = server.address() as AddressInfo
    for (const response of [await app.request(`/${path}`), await fetch(`http://127.0.0.1:${port}/${path}`)]) {
      expect(response.headers.get('content-type')).toBe(type)
      expect(await response.text()).toBe(body)
    }
  })
})
