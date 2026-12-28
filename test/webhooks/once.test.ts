// `once` of webhookSignature(): each delivery runs its handler once.
import { createHmac, randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { timeout } from 'hono/timeout'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { type IdempotencyStore, memoryStore } from '../../src/idempotency/index.js'
import {
  type AppOptions,
  Controller,
  createApp,
  createToken,
  type ExecutionContext,
  HttpCode,
  type Input,
  inject,
  Post,
  Public,
  reply,
  Sse,
  UseGuards,
} from '../../src/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import { type WebhookSignatureOptions, webhookSignature } from '../../src/webhooks/index.js'

const SECRET = 'a-test-secret'
const STANDARD = `whsec_${randomBytes(32).toString('base64')}`
const DAY = 24 * 60 * 60 * 1000

const logged: Array<{ level: string; message: string; fields: unknown }> = []
const line = (level: string) => (message: string, fields?: unknown) => logged.push({ level, message, fields })
const logger = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') }

afterEach(() => {
  logged.length = 0
  vi.useRealTimers()
})

const now = () => Math.floor(Date.now() / 1000)
const hex = (text: string, secret = SECRET) => createHmac('sha256', secret).update(text).digest('hex')

function standard(body: string, { id = 'msg_1', time = now(), secret = STANDARD } = {}) {
  const key = Buffer.from(secret.slice(6), 'base64')
  const signature = createHmac('sha256', key).update(`${id}.${time}.${body}`).digest('base64')
  return { 'webhook-id': id, 'webhook-timestamp': String(time), 'webhook-signature': `v1,${signature}` }
}
const stripe = (body: string, time = now(), secret = SECRET) => ({
  'stripe-signature': `t=${time},v1=${hex(`${time}.${body}`, secret)}`,
})
const slack = (body: string, time = now()) => ({
  'x-slack-request-timestamp': String(time),
  'x-slack-signature': `v0=${hex(`v0:${time}:${body}`)}`,
})
const github = (body: string, more: Record<string, string> = {}) => ({
  'x-hub-signature-256': `sha256=${hex(body)}`,
  ...more,
})

/** An app with a route behind the guard, whose handler does what the test says. */
async function receiver(
  options: WebhookSignatureOptions,
  work: (run: number) => unknown = () => undefined,
  more: Partial<AppOptions> = {},
) {
  let runs = 0
  @Controller('hook')
  class HookController {
    @Post(':shop')
    @UseGuards(webhookSignature(options))
    receive() {
      runs++
      return work(runs)
    }
  }
  const app = await createApp({ controllers: [HookController], logger, ...more })
  const send = async (body: string, headers: Record<string, string>, path = '/hook/a') =>
    app.hono.request(path, { method: 'POST', body, headers })
  return { app, send, runs: () => runs }
}

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe('a delivery that comes again', () => {
  test('is not another one whose body only has the field of the id by itself', async () => {
    const scheme = { header: 'x-hub-signature-256', prefix: 'sha256=', id: 'length' }
    const { send, runs } = await receiver({ secret: SECRET, scheme, once: memoryStore() }, () => ({}))
    // Each list has the length 1, which is not an id.
    for (const body of ['[1]', '[2]', '"a"', '"b"']) {
      expect((await send(body, github(body))).status, body).toBe(201)
    }
    expect(runs()).toBe(4)
  })

  test('is answered as a handler that returns nothing, and does not run', async () => {
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() }, () => ({ took: true }))
    const first = await send('{}', standard('{}'))
    expect([first.status, await first.json()]).toEqual([201, { took: true }])
    // The sender signs a new time when it tries again.
    const again = await send('{}', standard('{}', { time: now() - 60 }))
    expect([again.status, await again.text()]).toEqual([204, ''])
    expect(runs()).toBe(1)
    expect(logged).toContainEqual({
      level: 'info',
      message: 'Webhook sent again, and not handled again',
      fields: { route: 'POST /hook/:shop', path: '/hook/a', key: expect.stringMatching(/^webhook:/) },
    })
    expect((await send('{}', standard('{}', { id: 'msg_2' }))).status).toBe(201)
    expect(runs()).toBe(2)
  })

  test('has the status of the route', async () => {
    @Controller('hook')
    class HookController {
      @Post()
      @HttpCode(200)
      @UseGuards(webhookSignature({ secret: STANDARD, once: memoryStore() }))
      receive() {
        return 'ok'
      }
    }
    const app = await createApp({ controllers: [HookController], logger })
    const send = () => app.request('/hook', { method: 'POST', body: '{}', headers: standard('{}') })
    const answers = [await send(), await send()]
    expect(await Promise.all(answers.map(async (a) => [a.status, await a.text()]))).toEqual([
      [200, 'ok'],
      [200, ''],
    ])
  })

  test('is one also with another path, query, header or signature beside the right one', async () => {
    const { send, runs } = await receiver({ secret: SECRET, scheme: 'stripe', once: memoryStore() })
    const body = '{"no":"id"}'
    const headers = stripe(body)
    await send(body, headers)
    await send(body, headers, '/hook/b?x=1')
    await send(body, { 'stripe-signature': `${headers['stripe-signature']},v1=${'0'.repeat(64)}` })
    await send(body, { ...headers, 'x-other': '1' })
    expect(runs()).toBe(1)
  })

  test('is one also while the secret is changed', async () => {
    const once = memoryStore()
    const old = await receiver({ secret: ['old', 'new'], scheme: 'stripe', once })
    const body = '{"no":"id"}'
    const time = now()
    await old.send(body, stripe(body, time, 'old'))
    const next = await receiver({ secret: 'new', scheme: 'stripe', once })
    expect((await next.send(body, stripe(body, time, 'new'))).status).toBe(204)
    expect(next.runs()).toBe(0)
  })

  test('is another one on another route: a sender may have two endpoints', async () => {
    const guard = webhookSignature({ secret: STANDARD, once: memoryStore() })
    const ran: string[] = []
    @Controller('hook')
    class HookController {
      @Post('a')
      @UseGuards(guard)
      a() {
        ran.push('a')
      }
      @Post('b')
      @UseGuards(guard)
      b() {
        ran.push('b')
      }
    }
    const app = await createApp({ controllers: [HookController], logger })
    const init = { method: 'POST', body: '{}', headers: standard('{}') }
    for (const path of ['a', 'b', 'a', 'b']) await app.request(`/hook/${path}`, init)
    expect(ran).toEqual(['a', 'b'])
  })

  test('with a wrong signature is refused, and takes nothing', async () => {
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() })
    const other = `whsec_${randomBytes(32).toString('base64')}`
    expect((await send('{}', standard('{}', { secret: other }))).status).toBe(401)
    expect((await send('{}', standard('{}'))).status).toBe(204)
    expect((await send('{}', standard('{}', { secret: other }))).status).toBe(401)
    expect(runs()).toBe(1)
  })
})

