// The headers of a problem document, as they arrive from a real Node server. In-process tests
// do not show them: `@hono/node-server` writes a response its own way.
import { type IncomingMessage, request } from 'node:http'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ConflictException, Controller, createApp, Get, UnauthorizedException } from '../../src/index.js'
import { type Listening, listen } from '../../src/node/index.js'

@Controller()
class Problems {
  @Get('thrown')
  thrown() {
    throw new ConflictException()
  }

  @Get('broken')
  broken() {
    throw new Error('broken')
  }

  @Get('headers')
  headers() {
    throw new UnauthorizedException(undefined, {
      headers: {
        'WWW-Authenticate': 'Basic',
        'www-authenticate': 'Bearer',
        'Set-Cookie': 'a=1',
        'set-cookie': 'b=2',
        'Content-Type': 'text/plain',
        'X-Padded': '  spaced  ',
      },
    })
  }

  @Get('added')
  added() {
    throw new ConflictException()
  }

  @Get('invalid')
  invalid() {
    throw new ConflictException(undefined, { headers: { 'X-Bad': 'a\r\nInjected: 1' } })
  }
}

let server: Listening

beforeAll(async () => {
  const app = await createApp({
    controllers: [Problems],
    logger: false,
    middleware: [
      async (c, next) => {
        await next()
        if (c.req.path !== '/added') return
        c.res.headers.append('Set-Cookie', 'a=1')
        c.res.headers.append('Set-Cookie', 'b=2')
        c.res.headers.append('WWW-Authenticate', 'Basic')
        c.res.headers.append('WWW-Authenticate', 'Bearer')
      },
    ],
  })
  server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
})
afterAll(async () => {
  await server.close()
})

// The header lines as sent, sorted: their order between different names means nothing. The lines
// of the connection and the date are Node's.
async function answer(path: string, method = 'GET') {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request({ host: '127.0.0.1', port: server.port, path, method }, resolve).on('error', reject).end()
  })
  let body = ''
  for await (const chunk of response.setEncoding('utf8')) body += chunk
  const lines: string[] = []
  for (let i = 0; i < response.rawHeaders.length; i += 2) {
    const name = response.rawHeaders[i]!
    if (/^(date|connection|keep-alive)$/i.test(name)) continue
    lines.push(`${name}: ${response.rawHeaders[i + 1]}`)
  }
  return { status: response.statusCode, lines: lines.sort(), body }
}

const TYPE = 'content-type: application/problem+json'

describe('the headers of a problem on a Node server', () => {
  test.each([
    ['/nothing', 404],
    ['/thrown', 409],
    ['/broken', 500],
  ])('%s has its type and its length', async (path, status) => {
    const { body, ...rest } = await answer(path)
    expect(JSON.parse(body).status).toBe(status)
    expect(rest).toEqual({ status, lines: [`Content-Length: ${Buffer.byteLength(body)}`, TYPE] })
  })

  test('HEAD has the type and no body', async () => {
    const { status, lines, body } = await answer('/thrown', 'HEAD')
    expect([status, body]).toEqual([409, ''])
    expect(lines).toContain(TYPE)
  })

  test('an exception adds its headers, and its content type does not replace the problem’s', async () => {
    const { status, lines, body } = await answer('/headers')
    expect(status).toBe(401)
    expect(lines).toEqual([
      `Content-Length: ${Buffer.byteLength(body)}`,
      TYPE,
      'set-cookie: a=1',
      'set-cookie: b=2',
      'www-authenticate: Basic, Bearer',
      'x-padded: spaced',
    ])
  })

  test('headers added to the answer afterwards arrive, the repeated ones too', async () => {
    const { lines, body } = await answer('/added')
    expect(lines).toEqual([
      `Content-Length: ${Buffer.byteLength(body)}`,
      TYPE,
      'set-cookie: a=1',
      'set-cookie: b=2',
      'www-authenticate: Basic, Bearer',
    ])
  })

  test('a value that is not a header value is not sent', async () => {
    const { status, lines } = await answer('/invalid')
    expect(status).toBe(500)
    expect(lines.join('\n')).not.toMatch(/injected|x-bad/i)
  })
})
