import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { getRequestListener } from '@hono/node-server'
import type { Context, MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { afterEach, describe, expect, expectTypeOf, test, vi } from 'vitest'
import { z } from 'zod'
import { Idempotent, idempotency, memoryStore } from '../../src/idempotency/index.js'
import {
  type AppOptions,
  BodyLimit,
  type CanActivate,
  ConflictException,
  Controller,
  createApp,
  createConfig,
  type ExecutionContext,
  Get,
  type GuardFunction,
  type Input,
  inject,
  keepRawBody,
  Post,
  Public,
  rawBody,
  UnauthorizedException,
  Use,
  UseGuards,
} from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { createOpenApiDocument } from '../../src/openapi/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { type WebhookSignatureOptions, webhookSignature } from '../../src/webhooks/index.js'

const SECRET = 'a-test-secret'
const STANDARD = `whsec_${randomBytes(32).toString('base64')}`

const github = { header: 'x-hub-signature-256', prefix: 'sha256=' }
const stripe = {
  header: 'stripe-signature',
  prefix: 'v1=',
  timestamp: { prefix: 't=' },
  signed: '{timestamp}.{body}',
}
const slack = {
  header: 'x-slack-signature',
  prefix: 'v0=',
  timestamp: { header: 'x-slack-request-timestamp' },
  signed: 'v0:{timestamp}:{body}',
}

const logged: Array<{ level: string; message: string; fields: unknown }> = []
const line = (level: string) => (message: string, fields?: unknown) => logged.push({ level, message, fields })
const logger = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') }
const errors = () =>
  logged.map((l) => String((l.fields as { error?: Error } | undefined)?.error?.message ?? '')).join('\n')
const reasons = () => logged.flatMap((l) => (l.fields as { reason?: string } | undefined)?.reason ?? [])

afterEach(() => {
  logged.length = 0
  vi.useRealTimers()
})

const at = (seconds: number) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(seconds * 1000)
}
const now = () => Math.floor(Date.now() / 1000)
const hmac = (key: string | Buffer, ...parts: Array<string | Uint8Array>) => {
  const mac = createHmac('sha256', key)
  for (const part of parts) mac.update(part)
  return mac
}
const hex = (body: string | Uint8Array, secret = SECRET) => hmac(secret, body).digest('hex')

/** The headers of a request signed as Standard Webhooks has it. */
function standard(body: string | Uint8Array, { id = 'msg_1', time = now(), secret = STANDARD } = {}) {
  const key = Buffer.from(secret.slice(6), 'base64')
  return {
    'webhook-id': id,
    'webhook-timestamp': String(time),
    'webhook-signature': `v1,${hmac(key, `${id}.${time}.`, body).digest('base64')}`,
  }
}

/** An app with one route behind the guard, whose handler says which bytes it got. */
async function receiver(options: WebhookSignatureOptions, more: Partial<AppOptions> = {}) {
  @Controller('hook')
  class HookController {
    @Post()
    @UseGuards(webhookSignature(options))
    async receive(_input: unknown, c: Context) {
      return { raw: Buffer.from(await rawBody(c)).toString('hex') }
    }
  }
  const app = await createApp({ controllers: [HookController], logger, ...more })
  const send = (body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string>) =>
    app.hono.request('/hook', { method: 'POST', body, headers })
  return { app, send }
}

// By hand, with the store alone. `once` does it for a handler: see once.test.ts.
test('a delivery that is sent again does its work once, and again only after a failure', async () => {
  const seen = memoryStore()
  let failures = 1
  const done: string[] = []
  let goOn = () => {}
  @Controller('hook')
  class HookController {
    @Post()
    @UseGuards(webhookSignature({ secret: STANDARD }))
    async receive(_input: unknown, c: Context) {
      const delivery = c.req.header('webhook-id')!
      const owner = randomUUID()
      const before = await seen.claim(delivery, owner, 'delivery', 60_000)
      if (before?.response !== undefined) return
      if (before) throw new ConflictException('This delivery is being handled')
      try {
        if (failures-- > 0) throw new Error('down')
        await new Promise<void>((resolve) => {
          goOn = resolve
        })
        done.push(delivery)
      } catch (error) {
        await seen.release(delivery, owner)
        throw error
      }
      await seen.keep(delivery, owner, { request: 'delivery', response: 'done' }, 60_000)
    }
  }
  const app = await createApp({ controllers: [HookController], logger })
  const body = '{}'
  const headers = standard(body)
  const send = async () => (await app.hono.request('/hook', { method: 'POST', body, headers })).status
  expect(await send()).toBe(500)
  const first = send()
  await vi.waitFor(async () => expect(await send()).toBe(409))
  goOn()
  expect(await first).toBe(204)
  expect(await send()).toBe(204)
  expect(done).toEqual(['msg_1'])
})