describe('one handler with several rows', () => {
  const versions = ['1', '2', '3']
  const json = (version: string) => ({ accept: `application/json;v=${version}` })
  test.each<[string, Partial<AppOptions>, Array<[string, Record<string, string>]>]>([
    [
      'versions in a header',
      { versioning: { type: 'header', header: 'x-version', defaultVersion: versions } },
      versions.map((version) => ['/hook', { 'x-version': version }]),
    ],
    [
      'versions in the media type',
      { versioning: { type: 'media-type', key: 'v=', defaultVersion: versions } },
      versions.map((version) => ['/hook', json(version)]),
    ],
    [
      'versions in the path',
      { versioning: { type: 'path', defaultVersion: versions } },
      versions.map((version) => [`/v${version}/hook`, {}]),
    ],
    ['two paths', {}, ['/hook', '/hook/b'].map((path) => [path, {}])],
  ])('%s: a recorded request runs once', async (_name, more, places) => {
    let runs = 0
    @Controller('hook')
    class HookController {
      @Post()
      @Post('b')
      @UseGuards(webhookSignature({ secret: STANDARD, once: memoryStore() }))
      receive() {
        runs++
      }
    }
    const app = await createApp({ controllers: [HookController], logger, ...more })
    const headers = standard('{}')
    const statuses = []
    for (const [path, own] of places) {
      const response = await app.request(path, {
        method: 'POST',
        body: '{}',
        headers: { ...headers, ...own },
      })
      statuses.push(response.status)
    }
    expect(statuses).toEqual(places.map(() => 204))
    expect(runs).toBe(1)
  })
})

