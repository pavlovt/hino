/** The handlers of Lambda and of Azure Functions, called as their hosts call them. Runs on Node. */
import { HttpRequest } from '@azure/functions'
import { createApp } from 'hinojs'
import { Mailer, mail, memoryMail } from 'hinojs/mail'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { seen } from './app.js'
import { type Call, shapes } from './events.js'
import { check, equal, pause } from './report.js'

const flags = globalThis as { failBoots?: number }
// Both boots of the first two tries fail: the one of the import and the one of the first event.
flags.failBoots = 2
const { handler } = await import('./lambda.js')

await check('Lambda: a boot that failed is tried again', async () => {
  const event = shapes['HTTP API (v2)']({ path: '/hello' })
  const first = await handler(event as never).then(
    () => 'answered',
    () => 'failed',
  )
  const second: any = await handler(event as never)
  equal([first, second.statusCode], ['failed', 200])
})

/** The body of a result as text, and its cookies, in whichever of the three places the shape has them. */
const read = (result: any) => ({
  text: result.isBase64Encoded ? Buffer.from(result.body, 'base64').toString() : result.body,
  cookies: (result.cookies ??
    result.multiValueHeaders?.['set-cookie'] ??
    [result.headers?.['set-cookie']].filter(Boolean)) as string[],
})

for (const [shape, event] of Object.entries(shapes)) {
  const send = async (call: Call) => (await handler(event(call) as never)) as any
  const test = (name: string, run: () => unknown) => check(`Lambda, ${shape}: ${name}`, run)
  const post = (path: string, body: string, headers = {}): Call => ({ method: 'POST', path, body, headers })

  await test('a plain, a validated and a guarded route, and an error', async () => {
    const type = { 'content-type': 'application/json' }
    const statuses = [
      await send({ path: '/hello', query: 'a=1' }),
      await send(post('/notes', '{"text":"hi"}', type)),
      await send(post('/notes', '{"text":""}', type)),
      await send({ path: '/secret' }),
      await send({ path: '/secret', headers: { 'x-key': 'open' } }),
      await send({ path: '/boom' }),
    ].map((result) => result.statusCode)
    equal(statuses, [200, 201, 400, 403, 200, 500])
  })

  await test('a body over the limit', async () => {
    equal((await send(post('/small', 'x'.repeat(17)))).statusCode, 413)
    equal((await send(post('/small', 'x'.repeat(16)))).statusCode, 201)
  })

  await test('binary bodies in base64, both ways', async () => {
    const body = Buffer.from([0, 255, 128, 10]).toString('base64')
    const result = await send({ method: 'POST', path: '/bytes', body, base64: true })
    equal([result.isBase64Encoded, result.body], [true, body])
  })

  await test('cookies', async () => {
    const result = await send({ path: '/cookies', cookies: ['c=3', 'd=4'] })
    const { text, cookies } = read(result)
    equal(JSON.parse(text), { sent: 'c=3; d=4' })
    // A balancer without multi-value headers takes one value for each header name.
    equal(cookies.length, shape === 'ALB' ? 1 : 2, 'the number of cookies in the result')
  })

  await test('the address of the client, from X-Forwarded-For', async () => {
    equal(JSON.parse(read(await send({ path: '/address' })).text), { address: '203.0.113.7' })
  })

  await test('a stream of events that ends comes whole', async () => {
    const result = await send({ path: '/three' })
    equal(read(result).text.match(/^data: /gm)?.length, 3)
  })
}

await check('Lambda: with serve: false a job and a mail are accepted, and never run', async () => {
  let consumed = 0
  class Consumer {
    @Consume(createQueue<number>('reports'))
    run() {
      consumed++
    }
  }
  const transport = memoryMail()
  const app = await createApp({
    providers: [Consumer],
    plugins: [queues(), mail({ transport, from: 'shop@example.com' })],
    serve: false,
    logger: false,
  })
  await app.get(Queues).add(createQueue<number>('reports'), 1)
  await app.get(Mailer).send({ to: 'ada@example.com', subject: 'Hi', text: 'Hello' })
  await pause(100)
  equal([consumed, transport.sent.length], [0, 0])
  await app.close()
})

await check('Lambda: no schedule runs with serve: false', async () => {
  const before = seen.ticks
  await pause(80)
  equal(seen.ticks, before)
})

const { hino } = await import('./azure.js')

/** A request as the Functions host gives it to the worker. */
const azure = (method: string, path: string, body?: string | Buffer, headers: Record<string, string> = {}) =>
  hino(
    new HttpRequest({
      method,
      url: `https://check.azurewebsites.net${path}`,
      headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.7:50123', ...headers },
      ...(body !== undefined && { body: { bytes: Buffer.from(body as never) } }),
    }),
  )
const textOf = (result: { body?: unknown }) => new Response(result.body as never).text()

await check('Azure Functions: routes, the body limit and the address', async () => {
  const type = { 'content-type': 'application/json' }
  const results = [
    await azure('GET', '/hello'),
    await azure('POST', '/notes', '{"text":"hi"}', type),
    await azure('POST', '/notes', '{"text":""}', type),
    await azure('GET', '/secret'),
    await azure('GET', '/boom'),
    await azure('POST', '/small', 'x'.repeat(17)),
  ]
  equal(
    results.map((result) => result.status),
    [200, 201, 400, 403, 500, 413],
  )
  equal(await textOf(results[1]!), '{"text":"hi"}')
  equal(JSON.parse(await textOf(await azure('GET', '/address'))), { address: '203.0.113.7' })
})

await check('Azure Functions: two cookies, and binary bytes', async () => {
  const result = await azure('GET', '/cookies')
  equal(
    result.cookies?.map((cookie) => [cookie.name, cookie.value, cookie.path]),
    [
      ['a', '1', '/'],
      ['b', '2', '/'],
    ],
  )
  const bytes = Buffer.from([0, 255, 128, 10])
  const echoed = await azure('POST', '/bytes', bytes)
  equal([...new Uint8Array(await new Response(echoed.body as never).arrayBuffer())], [...bytes])
})

await check('Azure Functions: a cookie value that was encoded, and its attributes', async () => {
  const [signed, raw] = (await azure('GET', '/cookie-values')).cookies ?? []
  // The host encodes the value itself, so it gets the one from before Hono encoded it.
  equal(signed, {
    name: 'signed',
    value: 'a=b%c;d e+f/g',
    maxAge: 60,
    path: '/',
    expires: new Date(Date.UTC(2027, 0, 1)),
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
  })
  // A value that does not decode is passed as it is.
  equal(raw?.value, '100%')
})