describe('the examples of the senders, and of Standard Webhooks', () => {
  test('GitHub: validating webhook deliveries', async () => {
    const { send } = await receiver({ secret: "It's a Secret to Everybody", scheme: github })
    const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
    expect((await send('Hello, World!', { 'x-hub-signature-256': signature })).status).toBe(201)
    expect((await send('Hello, World?', { 'x-hub-signature-256': signature })).status).toBe(401)
  })

  test('Slack: verifying requests from Slack', async () => {
    at(1531420618)
    const { send } = await receiver({ secret: '8f742231b10e8888abcd99yyyzzz85a5', scheme: slack })
    const body =
      'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c'
    const headers = {
      'content-type': 'application/x-www-form-urlencoded',
      'x-slack-request-timestamp': '1531420618',
      'x-slack-signature': 'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503',
    }
    expect((await send(body, headers)).status).toBe(201)
  })

  // Stripe publishes no example with its secret: the signature was made with `openssl dgst`.
  test('Stripe: a signature made with openssl', async () => {
    at(1492774577)
    const secret = 'whsec_test_hino_not_a_real_secret'
    const { send } = await receiver({ secret, scheme: stripe })
    const v1 = 'f554f9d676d4e0660480da80f06a4adff7d856cc580247eb0fe3686b3fa4e2d2'
    const response = await send('{"id":"evt_test_hino","object":"event"}', {
      'stripe-signature': `t=1492774577,v1=${v1},v0=${'0'.repeat(64)}`,
    })
    expect(response.status).toBe(201)
  })

  test('Standard Webhooks: the vector of the Go library', async () => {
    at(1614265330)
    const { send } = await receiver({ secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw' })
    const response = await send('{"test": 2432232314}', {
      'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
      'webhook-timestamp': '1614265330',
      'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
    })
    expect(response.status).toBe(201)
  })

  test('bytes that are not text, as openssl signs them', async () => {
    const { send } = await receiver({ secret: 'bytes-secret', scheme: github })
    const bytes = new Uint8Array([0xff, 0x00, 0xfe, 0x0a])
    const signature = 'sha256=31af8585b24937a296e2d11b99e01430790c427bd83832943343b652136ab383'
    const response = await send(bytes, { 'x-hub-signature-256': signature })
    expect(await response.json()).toEqual({ raw: 'ff00fe0a' })
  })

  test('a base64 signature of another scheme', async () => {
    const scheme = { header: 'x-shop-hmac', encoding: 'base64' } as const
    const { send } = await receiver({ secret: SECRET, scheme })
    const signature = hmac(SECRET, 'x').digest('base64')
    expect((await send('x', { 'x-shop-hmac': signature })).status).toBe(201)
  })
})

describe('the senders by name', () => {
  test('github', async () => {
    const { send } = await receiver({ secret: "It's a Secret to Everybody", scheme: 'github' })
    const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
    expect((await send('Hello, World!', { 'x-hub-signature-256': signature })).status).toBe(201)
  })

  test('slack', async () => {
    at(1_700_000_000)
    const { send } = await receiver({ secret: SECRET, scheme: 'slack' })
    const headers = {
      'x-slack-request-timestamp': '1700000000',
      'x-slack-signature': `v0=${hex('v0:1700000000:a=1')}`,
    }
    expect((await send('a=1', headers)).status).toBe(201)
  })

  test('stripe, whose whsec_ is a part of the text', async () => {
    at(1492774577)
    const { send } = await receiver({ secret: 'whsec_test_hino_not_a_real_secret', scheme: 'stripe' })
    const v1 = 'f554f9d676d4e0660480da80f06a4adff7d856cc580247eb0fe3686b3fa4e2d2'
    const headers = { 'stripe-signature': `t=1492774577,v1=${v1}` }
    expect((await send('{"id":"evt_test_hino","object":"event"}', headers)).status).toBe(201)
  })

  test('svix: the vector of Standard Webhooks under its headers', async () => {
    at(1614265330)
    const { send } = await receiver({ secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', scheme: 'svix' })
    const headers = {
      'svix-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
      'svix-timestamp': '1614265330',
      'svix-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
    }
    expect((await send('{"test": 2432232314}', headers)).status).toBe(201)
    const standardNames = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.replace('svix', 'webhook'), value]),
    )
    expect((await send('{"test": 2432232314}', standardNames)).status).toBe(401)
  })

  test('standard is the default, and a name that is not known stops at once', () => {
    expect(() => webhookSignature({ secret: STANDARD, scheme: 'standard' })).not.toThrow()
    for (const scheme of ['shopify', 'toString', '__proto__']) {
      expect(() => webhookSignature({ secret: 'x', scheme: scheme as 'github' })).toThrow(/`scheme` is/)
    }
  })
})

describe('a secret that is a function', () => {
  const Keys = createConfig(z.object({ KEY: z.string() }), { source: { KEY: 'from-config' } })
  const request = (key: string) => ({
    method: 'POST',
    body: 'x',
    headers: { 'x-hub-signature-256': `sha256=${hex('x', key)}` },
  })

  test('is asked once at boot for each app, and may inject', async () => {
    const secret = vi.fn(() => inject(Keys).KEY)
    const guard = webhookSignature({ secret, scheme: 'github' })

    @Controller('hook')
    class HookController {
      @Post('a')
      @UseGuards(guard)
      a() {}

      @Post('b')
      @UseGuards(guard)
      b() {}
    }
    const app = await createApp({ controllers: [HookController], logger })
    expect(secret).toHaveBeenCalledTimes(1)
    expect((await app.hono.request('/hook/a', request('from-config'))).status).toBe(204)
    expect((await app.hono.request('/hook/b', request('other'))).status).toBe(401)
    expect(secret).toHaveBeenCalledTimes(1)

    const test = await createTestApp({
      controllers: [HookController],
      overrides: [{ provide: Keys, useValue: { KEY: 'for-tests' } }],
    })
    expect((await test.request('/hook/a', request('for-tests'))).status).toBe(204)
    expect((await test.request('/hook/a', request('from-config'))).status).toBe(401)
  })

  test.each<[string, unknown]>([
    ['empty', ''],
    ['missing', undefined],
    ['an empty list', []],
    ['a promise', Promise.resolve('x')],
  ])('stops the boot when it gives %s', async (_name, value) => {
    @Controller('hook')
    class HookController {
      @Post()
      @UseGuards(webhookSignature({ secret: () => value as string, scheme: 'github' }))
      a() {}
    }
    await expect(createApp({ controllers: [HookController], logger })).rejects.toThrow(
      /webhookSignature\(\): `secret`/,
    )
  })

  test('is read for a mounted router too, and not by a guard of your own', async () => {
    const guard = webhookSignature({ secret: () => SECRET, scheme: 'github' })
    const router = new Hono().post('/', (c) => c.text('ok'))
    const app = await createApp({ mount: [{ path: 'm', router, public: true, guards: [guard] }], logger })
    expect((await app.hono.request('/m', request(SECRET))).status).toBe(200)
    expect((await app.hono.request('/m', request('other'))).status).toBe(401)
    expect(() => (guard as GuardFunction)({} as ExecutionContext)).toThrow(/read at boot/)
  })
})

describe('a guard that `@Public()` would take off', () => {
  const inner = webhookSignature({ secret: SECRET, scheme: 'github' })
  /** A guard of one's own around the check: nothing tells that it is more than a login. */
  class Wrapper implements CanActivate {
    canActivate(context: ExecutionContext) {
      return (inner as GuardFunction)(context)
    }
  }
  const boot = (controller: new () => unknown) => createApp({ controllers: [controller], logger })
  const refused = /@Public\(\) takes off the guard Wrapper, which would never run/

  test('of a member with @Public() on it', async () => {
    @Controller('a')
    class OpenController {
      @Public()
      @Post()
      @UseGuards(Wrapper)
      receive() {}
    }
    await expect(boot(OpenController)).rejects.toThrow(refused)
    await expect(boot(OpenController)).rejects.toThrow(/OpenController\.receive/)
  })

  test('of a member or of the class, with @Public() on the class', async () => {
    @Public()
    @Controller('a')
    class MemberController {
      @Post()
      @UseGuards(Wrapper)
      receive() {}
    }

    @Public()
    @Controller('b')
    @UseGuards(Wrapper)
    class ClassController {
      @Post()
      receive() {}
    }
    await expect(boot(MemberController)).rejects.toThrow(refused)
    await expect(boot(ClassController)).rejects.toThrow(refused)
  })

  test("not the class's or the app's, which a member's @Public() takes off as meant", async () => {
    @Controller('a')
    @UseGuards(Wrapper)
    class Controller_ {
      @Public()
      @Post()
      open() {}
    }
    const app = await createApp({ controllers: [Controller_], guards: [Wrapper], logger })
    expect((await app.hono.request('/a', { method: 'POST' })).status).toBe(204)
  })

  test('of a mounted router with `public: true`', async () => {
    const router = new Hono()
    await expect(
      createApp({ mount: [{ path: 'm', router, public: true, guards: [Wrapper] }], logger }),
    ).rejects.toThrow(/the router mounted at m: `public: true` takes off the guard Wrapper/)
  })

  test('a signature is not a guard of the whole app', async () => {
    await expect(createApp({ guards: [inner], logger })).rejects.toThrow(/createApp\(\{ guards \}\)/)
  })
})

describe('hostile signatures', () => {
  const body = '{"n":1}'
  const good = hex(body)

  test.each([
    ['none', {}],
    ['empty', { 'x-hub-signature-256': '' }],
    ['the prefix alone', { 'x-hub-signature-256': 'sha256=' }],
    ['no prefix', { 'x-hub-signature-256': good }],
    ['another prefix', { 'x-hub-signature-256': `sha1=${good}` }],
    ['too short', { 'x-hub-signature-256': `sha256=${good.slice(0, 62)}` }],
    ['too long', { 'x-hub-signature-256': `sha256=${good}00` }],
    ['not hex', { 'x-hub-signature-256': `sha256=${'z'.repeat(64)}` }],
    ['hex and more', { 'x-hub-signature-256': `sha256=${good}zz` }],
    ['of another secret', { 'x-hub-signature-256': `sha256=${hex(body, 'other')}` }],
    ['separators alone', { 'x-hub-signature-256': ',,, ,' }],
  ] as Array<[string, Record<string, string>]>)('refused: %s', async (_name, headers) => {
    const { send } = await receiver({ secret: SECRET, scheme: github })
    const response = await send(body, headers)
    expect(response.status).toBe(401)
    expect(((await response.json()) as { detail: string }).detail).toBe(
      'The webhook signature is missing or wrong',
    )
    expect(reasons()).toHaveLength(1)
  })

  test('hex in capitals, several values, a repeated header, and very many', async () => {
    const { app, send } = await receiver({ secret: SECRET, scheme: github })
    expect((await send(body, { 'x-hub-signature-256': `sha256=${good.toUpperCase()}` })).status).toBe(201)
    const repeated = new Headers({ 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` })
    repeated.append('x-hub-signature-256', `sha256=${good}`)
    expect((await app.hono.request('/hook', { method: 'POST', body, headers: repeated })).status).toBe(201)
    const many = `sha256=${'0'.repeat(64)},`.repeat(10_000)
    expect((await send(body, { 'x-hub-signature-256': many })).status).toBe(401)
    expect((await send(body, { 'x-hub-signature-256': `${many}sha256=${good}` })).status).toBe(201)
  })

  test('base64 has to be the standard one, with its padding', async () => {
    const { send } = await receiver({ secret: STANDARD })
    const headers = standard(body, { id: 'msg_url' })
    // A signature with a character that the URL-safe alphabet writes otherwise.
    let n = 0
    let made = headers
    while (!/[+/]/.test(made['webhook-signature'])) made = standard(body, { id: `msg_${n++}` })
    const signature = made['webhook-signature']
    const variant = (text: string) => send(body, { ...made, 'webhook-signature': text })
    expect((await variant(signature)).status).toBe(201)
    expect((await variant(signature.replace(/=+$/, ''))).status).toBe(401)
    expect((await variant(signature.replaceAll('+', '-').replaceAll('/', '_'))).status).toBe(401)
    expect((await variant(`${signature}AAAA`)).status).toBe(401)
    expect((await variant(`v1a,AAAA ${signature}`)).status).toBe(201)
    expect((await variant(signature.replace('v1,', 'v2,'))).status).toBe(401)
  })

  test('each of the three headers of Standard Webhooks is needed and signed', async () => {
    const { send } = await receiver({ secret: STANDARD })
    const headers = standard(body)
    for (const name of Object.keys(headers) as Array<keyof typeof headers>) {
      const { [name]: _, ...without } = headers
      expect((await send(body, without)).status).toBe(401)
    }
    expect((await send(body, { ...headers, 'webhook-id': 'msg_2' })).status).toBe(401)
    expect(
      (
        await send(body, {
          ...headers,
          'webhook-timestamp': String(Number(headers['webhook-timestamp']) - 1),
        })
      ).status,
    ).toBe(401)
    expect((await send(`${body} `, headers)).status).toBe(401)
    expect((await send(body, headers)).status).toBe(201)
  })
})

describe('the time', () => {
  const T = 1_700_000_000
  const body = 'x'

  test('five minutes before and after, and no more', async () => {
    at(T)
    const { send } = await receiver({ secret: STANDARD })
    const status = async (time: number) => (await send(body, standard(body, { time }))).status
    expect([await status(T - 300), await status(T + 300)]).toEqual([201, 201])
    expect([await status(T - 301), await status(T + 301)]).toEqual([401, 401])
    expect(await status(T * 1000)).toBe(401)
    expect(reasons()).toEqual([
      'the timestamp is 301 s old',
      'the timestamp is 301 s in the future',
      'the timestamp is in milliseconds, not in seconds',
    ])
  })

  test('a tolerance of its own', async () => {
    at(T)
    const { send } = await receiver({ secret: STANDARD, tolerance: 10_000 })
    expect((await send(body, standard(body, { time: T - 10 }))).status).toBe(201)
    expect((await send(body, standard(body, { time: T - 11 }))).status).toBe(401)
  })

  test.each(['', 'abc', `${T}abc`, `${T}.5`, `-${T}`, '0x10', `${T}, ${T}`, '9'.repeat(400)])(
    'refused: %j',
    async (written) => {
      at(T)
      const { send } = await receiver({ secret: STANDARD })
      const headers = standard(body, { time: written as unknown as number })
      expect((await send(body, headers)).status).toBe(401)
    },
  )

  test('a timestamp in the signature header: one, and signed', async () => {
    at(T)
    const { send } = await receiver({ secret: SECRET, scheme: stripe })
    const signed = (time: number) => `v1=${hex(`${time}.x`)}`
    const status = async (value: string) => (await send('x', { 'stripe-signature': value })).status
    expect(await status(`t=${T},${signed(T)}`)).toBe(201)
    expect(await status(signed(T))).toBe(401)
    expect(await status(`t=${T},t=${T},${signed(T)}`)).toBe(401)
    expect(await status(`t=${T - 100},${signed(T)}`)).toBe(401)
    expect(await status(`t=${T - 301},${signed(T - 301)}`)).toBe(401)
  })
})

describe('secrets', () => {
  test('any of several, while one is changed', async () => {
    const { send } = await receiver({ secret: ['new', 'old'], scheme: github })
    for (const [secret, status] of [
      ['new', 201],
      ['old', 201],
      ['older', 401],
    ] as const) {
      expect((await send('x', { 'x-hub-signature-256': `sha256=${hex('x', secret)}` })).status).toBe(status)
    }
  })

  test.each<[string, unknown]>([
    ['missing', { secret: undefined }],
    ['empty', { secret: '' }],
    ['blank', { secret: '  ', scheme: github }],
    ['an empty list', { secret: [] }],
    ['one of a list empty', { secret: [STANDARD, ''] }],
    ['one of a list missing', { secret: [STANDARD, undefined] }],
    ['whsec_ alone', { secret: 'whsec_' }],
    ['not base64', { secret: 'whsec_not base64!' }],
    ['url-safe base64', { secret: 'whsec_ab-_abcd' }],
  ])('stops at once for a secret that is %s', (_name, options) => {
    expect(() => webhookSignature(options as WebhookSignatureOptions)).toThrow(/webhookSignature\(\)/)
  })

  test('are in no message and no log', async () => {
    expect(() => webhookSignature({ secret: 'hush hush' })).toThrow(/base64/)
    expect(() => webhookSignature({ secret: 'hush hush' })).not.toThrow(/hush/)
    const { send } = await receiver({ secret: SECRET, scheme: github })
    await send('x', { 'x-hub-signature-256': `sha256=${hex('y')}` })
    const text = JSON.stringify(logged)
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain(hex('x'))
    expect(text).not.toContain(hex('y'))
    expect(logged[0]).toMatchObject({ level: 'warn', message: 'Webhook signature refused' })
  })

  test.each<[string, unknown]>([
    ['a header that is no name', { header: 'a b' }],
    ['no header', {}],
    ['an unknown encoding', { header: 'x', encoding: 'base32' }],
    ['no body in what is signed', { header: 'x', signed: '{timestamp}' }],
    ['the body twice', { header: 'x', signed: '{body}{body}' }],
    ['a time that is not signed', { header: 'x', timestamp: { header: 't' } }],
    ['a signed time from nowhere', { header: 'x', signed: '{timestamp}.{body}' }],
    ['an unknown name', { header: 'x', signed: '{id}.{body}' }],
    ['a timestamp in two places', { header: 'x', timestamp: { header: 't', prefix: 't=' } }],
    ['an empty timestamp prefix', { header: 'x', timestamp: { prefix: '' } }],
    ['a prefix with a comma', { header: 'x', prefix: 'v1,' }],
    ['a prefix with a space', { header: 'x', prefix: 'sha256 ' }],
    [
      'a timestamp prefix with a space',
      { header: 'x', timestamp: { prefix: 't= ' }, signed: '{timestamp}{body}' },
    ],
  ])('stops at once for %s', (_name, scheme) => {
    expect(() => webhookSignature({ secret: 'x', scheme } as WebhookSignatureOptions)).toThrow(
      /webhookSignature\(\)/,
    )
  })

  test('stops at once for a tolerance that is none', () => {
    // Milliseconds, from a second to a day: 300 would be seconds meant.
    for (const tolerance of [0, -1, 300, 999, 1000.5, 86_400_001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => webhookSignature({ secret: STANDARD, tolerance })).toThrow(/tolerance/)
    }
    for (const tolerance of [1000, 86_400_000]) {
      expect(() => webhookSignature({ secret: STANDARD, tolerance })).not.toThrow()
    }
    for (const scheme of [github, 'github'] as const) {
      expect(() => webhookSignature({ secret: 'x', scheme, tolerance: 60_000 })).toThrow(/tolerance/)
    }
  })
})

/** Middleware that reads the body in front of the route. */
const reading =
  (read: (c: Context) => Promise<unknown>): MiddlewareHandler =>
  async (c, next) => {
    await read(c)
    await next()
  }

describe('the raw body', () => {
  const Order = z.object({ n: z.number() })
  const order = { body: Order }
  const guard = () => webhookSignature({ secret: SECRET, scheme: github })
  const signed = (body: string | Uint8Array) => ({ 'x-hub-signature-256': `sha256=${hex(body)}` })
  const json = (body: string) => ({ ...signed(body), 'content-type': 'application/json' })
  const show = async (input: Input<typeof order>, c: Context) => ({
    body: input.body,
    raw: Buffer.from(await rawBody(c)).toString(),
    again: await c.req.raw.text(),
  })

  @Controller('hook')
  class HookController {
    @Post('json', order)
    @UseGuards(guard())
    json(input: Input<typeof order>, c: Context) {
      return show(input, c)
    }

    @Post('kept', order)
    @Use(keepRawBody)
    kept(input: Input<typeof order>, c: Context) {
      return show(input, c)
    }

    @Post('not-kept', order)
    notKept(input: Input<typeof order>, c: Context) {
      return show(input, c)
    }

    @Post('form', { body: z.object({ a: z.string() }) })
    @UseGuards(guard())
    form(input: { body: { a: string } }) {
      return input.body
    }

    @Post('small')
    @BodyLimit(10)
    @UseGuards(guard())
    small() {}

    @Post('unlimited')
    @BodyLimit(false)
    @UseGuards(guard())
    unlimited() {}

    @Get()
    @UseGuards(guard())
    empty() {
      return 'ok'
    }
  }

  const build = (more: Partial<AppOptions> = {}) =>
    createApp({ controllers: [HookController], logger, ...more })
  const post = async (
    path: string,
    body: string | Uint8Array<ArrayBuffer>,
    headers: Record<string, string>,
    app?: any,
  ) => (app ?? (await build())).hono.request(`/hook/${path}`, { method: 'POST', body, headers })

  test('with a byte order mark: the check has the bytes, and the schema the value', async () => {
    const body = '\uFEFF{ "n": 1 }'
    const response = await post('json', body, json(body))
    expect(await response.json()).toMatchObject({ body: { n: 1 } })
  })

  test('a handler asks for it with keepRawBody, and it stays readable', async () => {
    const body = '{ "n": 1 }'
    const response = await post('kept', body, json(body))
    expect(await response.json()).toEqual({ body: { n: 1 }, raw: body, again: body })
  })

  test('without keepRawBody, a handler behind a body schema gets an error and not a copy', async () => {
    const response = await post('not-kept', '{"n":1}', { 'content-type': 'application/json' })
    expect(response.status).toBe(500)
    expect(errors()).toContain('read before its bytes were kept')
  })

  test('a signed form', async () => {
    const body = 'a=1'
    const headers = { ...signed(body), 'content-type': 'application/x-www-form-urlencoded' }
    expect(await (await post('form', body, headers)).json()).toEqual({ a: '1' })
  })

  test('a signed request without a body', async () => {
    const app = await build()
    const response = await app.hono.request('/hook', { headers: signed('') })
    expect(response.status).toBe(200)
  })

  test.each<[string, MiddlewareHandler]>([
    ['reads it as JSON', reading((c) => c.req.json())],
    ['reads it as text', reading((c) => c.req.text())],
    ['reads the request', reading((c) => c.req.raw.text())],
    [
      'puts a changed one in its place',
      async (c, next) => {
        c.req.raw = new Request(c.req.raw, { body: '{"n":2}' })
        c.req.raw.headers.set('content-length', '99')
        await next()
      },
    ],
  ])('an error when middleware in front %s', async (_name, middleware) => {
    const body = '{"n":1}'
    const app = await build({ middleware: [middleware] })
    const response = await post('json', body, { ...json(body), 'content-length': '7' }, app)
    expect(response.status).toBe(500)
    // The error says what is in the way.
    expect(errors()).toMatch(/hino: rawBody\(\)/)
  })

  test('bytes that were made again from a text are never checked', async () => {
    const app = await build({
      middleware: [reading(async (c) => [await c.req.text(), await c.req.arrayBuffer()])],
    })
    // Signed without the byte order mark that was sent: the text has lost it.
    const headers = { ...signed('{"n":1}'), 'content-type': 'application/json' }
    expect((await post('json', '\uFEFF{"n":1}', headers, app)).status).toBe(500)
    expect(errors()).toMatch(/hino: rawBody\(\)/)
  })

  test('middleware in front that keeps the bytes is no harm', async () => {
    const body = '{"n":1}'
    const app = await build({
      middleware: [reading((c) => c.req.arrayBuffer())],
    })
    expect((await post('json', body, json(body), app)).status).toBe(201)
  })

  test('the body limit holds, and a route without one has 1 MiB behind the guard', async () => {
    const app = await build()
    const long = 'x'.repeat(11)
    expect((await post('small', long, signed(long), app)).status).toBe(413)
    const streamed = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(long))
        controller.close()
      },
    })
    const init = { method: 'POST', headers: signed(long), body: streamed, duplex: 'half' }
    expect((await app.hono.request('/hook/small', init as RequestInit)).status).toBe(413)
    const huge = 'x'.repeat(1024 * 1024 + 1)
    expect((await post('unlimited', huge, signed(huge), app)).status).toBe(413)
    const full = 'x'.repeat(1024 * 1024)
    expect((await post('unlimited', full, signed(full), app)).status).toBe(204)
  })

  test('over a server: chunks, the limit, a coded body, a body that was read in front', async () => {
    const app = await build({ bodyLimit: 1000 })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    const send = (
      port: number,
      chunks: Array<string | Buffer>,
      headers: Record<string, string>,
    ): Promise<{ status: number; body: string }> =>
      new Promise((resolve, reject) => {
        const req = request({ port, path: '/hook/json', method: 'POST', headers }, (res) => {
          let body = ''
          res.on('data', (part) => (body += part))
          res.on('end', () => resolve({ status: res.statusCode!, body }))
        })
        req.on('error', reject)
        for (const chunk of chunks) req.write(chunk)
        req.end()
      })
    try {
      const body = '{"n":1}'
      expect((await send(server.port, ['{"n"', ':1}'], json(body))).status).toBe(201)
      const length = { ...json(body), 'content-length': '7' }
      expect((await send(server.port, [body], length)).status).toBe(201)
      const long = `{"n":1,"pad":"${'x'.repeat(2000)}"}`
      expect((await send(server.port, [long.slice(0, 900), long.slice(900)], json(long))).status).toBe(413)

      // The signature is over what was sent: nothing is decoded before the check, or after it.
      const coded = gzipSync(body)
      const gzip = { 'content-type': 'application/json', 'content-encoding': 'gzip' }
      expect((await send(server.port, [coded], { ...gzip, ...signed(body) })).status).toBe(401)
      expect((await send(server.port, [coded], { ...gzip, ...signed(coded) })).status).toBe(400)
    } finally {
      await server.close()
    }

    // As behind a server that has read the body before it hands the request over.
    const listener = getRequestListener(app.fetch)
    const behind = createServer((incoming, outgoing) => {
      incoming.resume()
      incoming.on('end', () => listener(incoming, outgoing))
    })
    await new Promise<void>((resolve) => behind.listen(0, '127.0.0.1', resolve))
    try {
      const body = '{"n":1}'
      const port = (behind.address() as AddressInfo).port
      const response = await send(port, [body], { ...json(body), 'content-length': '7' })
      expect(response.status).toBe(500)
    } finally {
      behind.closeAllConnections()
      behind.close()
      await app.close()
    }
  })
})

describe('@Public(), mounted routers and the document', () => {
  class SignedIn implements CanActivate {
    canActivate({ c }: ExecutionContext): boolean {
      if (c.req.header('authorization')) return true
      throw new UnauthorizedException('Sign in first')
    }
  }
  const guard = webhookSignature({ secret: SECRET, scheme: github })
  const headers = { 'x-hub-signature-256': `sha256=${hex('x')}` }

  @Controller('hook')
  class HookController {
    @Public()
    @Post()
    @UseGuards(guard)
    open() {
      return 'ok'
    }

    @Post('private')
    @UseGuards(guard)
    closed() {
      return 'ok'
    }
  }

  @Public()
  @Controller('all')
  @UseGuards(guard)
  class AllController {
    @Post()
    open() {
      return 'ok'
    }
  }

  test('@Public() takes off the login and leaves the signature', async () => {
    const app = await createApp({
      controllers: [HookController, AllController],
      guards: [SignedIn],
      requireGuards: true,
      logger,
    })
    for (const path of ['/hook', '/all']) {
      expect((await app.hono.request(path, { method: 'POST', body: 'x' })).status).toBe(401)
      expect((await app.hono.request(path, { method: 'POST', body: 'x', headers })).status).toBe(201)
    }
    expect((await app.hono.request('/hook/private', { method: 'POST', body: 'x', headers })).status).toBe(401)
    const both = { ...headers, authorization: 'yes' }
    expect(
      (await app.hono.request('/hook/private', { method: 'POST', body: 'x', headers: both })).status,
    ).toBe(201)
  })

  test('a mounted router, public or not, reads the body after the guard', async () => {
    const router = new Hono().post('/', async (c) => c.text(await c.req.raw.text()))
    const app = await createApp({
      mount: [{ path: 'mounted', router, public: true, guards: [guard] }],
      guards: [SignedIn],
      logger,
    })
    expect((await app.hono.request('/mounted', { method: 'POST', body: 'x' })).status).toBe(401)
    const response = await app.hono.request('/mounted', { method: 'POST', body: 'x', headers })
    expect(await response.text()).toBe('x')
  })

  test('the OpenAPI document has the headers and the refusal', async () => {
    @Controller('standard')
    class StandardController {
      @Public()
      @Post()
      @UseGuards(webhookSignature({ secret: STANDARD }))
      receive() {}
    }
    const app = await createApp({ controllers: [StandardController], logger })
    const document = createOpenApiDocument(app, { info: { title: 't', version: '1' } })
    const operation = document.paths['/standard']!.post as any
    expect(operation.parameters.map((p: any) => [p.name, p.in, p.required])).toEqual([
      ['webhook-signature', 'header', true],
      ['webhook-id', 'header', true],
      ['webhook-timestamp', 'header', true],
    ])
    expect(operation.responses['401']).toBeDefined()
    expect(operation.security).toBeUndefined()
  })
})

describe('the body limit of what is read and kept', () => {
  const MIB = 1024 * 1024
  const post = (port: number, path: string, size: number, chunked: boolean, headers = {}) =>
    new Promise<number>((resolve, reject) => {
      const all = { ...headers, ...(chunked ? {} : { 'content-length': String(size) }) }
      const req = request({ port, path, method: 'POST', headers: all }, (res) => {
        res.resume()
        resolve(res.statusCode!)
      })
      // A server that has refused may close before the rest is sent.
      req.on('error', reject)
      if (chunked) req.write('x')
      req.end('x'.repeat(chunked ? size - 1 : size))
    })
  const router = () => new Hono().post('/', async (c) => c.text(String((await rawBody(c)).byteLength)))

  @Controller('hook')
  class LimitController {
    @Post('plain')
    plain() {}

    @Post('large')
    @BodyLimit(3 * MIB)
    @Use(keepRawBody)
    large() {}

    @Post('small')
    @BodyLimit(10)
    small() {}
  }

  async function listening(options: Partial<AppOptions>) {
    const app = await createApp({
      controllers: [LimitController],
      mount: [{ path: 'mounted', router: router() }],
      logger,
      ...options,
    })
    return listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  }

  test.each([false, true])('in the app middleware it is 1 MiB (chunked: %s)', async (chunked) => {
    const server = await listening({ middleware: [keepRawBody], bodyLimit: 10 * MIB })
    try {
      for (const path of ['/hook/plain', '/nowhere', '/mounted', '/hook/large']) {
        expect([path, await post(server.port, path, MIB + 1, chunked)]).toEqual([path, 413])
      }
      expect(await post(server.port, '/mounted', MIB, chunked)).toBe(200)
      expect(await post(server.port, '/nowhere', MIB, chunked)).toBe(404)
      // A smaller limit of a route holds for what was read in front of it.
      expect(await post(server.port, '/hook/small', 11, chunked)).toBe(413)
    } finally {
      await server.close()
    }
  })

  test.each([false, true])('the limit of a route holds for its @Use() (chunked: %s)', async (chunked) => {
    const server = await listening({})
    try {
      expect(await post(server.port, '/hook/large', 2 * MIB, chunked)).toBe(204)
      expect(await post(server.port, '/hook/large', 3 * MIB + 1, chunked)).toBe(413)
      expect(await post(server.port, '/mounted', MIB + 1, chunked)).toBe(413)
      expect(await post(server.port, '/mounted', MIB, chunked)).toBe(200)
    } finally {
      await server.close()
    }
  })
})

test('rawBody is a Uint8Array without a type argument, which TypeScript 5.2 knows', () => {
  expectTypeOf(rawBody).returns.toEqualTypeOf<Promise<Uint8Array>>()
})

describe('with other things of Hino', () => {
  test('@Idempotent(): a repeat has the kept answer, and a forged one with its key a 401', async () => {
    let runs = 0

    @Controller('hook')
    class HookController {
      @Public()
      @Post()
      @UseGuards(webhookSignature({ secret: SECRET, scheme: 'github' }))
      @Idempotent()
      receive() {
        return { run: ++runs }
      }
    }
    const app = await createApp({
      controllers: [HookController],
      plugins: [idempotency({ caller: () => 'sender' })],
      logger,
    })
    const send = (body: string, signature: string) =>
      app.hono.request('/hook', {
        method: 'POST',
        body,
        headers: { 'x-hub-signature-256': `sha256=${signature}`, 'idempotency-key': 'key-1' },
      })
    expect(await (await send('x', hex('x'))).json()).toEqual({ run: 1 })
    expect(await (await send('x', hex('x'))).json()).toEqual({ run: 1 })
    expect((await send('x', hex('x', 'other'))).status).toBe(401)
    expect((await send('y', hex('x'))).status).toBe(401)
    expect((await send('y', hex('y'))).status).toBe(422)
    expect(runs).toBe(1)
  })

  test('guardUnknownPaths: the guards are asked once, though the body is read', async () => {
    let asked = 0
    const login = () => {
      asked++
      return true
    }

    @Controller('hook')
    @UseGuards(webhookSignature({ secret: SECRET, scheme: 'github' }))
    class HookController {
      @Post()
      receive() {}
    }
    const app = await createApp({
      controllers: [HookController],
      guards: [login],
      guardUnknownPaths: true,
      logger,
    })
    const send = (headers: Record<string, string>) =>
      app.hono.request('/hook/nowhere', { method: 'POST', body: 'x', headers })
    expect((await send({})).status).toBe(401)
    asked = 0
    expect((await send({ 'x-hub-signature-256': `sha256=${hex('x')}` })).status).toBe(404)
    expect(asked).toBe(1)
  })
})