describe('what makes a delivery', () => {
  test('Stripe: the id of the event, although a retry has another time and body', async () => {
    const { send, runs } = await receiver({ secret: SECRET, scheme: 'stripe', once: memoryStore() })
    const event = (id: string, pending: number) => JSON.stringify({ id, pending_webhooks: pending })
    await send(event('evt_1', 2), stripe(event('evt_1', 2), now() - 60))
    await send(event('evt_1', 1), stripe(event('evt_1', 1)))
    expect(runs()).toBe(1)
    await send(event('evt_2', 1), stripe(event('evt_2', 1)))
    expect(runs()).toBe(2)
  })

  test('Slack: the id of the event, and for a command what is signed', async () => {
    const { send, runs } = await receiver({ secret: SECRET, scheme: 'slack', once: memoryStore() })
    const event = '{"event_id":"Ev1"}'
    await send(event, slack(event, now() - 60))
    await send(event, slack(event))
    expect(runs()).toBe(1)
    const command = 'command=%2Fdeploy'
    await send(command, slack(command, now() - 60))
    await send(command, slack(command))
    // Two commands, one of them sent twice.
    await send(command, slack(command, now() - 60))
    expect(runs()).toBe(3)
  })

  test('GitHub: the body, since X-GitHub-Delivery is not signed', async () => {
    const { send, runs } = await receiver({ secret: SECRET, scheme: 'github', once: memoryStore() })
    await send('{"ref":"a"}', github('{"ref":"a"}', { 'x-github-delivery': '1' }))
    await send('{"ref":"a"}', github('{"ref":"a"}', { 'x-github-delivery': '2' }))
    expect(runs()).toBe(1)
    await send('{"ref":"b"}', github('{"ref":"b"}', { 'x-github-delivery': '1' }))
    expect(runs()).toBe(2)
  })

  test('a scheme of your own names the field, which must hold a text or a number', async () => {
    const scheme = { header: 'x-hub-signature-256', prefix: 'sha256=', id: 'delivery' }
    const { send, runs } = await receiver({ secret: SECRET, scheme, once: memoryStore() }, () => ({}))
    for (const body of ['{"delivery":7,"try":1}', '{"delivery":7,"try":2}']) await send(body, github(body))
    expect(runs()).toBe(1)
    // An object would be one text for all.
    for (const body of ['{"delivery":{"a":1}}', '{"delivery":{"a":2}}', 'null', '[]']) {
      await send(body, github(body))
    }
    expect(runs()).toBe(5)
  })
})

