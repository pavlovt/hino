// End-to-end check of the example app over real HTTP, including a graceful shutdown on SIGTERM.
// Run with `pnpm test:e2e`. Exits non-zero on the first failed expectation.
import { Controller, type LogFields, Logger } from 'hinojs'
import { listen } from 'hinojs/node'
import { type Connection, type Handlers, Socket, sockets } from 'hinojs/ws'
import { z } from 'zod'
import { buildApp, options } from '../../examples/basic-api/app.js'

const echo = { receive: { say: z.string() }, send: { said: z.string() } }

/** Behind the example's own guard, which reads a bearer token. */
@Controller('echo')
class EchoController {
  @Socket('', echo)
  open(_input: unknown, socket: Connection<typeof echo>): Handlers<typeof echo> {
    return { say: (text) => socket.send('said', text) }
  }
}

class RecordingLogger extends Logger {
  messages: string[] = []
  debug() {}
  info(message: string, fields?: LogFields) {
    this.messages.push(fields?.signal ? `${message}:${fields.signal}` : message)
  }
  warn() {}
  error(message: string) {
    this.messages.push(`error:${message}`)
  }
}

let failures = 0
function expect(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures++
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     got      ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`}`,
  )
}

process.env.API_TOKEN = 'smoke-test-token'
const logger = new RecordingLogger()
const app = await buildApp({
  logger,
  controllers: [...options.controllers, EchoController],
  plugins: [...options.plugins, sockets()],
})
// app.hono is a plain Hono instance, so ordinary routes can sit next to controllers.
app.hono.get('/slow', async (c) => {
  await new Promise((done) => setTimeout(done, 200))
  return c.text('finished')
})
const server = await listen(app, { port: 0, hostname: '127.0.0.1' })
const base = `http://127.0.0.1:${server.port}`
const auth = { authorization: 'Bearer smoke-test-token', 'content-type': 'application/json' }

const root = await fetch(base)
expect(
  'public route answers without a token',
  [root.status, ((await root.json()) as { name: string }).name],
  [200, 'hino basic-api example'],
)
expect('request id middleware ran', typeof root.headers.get('x-request-id'), 'string')

const denied = await fetch(`${base}/users`)
expect(
  'guarded route without credentials is 401 problem+json',
  [denied.status, denied.headers.get('content-type'), denied.headers.get('www-authenticate')],
  [401, 'application/problem+json', 'Bearer'],
)

const created = await fetch(`${base}/users`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ email: 'ada@example.com', name: 'Ada' }),
})
expect(
  'valid body creates a user, response is filtered',
  [created.status, await created.json()],
  [201, { id: 1, email: 'ada@example.com', name: 'Ada' }],
)

const invalid = await fetch(`${base}/users`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ email: 'nope', name: '' }),
})
const problem = (await invalid.json()) as { errors: Array<{ in: string; path: string }> }
expect(
  'invalid body is a 400 listing each field',
  [invalid.status, invalid.headers.get('content-type'), problem.errors.map((e) => `${e.in}:${e.path}`)],
  [400, 'application/problem+json', ['body:email', 'body:name']],
)

const duplicate = await fetch(`${base}/users`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify({ email: 'ada@example.com', name: 'Ada' }),
})
expect(
  'domain error keeps its extension fields',
  [duplicate.status, ((await duplicate.json()) as { field: string }).field],
  [409, 'email'],
)

const fetched = await fetch(`${base}/users/1`, { headers: auth })
expect(
  'path parameter is coerced and validated',
  [fetched.status, ((await fetched.json()) as { id: number }).id],
  [200, 1],
)
expect('bad path parameter is a 400', (await fetch(`${base}/users/abc`, { headers: auth })).status, 400)
expect('missing user is a 404', (await fetch(`${base}/users/99`, { headers: auth })).status, 404)

const api = await fetch(`${base}/openapi.json`)
const apiDocument = (await api.json()) as { openapi: string; paths: Record<string, unknown> }
expect(
  'OpenAPI document is served',
  [api.status, apiDocument.openapi, Object.keys(apiDocument.paths).includes('/users/{id}')],
  [200, '3.1.0', true],
)
expect('Swagger UI page is served', (await fetch(`${base}/docs`)).status, 200)

const health = await fetch(`${base}/health`)
expect(
  'health endpoint reports the store',
  [health.status, await health.json()],
  [200, { status: 'ok', checks: { UserStore: { status: 'up', detail: { users: 1 } } } }],
)

// A WebSocket, with the client that Node has.
const closed = (socket: WebSocket) =>
  new Promise<number>((resolve) =>
    socket.addEventListener('close', ({ code }) => resolve(code), { once: true }),
  )
const socketUrl = `${base.replace('http', 'ws')}/echo`
expect('socket without credentials does not open', await closed(new WebSocket(socketUrl)), 1006)
const socket = new WebSocket(socketUrl, ['hino.bearer', 'smoke-test-token'])
const said = new Promise((resolve) =>
  socket.addEventListener('message', ({ data }) => resolve(data), { once: true }),
)
socket.addEventListener('open', () => socket.send('{"event":"say","data":"hello"}'))
expect('socket opens with a token and answers', await said, '{"event":"said","data":"hello"}')
const socketClosed = closed(socket)

// Graceful shutdown: a request in flight finishes, then hooks run, then the port is closed.
const inFlight = fetch(`${base}/slow`)
await new Promise((done) => setTimeout(done, 50)) // let the server start handling it
process.emit('SIGTERM', 'SIGTERM')
expect('request in flight during SIGTERM completes', await (await inFlight).text(), 'finished')
expect('open socket is told that the server goes away', await socketClosed, 1001)
await server.close()
expect('shutdown hook ran with the signal', logger.messages.includes('User store closed:SIGTERM'), true)
expect(
  'server no longer accepts connections',
  await fetch(base).then(
    () => 'open',
    () => 'closed',
  ),
  'closed',
)
expect(
  'no errors were logged',
  logger.messages.filter((message) => message.startsWith('error:')),
  [],
)

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
