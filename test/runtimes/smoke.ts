/** The app over `app.fetch` and over a socket of the runtime that runs this file. */
import { createApp } from 'hinojs'
import { options, seen } from './app.js'
import { check, equal, pause } from './report.js'

declare const Bun: any
declare const Deno: any

type Send = (path: string, init?: RequestInit & { duplex?: 'half' }) => Promise<Response>

const app = await createApp(options())

async function serve(): Promise<{ url: string; stop: () => unknown }> {
  if (typeof Bun !== 'undefined') {
    const server = Bun.serve({ port: 0, fetch: app.fetch })
    return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
  }
  if (typeof Deno !== 'undefined') {
    const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen: () => {} }, app.fetch)
    return { url: `http://127.0.0.1:${server.addr.port}`, stop: () => server.shutdown() }
  }
  const { serve } = await import('@hono/node-server')
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, ({ port }) =>
      resolve({ url: `http://127.0.0.1:${port}`, stop: () => server.close() }),
    )
  })
}

const server = await serve()
const json = (value: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(value),
})
/** A body whose length nobody says: sent in chunks over a socket. */
const chunked = (...parts: string[]) => ({
  method: 'POST',
  duplex: 'half' as const,
  body: new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
      controller.close()
    },
  }),
})

const ways: Array<[string, Send]> = [
  ['app.fetch', async (path, init) => app.fetch(new Request(`http://localhost${path}`, init))],
  ['socket', (path, init) => fetch(server.url + path, init)],
]

for (const [way, send] of ways) {
  const test = (name: string, run: () => unknown) => check(`${way}: ${name}`, run)

  await test('a plain route', async () => {
    const response = await send('/hello')
    equal([response.status, await response.json()], [200, { hello: 'world' }])
  })

  await test('a validated route, good and bad input', async () => {
    const good = await send('/notes', json({ text: 'hi' }))
    equal([good.status, await good.json()], [201, { text: 'hi' }])
    const bad = await send('/notes', json({ text: '' }))
    equal([bad.status, bad.headers.get('content-type')], [400, 'application/problem+json'])
    await bad.text()
  })

  await test('a guarded route, refused and allowed', async () => {
    const refused = await send('/secret')
    await refused.text()
    const allowed = await send('/secret', { headers: { 'x-key': 'open' } })
    equal([refused.status, allowed.status, await allowed.json()], [403, 200, { secret: 42 }])
  })

  await test('an error in a handler', async () => {
    const response = await send('/boom')
    equal(response.status, 500)
    equal((await response.text()).includes('boom'), false, 'the message is in the answer')
    equal(
      seen.lines.some((line) => JSON.stringify(line).includes('boom')),
      true,
      'the error is logged',
    )
  })

  await test('a body under and over the limit, with a Content-Length', async () => {
    const under = await send('/small', {
      method: 'POST',
      body: 'x'.repeat(16),
      headers: { 'content-length': '16' },
    })
    equal([under.status, await under.json()], [201, { length: 16 }])
    const over = await send('/small', {
      method: 'POST',
      body: 'x'.repeat(17),
      headers: { 'content-length': '17' },
    })
    equal(over.status, 413)
    await over.text()
  })

  await test('a body under and over the limit, without a Content-Length', async () => {
    const under = await send('/small', chunked('12345678', '12345678'))
    equal([under.status, await under.json()], [201, { length: 16 }])
    const over = await send('/small', chunked('12345678', '123456789'))
    equal(over.status, 413)
    await over.text()
  })

  await test('an async context: the request id in the log line of a service', async () => {
    const response = await send('/notes', json({ text: 'context' }, { 'x-request-id': `id-${way.length}` }))
    await response.text()
    equal(
      seen.lines.some((line) => line.message === 'note added' && line.requestId === `id-${way.length}`),
      true,
    )
  })

  await test('an event reaches its listener', async () => {
    seen.events.length = 0
    await (await send('/notes', json({ text: 'heard' }))).text()
    equal(seen.events, ['heard'])
  })

  await test('two cookies', async () => {
    const response = await send('/cookies', { headers: { cookie: 'c=3' } })
    equal(response.headers.getSetCookie().length, 2, 'the number of Set-Cookie headers')
    equal(await response.json(), { sent: 'c=3' })
  })

  await test('a stream of server-sent events', async () => {
    const response = await send('/three')
    equal(response.headers.get('content-type')?.startsWith('text/event-stream'), true)
    const events = (await response.text()).match(/^data: .*$/gm)
    equal(events, ['data: {"n":1}', 'data: {"n":2}', 'data: {"n":3}'])
  })

  await test('a stream that its client leaves is ended', async () => {
    const before = seen.streamsEnded
    const abort = new AbortController()
    const response = await send('/forever', { signal: abort.signal })
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    abort.abort()
    for (let i = 0; i < 100 && seen.streamsEnded === before; i++) await pause(20)
    equal(seen.streamsEnded, before + 1)
  })
}

await check('socket: the address of the client', async () => {
  const response = await fetch(`${server.url}/address`)
  equal(await response.json(), { address: '127.0.0.1' })
})

await check('socket: a client that leaves aborts the signal of the handler', async () => {
  const before = seen.left
  await fetch(`${server.url}/slow`, { signal: AbortSignal.timeout(50) }).catch(() => {})
  for (let i = 0; i < 100 && seen.left === before; i++) await pause(10)
  equal(seen.left, before + 1)
})

await check('socket: the signal of a request that was answered', async () => {
  await (await fetch(`${server.url}/signal`)).text()
  await pause(50)
  // Deno aborts it too, unless it runs with --unstable-no-legacy-abort: docs/runtimes.md says so.
  equal(seen.signal?.aborted, typeof Deno !== 'undefined')
})

// Without `idleTimeout` this server closes after 10 seconds, so the route asks to be left alone.
await check('socket: a stream that is quiet for 12 seconds', async () => {
  const response = await fetch(`${server.url}/quiet?untimed=1`)
  equal((await response.text()).match(/^data: .*$/gm), ['data: {"n":1}', 'data: {"n":2}'])
})

await check('an interval job runs', async () => {
  for (let i = 0; i < 100 && seen.ticks === 0; i++) await pause(10)
  equal(seen.ticks > 0, true)
})

await check('app.close() ends open streams, stops the jobs and runs the shutdown hooks', async () => {
  const response = await fetch(`${server.url}/forever`)
  const reader = response.body!.getReader()
  await reader.read()
  const drained = (async () => {
    while (!(await reader.read()).done);
  })()
  const before = seen.streamsEnded
  await app.close()
  await drained
  const ticks = seen.ticks
  await pause(60)
  equal([seen.shutdowns, seen.streamsEnded - before, seen.ticks - ticks], [1, 1, 0])
})

await server.stop()