describe('a handler that fails', () => {
  test.each([
    ['throws', () => Promise.reject(new Error('down'))],
    ['answers with an error', () => reply(503, { sorry: true })],
    ['sends the client elsewhere', () => new Response(null, { status: 302, headers: { location: '/' } })],
  ])('%s: the next try runs, and one that succeeds is the last', async (_name, failing) => {
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() }, (run) =>
      run < 3 ? failing() : undefined,
    )
    const headers = standard('{}')
    const statuses = []
    for (let i = 0; i < 5; i++) statuses.push((await send('{}', headers)).status)
    expect(statuses[0]).toBeGreaterThan(299)
    expect(statuses.slice(2)).toEqual([204, 204, 204])
    expect(runs()).toBe(3)
  })

  test('a body that the schema refuses is not done', async () => {
    const schema = { body: z.object({ type: z.literal('paid') }) }
    const once = memoryStore()
    const keep = vi.spyOn(once, 'keep')
    @Controller('hook')
    class HookController {
      @Post('', schema)
      @UseGuards(webhookSignature({ secret: STANDARD, once }))
      receive(_input: Input<typeof schema>) {}
    }
    const app = await createApp({ controllers: [HookController], logger })
    const headers = { ...standard('{}'), 'content-type': 'application/json' }
    const init = { method: 'POST', body: '{}', headers }
    expect([(await app.request('/hook', init)).status, (await app.request('/hook', init)).status]).toEqual([
      400, 400,
    ])
    expect(keep).not.toHaveBeenCalled()
  })

  test('a guard behind the signature refuses before the delivery is taken', async () => {
    const once = memoryStore()
    const claim = vi.spyOn(once, 'claim')
    @Controller('hook')
    class HookController {
      @Post()
      @UseGuards(webhookSignature({ secret: STANDARD, once }), () => false)
      receive() {}
    }
    const app = await createApp({ controllers: [HookController], logger })
    const init = { method: 'POST', body: '{}', headers: standard('{}') }
    expect((await app.request('/hook', init)).status).toBe(403)
    expect(claim).not.toHaveBeenCalled()
  })
})

describe('two at the same moment', () => {
  test('one runs, and the other is told to come again', async () => {
    const work = gate()
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() }, () => work.opened)
    const headers = standard('{}')
    const all = Array.from({ length: 5 }, () => send('{}', headers))
    await vi.waitFor(() => expect(runs()).toBe(1))
    work.open()
    const statuses = (await Promise.all(all)).map((response) => response.status)
    expect(statuses.sort()).toEqual([204, 409, 409, 409, 409])
    expect((await send('{}', headers)).status).toBe(204)
    expect(runs()).toBe(1)
  })

  test('a handler that goes on after a timeout has answered holds its delivery, and is done when it ends', async () => {
    const work = gate()
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() }, () => work.opened, {
      middleware: [timeout(30)],
    })
    const headers = standard('{}')
    expect((await send('{}', headers)).status).toBe(504)
    expect((await send('{}', headers)).status).toBe(409)
    work.open()
    await vi.waitFor(async () => expect((await send('{}', headers)).status).toBe(204))
    expect(runs()).toBe(1)
  })

  test('a handler that is slower than the claim keeps it, and a process that ended does not', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const work = gate()
    const { send, runs } = await receiver({ secret: STANDARD, once: memoryStore() }, () => work.opened)
    const body = '{}'
    const first = send(body, standard(body))
    await vi.waitFor(() => expect(runs()).toBe(1))
    for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(20_000)
    expect((await send(body, standard(body))).status).toBe(409)
    work.open()
    expect((await first).status).toBe(204)
    expect(vi.getTimerCount()).toBe(0)

    // What a process that ended in the middle leaves behind: a claim that nobody renews.
    const once = memoryStore()
    let left = true
    const dying: IdempotencyStore = {
      ...once,
      claim: (key, owner, request, lifetime) => {
        if (left) once.claim(key, 'of a process that ended', request, lifetime)
        left = false
        return once.claim(key, owner, request, lifetime)
      },
    }
    const other = await receiver({ secret: STANDARD, once: dying })
    expect((await other.send(body, standard(body))).status).toBe(409)
    await vi.advanceTimersByTimeAsync(61_000)
    expect((await other.send(body, standard(body))).status).toBe(204)
    expect(other.runs()).toBe(1)
  })
})

describe('the store', () => {
  const broken = (what: Partial<IdempotencyStore>): IdempotencyStore => ({ ...memoryStore(), ...what })
  const down = () => Promise.reject(new Error('Redis is down'))

  test('that cannot be asked: nothing is done, and the sender hears a 503', async () => {
    const { send, runs } = await receiver({ secret: STANDARD, once: broken({ claim: down }) })
    expect((await send('{}', standard('{}'))).status).toBe(503)
    expect(runs()).toBe(0)
  })

  test('that throws at once, or hangs, is the same', async () => {
    const throwing = () => {
      throw new Error('closed')
    }
    const first = await receiver({ secret: STANDARD, once: broken({ claim: throwing, release: throwing }) })
    expect((await first.send('{}', standard('{}'))).status).toBe(503)
    const hanging = await receiver({
      secret: STANDARD,
      once: broken({ claim: () => new Promise(() => {}) }),
    })
    expect((await hanging.send('{}', standard('{}'))).status).toBe(503)
    expect(first.runs() + hanging.runs()).toBe(0)
  })

  test('that fails after the work: the sender hears that it is done, and the log that it is not kept', async () => {
    const { send } = await receiver({ secret: STANDARD, once: broken({ keep: down }) })
    expect((await send('{}', standard('{}'))).status).toBe(204)
    expect(logged.map((l) => l.message)).toContainEqual(expect.stringMatching(/could not be remembered/))
  })

  test('that fails to give back what failed: the answer of the handler stays', async () => {
    const { send } = await receiver({ secret: STANDARD, once: broken({ release: down }) }, () => reply(502))
    expect((await send('{}', standard('{}'))).status).toBe(502)
    expect(logged.map((l) => l.message)).toContainEqual(expect.stringMatching(/could not be given back/))
  })

  test('that gave the delivery to another one is an error in the log', async () => {
    const { send } = await receiver({ secret: STANDARD, once: broken({ keep: () => false }) })
    expect((await send('{}', standard('{}'))).status).toBe(204)
    expect(logged.map((l) => l.message)).toContainEqual(expect.stringMatching(/handled twice/))
  })

  test('is asked to remember for `keep`, and for seven days without it', async () => {
    for (const keep of [undefined, 3 * DAY]) {
      const once = memoryStore()
      const spy = vi.spyOn(once, 'keep')
      const { send } = await receiver({ secret: STANDARD, once, ...(keep && { keep }) })
      await send('{}', standard('{}'))
      expect(spy.mock.calls[0]![3]).toBe(keep ?? 7 * DAY)
    }
  })

  test('may come from a provider: a function that injects, called once for each app', async () => {
    const SEEN = createToken<IdempotencyStore>('SEEN')
    const store = memoryStore()
    const once = vi.fn(() => inject(SEEN))
    const options = { secret: () => STANDARD, once }
    const more = { providers: [{ provide: SEEN, useFactory: async () => store }] }
    const { send, runs } = await receiver(options, undefined, more)
    await send('{}', standard('{}'))
    await send('{}', standard('{}'))
    expect([runs(), once.mock.calls.length]).toEqual([1, 1])
  })
})

describe('what is wrong is said before a request', () => {
  test.each([
    [{ keep: DAY }, /`keep` is for `once`/],
    [{ once: memoryStore(), keep: 1000 }, /at least 600000 \(twice the `tolerance`\)/],
    [{ once: memoryStore(), keep: 1.5 * DAY + 0.5 }, /whole number/],
    [{ once: {} as IdempotencyStore }, /`once` is a store of hinojs\/idempotency/],
    [{ once: memoryStore(), scheme: { header: 'x-a', id: '' } }, /`scheme.id`/],
  ])('%#', (options, message) => {
    expect(() => webhookSignature({ secret: STANDARD, ...options })).toThrow(message)
  })

  test('a function that returns no store stops the boot', async () => {
    const once = () => undefined as unknown as IdempotencyStore
    await expect(receiver({ secret: STANDARD, once })).rejects.toThrow(/`once` is a store/)
  })

  test('one guard on the class and the method is one', async () => {
    const guard = webhookSignature({ secret: STANDARD, once: memoryStore() })
    let runs = 0
    @Public()
    @Controller('hook')
    @UseGuards(guard)
    class HookController {
      @Post()
      @UseGuards(guard)
      receive() {
        runs++
      }
    }
    const app = await createApp({ controllers: [HookController], logger })
    const send = () => app.request('/hook', { method: 'POST', body: '{}', headers: standard('{}') })
    expect([(await send()).status, (await send()).status, runs]).toEqual([204, 204, 1])
  })

  test('two guards with it on one route stop the boot, and so does a stream', async () => {
    const guard = () => webhookSignature({ secret: STANDARD, once: memoryStore() })
    @Controller('hook')
    @UseGuards(guard())
    class Twice {
      @Post()
      @UseGuards(guard())
      receive() {}
    }
    await expect(createApp({ controllers: [Twice], logger })).rejects.toThrow(
      /Twice.receive has several webhookSignature\(\) with `once`/,
    )
    @Controller('hook')
    class Stream {
      @Post()
      @Sse()
      @UseGuards(guard())
      async *receive() {
        yield 1
      }
    }
    await expect(createApp({ controllers: [Stream], logger })).rejects.toThrow(/Stream.receive has @Sse\(\)/)
  })

  test('a mounted router cannot have it', async () => {
    const guards = [webhookSignature({ secret: STANDARD, once: memoryStore() })]
    const mount = [{ path: '/hooks', router: new Hono(), public: true as const, guards }]
    await expect(createApp({ mount, logger })).rejects.toThrow(/mounted at \/hooks .* `once`/)
  })

  test('nor a guard around it, which would leave it out without a word', async () => {
    const guard = webhookSignature({ secret: STANDARD, once: memoryStore() })
    @Controller('hook')
    class HookController {
      @Post()
      @UseGuards((context: ExecutionContext) => guard(context))
      receive() {}
    }
    const app = await createApp({ controllers: [HookController], logger })
    const response = await app.request('/hook', { method: 'POST', body: '{}', headers: standard('{}') })
    expect(response.status).toBe(500)
  })
})

test('the OpenAPI document has the two answers more', async () => {
  const { app } = await receiver({ secret: STANDARD, once: memoryStore() })
  const document = createOpenApiDocument(app, { info: { title: 't', version: '1' } })
  const responses = document.paths['/hook/{shop}']!.post!.responses as object
  expect(Object.keys(responses)).toEqual(expect.arrayContaining(['401', '409', '503']))
  const without = await receiver({ secret: STANDARD })
  const plain = createOpenApiDocument(without.app, { info: { title: 't', version: '1' } })
  expect(Object.keys(plain.paths['/hook/{shop}']!.post!.responses as object)).not.toContain('409')
})

test('close() waits for a handler whose sender has hung up, and the delivery is remembered', async () => {
  const work = gate()
  const kept: string[] = []
  let storeOpen = true
  const memory = memoryStore()
  const once: IdempotencyStore = {
    ...memory,
    keep: (...args) => {
      kept.push(storeOpen ? 'kept' : 'too late')
      return memory.keep(...args)
    },
  }
  const stop = () => {
    storeOpen = false
  }
  const plugins = [{ name: 'store', stop }]
  const { app, send, runs } = await receiver({ secret: STANDARD, once }, () => work.opened, { plugins })
  // Nobody holds the answer: as after a sender that has hung up.
  void send('{}', standard('{}'))
  await vi.waitFor(() => expect(runs()).toBe(1))
  let closed = false
  const closing = app.close().then(() => {
    closed = true
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect([closed, storeOpen]).toEqual([false, true])
  expect((await send('{}', standard('{}', { id: 'msg_2' }))).status).toBe(503)
  work.open()
  await closing
  expect(kept).toEqual(['kept'])
  expect(runs()).toBe(1)
})
