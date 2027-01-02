import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { callerKey, RolesGuard, SignedIn } from '../../src/auth/index.js'
import { jwtAuth } from '../../src/auth/jwt.js'
import { Controller, createConfig, Get, type Input, inject, type LogFields, Roles } from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

interface Claims {
  sub: string
  role: 'admin' | 'member'
  exp: number
  [claim: string]: unknown
}
const Caller = callerKey<Claims>()
const secret = 'a-secret-for-tests-only-0123456789'
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600
const token = (claims: Partial<Claims> = {}, key = secret, alg: 'HS256' | 'HS512' = 'HS256') =>
  sign({ sub: 'ada', role: 'member', exp: inAnHour(), ...claims }, key, alg)
const bearer = (value: string) => ({ headers: { authorization: `Bearer ${value}` } })

@Controller()
class Routes {
  @Get('me')
  me(_input: Input, c: Context) {
    const { sub, role } = Caller.get(c)
    return { sub, role }
  }

  @Roles('admin')
  @Get('reports')
  reports() {
    return { ok: true }
  }
}

const build = (options: Partial<Parameters<typeof jwtAuth<Claims>>[0]> = {}) =>
  createTestApp({
    controllers: [Routes],
    plugins: [
      jwtAuth<Claims>({
        secret,
        alg: 'HS256',
        roles: (claims) => [claims.role],
        ...options,
      } as Parameters<typeof jwtAuth<Claims>>[0]),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })

test.each(['not-admin-at-all', 'admin', undefined, { admin: true }])(
  'a claim that is no list of roles, %j, gives no role',
  async (role) => {
    const app = await build({ roles: (claims) => claims.role as never })
    expect((await app.request('/reports', bearer(await token({ role: role as never })))).status).toBe(500)
  },
)

test('a token in the Authorization header is the caller, and its claims are the roles', async () => {
  const app = await build()

  const me = await app.request('/me', bearer(await token()))
  expect(await me.json()).toEqual({ sub: 'ada', role: 'member' })
  expect((await app.request('/reports', bearer(await token()))).status).toBe(403)
  expect((await app.request('/reports', bearer(await token({ role: 'admin' })))).status).toBe(200)
})

test('no token, a forged one, an expired one and one of another algorithm are all a 401', async () => {
  const app = await build()

  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toBe('Bearer')

  expect((await app.request('/me', bearer('not.a.token'))).status).toBe(401)
  expect((await app.request('/me', bearer(await token({}, 'another-secret-0123456789abcdef')))).status).toBe(
    401,
  )
  expect((await app.request('/me', bearer(await token({ exp: inAnHour() - 7200 })))).status).toBe(401)
  expect((await app.request('/me', bearer(await token({}, secret, 'HS512')))).status).toBe(401)
  // Not a bearer token at all.
  expect((await app.request('/me', { headers: { authorization: 'Basic YWRhOnNlY3JldA==' } })).status).toBe(
    401,
  )
})

test('a token without `exp` is taken, and refused with `requireExp`', async () => {
  const endless = await sign({ sub: 'ada', role: 'member' }, secret, 'HS256')
  expect((await (await build()).request('/me', bearer(endless))).status).toBe(200)
  const strict = await build({ requireExp: true })
  expect((await strict.request('/me', bearer(endless))).status).toBe(401)
  expect((await strict.request('/me', bearer(await token()))).status).toBe(200)
  // One that is no time is none.
  const text = await sign({ sub: 'ada', role: 'member', exp: 'never' } as never, secret, 'HS256')
  expect((await strict.request('/me', bearer(text))).status).toBe(401)
  expect(() => jwtAuth({ secret, alg: 'HS256', requireExp: true, verify: { exp: false } })).toThrow(
    'would not be checked',
  )
})

test('a payload that is no object is nobody, also when it is signed', async () => {
  const app = await build()
  for (const payload of [null, ['ada'], 'ada', 5]) {
    const value = await sign(payload as never, secret, 'HS256')
    expect((await app.request('/me', bearer(value))).status).toBe(401)
  }
})

test('the token is read from a cookie when the option names one, and the header wins', async () => {
  const app = await build({ cookie: 'session' })
  const ada = await token()
  const bob = await token({ sub: 'bob' })

  const fromCookie = await app.request('/me', { headers: { cookie: `session=${ada}` } })
  expect(await fromCookie.json()).toMatchObject({ sub: 'ada' })

  const both = await app.request('/me', {
    headers: { cookie: `session=${ada}`, authorization: `Bearer ${bob}` },
  })
  expect(await both.json()).toMatchObject({ sub: 'bob' })

  const plain = await build()
  expect((await plain.request('/me', { headers: { cookie: `session=${ada}` } })).status).toBe(401)
})

test('a tab before the token does not make the cookie win over the header', async () => {
  const app = await build({ cookie: 'session' })
  const headers = {
    authorization: `Bearer\t${await token({ sub: 'bob' })}`,
    cookie: `session=${await token()}`,
  }
  expect(await (await app.request('/me', { headers })).json()).toMatchObject({ sub: 'bob' })
})

test('a bearer header that is malformed is nobody, and the cookie beside it is not read', async () => {
  const app = await build({ cookie: 'session' })
  const ada = await token()
  for (const authorization of [`Bearer ${ada} extra`, 'Bearer a.b.c extra', 'Bearer', 'Bearer s3ss10n x']) {
    const answer = await app.request('/me', { headers: { authorization, cookie: `session=${ada}` } })
    expect(answer.status, authorization).toBe(401)
  }
  // Another scheme is not a bearer token: a proxy may ask for a password of its own.
  const headers = { authorization: 'Basic eA==', cookie: `session=${ada}` }
  expect((await app.request('/me', { headers })).status).toBe(200)
})

test('a secret without a value, and an algorithm that there is not, stop the boot', async () => {
  for (const empty of ['', undefined, null]) {
    await expect(build({ secret: () => empty as never })).rejects.toThrow(/`secret`.* without a value/)
  }
  await expect(async () => build({ secret: '' })).rejects.toThrow(/`secret`.* without a value/)
  for (const alg of ['none', 'hs256', 'toString']) {
    await expect(async () => build({ alg: alg as never })).rejects.toThrow(/`alg`.*HS256/)
  }
})

test('an `aud` that names nobody and an `iss` that Hono would not check stop the boot', async () => {
  for (const verify of [{ aud: [] }, { aud: [''] }, { iss: ['https://issuer.example/'] }]) {
    await expect(async () => build({ verify: verify as never })).rejects.toThrow(/jwtAuth\(\{ verify \}\)/)
  }
  const app = await build({ verify: { aud: ['api', 'web'], iss: /^https:/ } })
  const claims = { aud: 'web', iss: 'https://issuer.example/' }
  expect((await app.request('/me', bearer(await token(claims)))).status).toBe(200)
})

test('the secret may be a function that reads the checked configuration at boot', async () => {
  const Env = createConfig(z.object({ JWT_SECRET: z.string() }), { name: 'environment' })
  const app = await createTestApp({
    controllers: [Routes],
    plugins: [
      jwtAuth<Claims>({
        secret: () => inject(Env).JWT_SECRET,
        alg: 'HS256',
        roles: (claims) => [claims.role],
      }),
    ],
    guards: [SignedIn, RolesGuard],
    overrides: [{ provide: Env, useValue: { JWT_SECRET: secret } }],
  })

  expect((await app.request('/me', bearer(await token()))).status).toBe(200)
})

test("the other checks of Hono's verify() are passed on", async () => {
  const app = await build({ verify: { iss: 'https://shop.example' } })

  expect((await app.request('/me', bearer(await token()))).status).toBe(401)
  expect((await app.request('/me', bearer(await token({ iss: 'https://shop.example' })))).status).toBe(200)
})

test('`iat` and `nbf` may be 30 seconds ahead, and `exp` is exact', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_000 })
  try {
    const now = 1_700_000_000
    const app = await build()
    const status = async (claims: object, on = app) =>
      (await on.request('/me', bearer(await token({ exp: now + 60, ...claims })))).status
    for (const name of ['iat', 'nbf']) {
      expect(await status({ [name]: now + 30 }), name).toBe(200)
      expect(await status({ [name]: now + 31 }), name).toBe(401)
      for (const wrong of ['1', null, {}]) expect(await status({ [name]: wrong }), name).toBe(401)
      // Turned off by the application, as in Hono.
      const off = await build({ verify: { [name]: false } })
      expect(await status({ [name]: now + 3600 }, off), name).toBe(200)
    }
    expect(await status({ exp: now + 1 })).toBe(200)
    expect(await status({ exp: now })).toBe(401)
  } finally {
    vi.useRealTimers()
  }
})

describe('keys from a JWKS', () => {
  type Jwk = Record<string, unknown> & { kid: string; alg: 'RS256' }

  /** A key pair as an identity provider has it: the private half signs, the public half is published. */
  async function keyPair(kid: string) {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )
    const part = async (key: CryptoKey) =>
      ({ ...(await crypto.subtle.exportKey('jwk', key)), kid, alg: 'RS256' }) as Jwk
    return { private: await part(pair.privateKey), public: await part(pair.publicKey) }
  }
  const signed = (key: Jwk, claims: Partial<Claims> = {}) =>
    sign({ sub: 'ada', role: 'member', exp: inAnHour(), ...claims }, key as never)

  /** The provider's endpoint: answers with the keys it has now, and counts how often it is asked. */
  function provider(keys: Jwk[]) {
    const state = { keys, asked: 0, down: false, answer: undefined as unknown }
    const fetch = async (_url: string, _init: RequestInit) => {
      state.asked++
      if (state.down) return new Response('down', { status: 503 })
      return Response.json(state.answer ?? { keys: state.keys })
    }
    return { state, fetch }
  }
  const url = 'https://issuer.example/.well-known/jwks.json'
  const boot = (jwks: object, more: object = {}) =>
    createTestApp({
      controllers: [Routes],
      plugins: [
        jwtAuth<Claims>({
          jwks: { algorithms: ['RS256'], ...jwks },
          roles: (claims) => [claims.role],
          ...more,
        } as Parameters<typeof jwtAuth<Claims>>[0]),
      ],
      guards: [SignedIn, RolesGuard],
      requireGuards: true,
      ...more,
    })

  test('each key with the kid of the token is tried, as when a provider gives two the same', async () => {
    const [old, next, other] = [await keyPair('k1'), await keyPair('k1'), await keyPair('k1')]
    const keys = [old.public, next.public]
    for (const jwks of [{ keys }, { url, fetch: provider(keys).fetch }]) {
      const app = await boot(jwks)
      for (const key of [old, next]) {
        expect((await app.request('/me', bearer(await signed(key.private)))).status).toBe(200)
      }
      expect((await app.request('/me', bearer(await signed(other.private)))).status).toBe(401)
      // A claim that is wrong is wrong with every key.
      expect((await app.request('/me', bearer(await signed(next.private, { exp: 1 })))).status).toBe(401)
    }
  })

  test('the key is the one with the kid of the token, and the keys are fetched once', async () => {
    const first = await keyPair('k1')
    const second = await keyPair('k2')
    const { state, fetch } = provider([first.public, second.public])
    const app = await boot({ url, fetch })
    // Nothing is asked for at boot: an app starts also when the provider is away.
    expect(state.asked).toBe(0)

    expect(await (await app.request('/me', bearer(await signed(first.private)))).json()).toEqual({
      sub: 'ada',
      role: 'member',
    })
    expect(
      (await app.request('/reports', bearer(await signed(second.private, { role: 'admin' })))).status,
    ).toBe(200)
    expect((await app.request('/me', bearer(await signed(first.private)))).status).toBe(200)
    expect(state.asked).toBe(1)
  })

  test('a token that the keys do not answer for is a 401', async () => {
    const known = await keyPair('k1')
    const other = await keyPair('k1')
    const { fetch } = provider([known.public])
    const app = await boot({ url, fetch })

    // The right kid and the wrong key; a symmetric algorithm; no kid; an expired token.
    expect((await app.request('/me', bearer(await signed(other.private)))).status).toBe(401)
    expect((await app.request('/me', bearer(await token()))).status).toBe(401)
    const { kid: _kid, ...withoutKid } = known.private
    expect((await app.request('/me', bearer(await sign({ sub: 'ada' }, withoutKid as never)))).status).toBe(
      401,
    )
    expect((await app.request('/me', bearer(await signed(known.private, { exp: 1 })))).status).toBe(401)
    expect((await app.request('/me')).headers.get('www-authenticate')).toBe('Bearer')
  })

  test('a key that the provider added is found, and an unknown kid does not ask it every time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const old = await keyPair('old')
      const rotated = await keyPair('new')
      const { state, fetch } = provider([old.public])
      const app = await boot({ url, fetch, cooldown: 30_000, cacheFor: 600_000 })

      expect((await app.request('/me', bearer(await signed(old.private)))).status).toBe(200)
      // Not published yet, and asked for right after a fetch: no second request.
      expect((await app.request('/me', bearer(await signed(rotated.private)))).status).toBe(401)
      expect(state.asked).toBe(1)

      state.keys = [old.public, rotated.public]
      vi.setSystemTime(Date.now() + 31_000)
      expect((await app.request('/me', bearer(await signed(rotated.private)))).status).toBe(200)
      expect(state.asked).toBe(2)

      // Keys that are old are fetched again, whatever the kid.
      vi.setSystemTime(Date.now() + 601_000)
      expect((await app.request('/me', bearer(await signed(old.private)))).status).toBe(200)
      expect(state.asked).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a refresh that failed is tried again after the cooldown, and the keys do not count as new', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const { state, fetch } = provider([pair.public])
      const app = await boot({ url, fetch, cooldown: 30_000, cacheFor: 600_000 })
      const ask = async () => (await app.request('/me', bearer(await signed(pair.private)))).status
      expect(await ask()).toBe(200)

      state.down = true
      vi.setSystemTime(Date.now() + 601_000)
      expect(await ask()).toBe(200)
      // Not for each request.
      expect(await ask()).toBe(200)
      expect(state.asked).toBe(2)

      // The provider is back, and has taken the key away.
      state.down = false
      state.keys = []
      vi.setSystemTime(Date.now() + 31_000)
      await ask()
      expect(state.asked).toBe(3)
      expect(await ask()).toBe(401)
    } finally {
      vi.useRealTimers()
    }
  })

  test('while a provider hangs, a request whose key is there waits for it once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const { state, fetch } = provider([pair.public])
      let hangs = false
      const slow = (input: string, init: RequestInit) => {
        if (!hangs) return fetch(input, init)
        state.asked++
        return new Promise<Response>(() => {})
      }
      const app = await boot({ url, fetch: slow, cooldown: 30_000, cacheFor: 600_000 })
      const ask = async () => (await app.request('/me', bearer(await signed(pair.private)))).status
      expect(await ask()).toBe(200)
      state.down = true
      vi.setSystemTime(Date.now() + 601_000)
      expect(await ask()).toBe(200)

      hangs = true
      vi.setSystemTime(Date.now() + 31_000)
      expect(await ask()).toBe(200)
      expect(await ask()).toBe(200)
      expect(state.asked).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  test('long after a failed refresh, a key that was taken back is refused at once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const other = await keyPair('k2')
      const { state, fetch } = provider([pair.public])
      const app = await boot({ url, fetch })
      const ask = async () => (await app.request('/me', bearer(await signed(pair.private)))).status
      expect(await ask()).toBe(200)
      state.down = true
      vi.setSystemTime(Date.now() + 601_000)
      expect(await ask()).toBe(200)

      state.down = false
      state.keys = [other.public]
      vi.setSystemTime(Date.now() + 5 * 3_600_000)
      const answers = await Promise.all(Array.from({ length: 20 }, ask))
      expect(new Set(answers)).toEqual(new Set([401]))
      expect(state.asked).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  test('an empty kid asks nobody, and a key of another kind under the kid does not hide the new one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const { state, fetch } = provider([{ ...pair.public, use: 'enc' }])
      const app = await boot({ url, fetch })
      const nameless = await signed({ ...pair.private, kid: '' })
      expect((await app.request('/me', bearer(nameless))).status).toBe(401)
      expect(state.asked).toBe(0)

      expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(401)
      state.keys = [pair.public]
      vi.setSystemTime(Date.now() + 31_000)
      expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  test('times that are no numbers stop the boot', async () => {
    for (const wrong of [
      { cacheFor: Number.NaN },
      { cacheFor: -1 },
      { cooldown: Number.NaN },
      { timeout: Number.NaN },
      { timeout: 0 },
      { timeout: Number.POSITIVE_INFINITY },
      { cooldown: '30000' },
    ]) {
      const [name] = Object.keys(wrong)
      await expect(async () => boot({ url, ...wrong })).rejects.toThrow(`\`${name}\``)
    }
    await expect(boot({ url, cacheFor: Number.POSITIVE_INFINITY, cooldown: 0 })).resolves.toBeDefined()
  })

  test('a provider that is away: the keys it gave are still used, and without any it is a 500', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const warnings: Array<[string, LogFields | undefined]> = []
      const logger = {
        debug() {},
        info() {},
        // Not the one of the boot, about `iss` and `aud`.
        warn: (message: string, fields?: LogFields) =>
          void (message.startsWith('jwtAuth') || warnings.push([message, fields])),
        error() {},
      }
      const { state, fetch } = provider([pair.public])
      const app = await boot({ url, fetch, cacheFor: 1_000 }, { logger })
      expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(200)

      state.down = true
      vi.setSystemTime(Date.now() + 2_000)
      expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(200)
      expect(warnings).toHaveLength(1)
      expect(warnings[0]![0]).toBe('The JWKS could not be fetched; the keys it had are still used')

      const cold = provider([pair.public])
      cold.state.down = true
      const none = await boot({ url, fetch: cold.fetch })
      expect((await none.request('/me', bearer(await signed(pair.private)))).status).toBe(503)
      // An answer that is not a key set is the same fault.
      cold.state.down = false
      cold.state.answer = { not: 'keys' }
      expect((await none.request('/me', bearer(await signed(pair.private)))).status).toBe(503)
    } finally {
      vi.useRealTimers()
    }
  })

  test('keys may be given, the url may come from the configuration, and verify still applies', async () => {
    const pair = await keyPair('k1')
    const local = await boot({ keys: [pair.public] })
    expect((await local.request('/me', bearer(await signed(pair.private)))).status).toBe(200)

    const { state, fetch } = provider([pair.public])
    const Env = createConfig(z.object({ JWKS_URL: z.url() }), { source: { JWKS_URL: url } })
    const asked: string[] = []
    const app = await boot(
      {
        url: () => inject(Env).JWKS_URL,
        fetch: (input: string, init: RequestInit) => {
          asked.push(input)
          return fetch(input, init)
        },
      },
      { verify: { iss: 'https://issuer.example' } },
    )
    expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(401)
    expect(
      (await app.request('/me', bearer(await signed(pair.private, { iss: 'https://issuer.example' }))))
        .status,
    ).toBe(200)
    expect(asked[0]).toBe(url)
    expect(state.asked).toBe(1)
  })

  test('the url has to be https, and a redirect is not followed', async () => {
    const { fetch } = provider([])
    for (const bad of [
      'http://issuer.example/jwks.json',
      'http://localhost.issuer.example/jwks.json',
      'http://localhost@issuer.example/jwks.json',
      'file:///etc/keys.json',
      'data:application/json,{"keys":[]}',
      '/.well-known/jwks.json',
      '',
    ]) {
      await expect(boot({ url: bad, fetch }), bad).rejects.toThrow(/needs a `url` that begins with https/)
      await expect(boot({ url: () => bad, fetch }), bad).rejects.toThrow(/needs a `url`/)
    }
    const inits: RequestInit[] = []
    const app = await boot({
      url: 'http://localhost:8080/jwks.json',
      fetch: async (_url: string, init: RequestInit) => {
        inits.push(init)
        return Response.json({ keys: [] })
      },
    })
    const pair = await keyPair('k1')
    expect((await app.request('/me', bearer(await signed(pair.private)))).status).toBe(401)
    expect(inits[0]!.redirect).toBe('manual')
    expect(inits[0]!.signal).toBeInstanceOf(AbortSignal)
  })

  test('the global fetch does not follow a redirect to keys either', async () => {
    const pair = await keyPair('k1')
    const server = createServer((request, response) => {
      if (request.url === '/keys') response.end(JSON.stringify({ keys: [pair.public] }))
      else response.writeHead(302, { location: '/keys' }).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const init = bearer(await signed(pair.private))
      const there = await boot({ url: `http://127.0.0.1:${port}/keys` })
      expect((await there.request('/me', init)).status).toBe(200)
      const moved = await boot({ url: `http://127.0.0.1:${port}/moved` })
      expect((await moved.request('/me', init)).status).toBe(503)
    } finally {
      server.close()
    }
  })

  test('the algorithm is one of the application and of the key, and never what the token says', async () => {
    const pair = await keyPair('k1')
    const { alg: _alg, ...noAlg } = pair.public
    const { state, fetch } = provider([pair.public])
    const app = await boot({ url, fetch })
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = part({ sub: 'eve', role: 'admin', exp: inAnHour() })
    const status = async (value: string) => (await app.request('/me', bearer(value))).status

    // `none`, in the ways it is written; HS256 with the public key as the secret; no kid.
    for (const alg of ['none', 'None', 'NONE', '', null, ['RS256'], undefined]) {
      expect(await status(`${part({ alg, typ: 'JWT', kid: 'k1' })}.${claims}.`)).toBe(401)
    }
    const spki = JSON.stringify(pair.public)
    const mac = await sign({ sub: 'eve', exp: inAnHour() }, spki, 'HS256')
    const [, body] = mac.split('.')
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(spki),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const text = `${part({ alg: 'HS256', typ: 'JWT', kid: 'k1' })}.${body}`
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))
    expect(await status(`${text}.${Buffer.from(signature).toString('base64url')}`)).toBe(401)
    expect(await status(`${part(null)}.${claims}.AA`)).toBe(401)
    expect(await status(`${part({ alg: 'RS256', typ: 'JWT' })}.${claims}.AA`)).toBe(401)
    expect(await status(`${part({ alg: 'RS256', typ: 'JWT', kid: { a: 1 } })}.${claims}.AA`)).toBe(401)
    // None of these was a reason to ask the provider.
    expect(state.asked).toBe(0)

    // A key for encryption, of another kind, and no key at all: a refusal and not a fault.
    state.keys = [
      { ...noAlg, use: 'enc' },
      { ...noAlg, kid: 'k2', kty: 'EC' },
      { ...noAlg, kid: 'k3', key_ops: ['encrypt'] },
      { ...noAlg, kid: 'k4', alg: 'RS512' },
      null,
      'k1',
    ] as never
    for (const kid of ['k1', 'k2', 'k3', 'k4']) {
      expect(await status(await signed({ ...pair.private, kid }))).toBe(401)
    }
    expect(state.asked).toBe(1)

    // A key that names no algorithm, as Entra ID publishes them, is used with the application's.
    const other = await boot({ keys: [noAlg] })
    expect((await other.request('/me', bearer(await signed(pair.private)))).status).toBe(200)
  })

  test('a flood of made-up kids is one request, and one at a time', async () => {
    const pair = await keyPair('k1')
    const { state, fetch } = provider([pair.public])
    let open = 0
    let most = 0
    const app = await boot({
      url,
      fetch: async (input: string, init: RequestInit) => {
        most = Math.max(most, ++open)
        await new Promise((resolve) => setImmediate(resolve))
        open--
        return fetch(input, init)
      },
    })
    const made = await Promise.all(
      Array.from({ length: 50 }, (_, index) => signed({ ...pair.private, kid: `made-up-${index}` })),
    )
    const answers = await Promise.all(made.map((value) => app.request('/me', bearer(value))))
    expect(new Set(answers.map((answer) => answer.status))).toEqual(new Set([401]))
    for (const value of made) await app.request('/me', bearer(value))
    expect(state.asked).toBe(1)
    expect(most).toBe(1)
  })

  test('a provider that is away from the start is asked once a second, not for each request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const { state, fetch } = provider([pair.public])
      state.down = true
      const lines: string[] = []
      const logger = {
        debug() {},
        info() {},
        warn() {},
        error: (message: string) => void lines.push(message),
      }
      const app = await boot({ url, fetch }, { logger })
      const value = bearer(await signed(pair.private))
      const answers = await Promise.all(Array.from({ length: 5 }, () => app.request('/me', value)))
      answers.push(await app.request('/me', value))
      expect(answers.map(({ status }) => status)).toEqual([503, 503, 503, 503, 503, 503])
      expect(answers[5]!.headers.get('retry-after')).toBe('1')
      expect(await answers[5]!.text()).not.toContain('issuer')
      expect(state.asked).toBe(1)
      expect(lines).toEqual(['The JWKS could not be fetched, and there are no keys yet: nobody can sign in'])
      vi.setSystemTime(Date.now() + 1_001)
      expect((await app.request('/me', value)).status).toBe(503)
      expect([state.asked, lines.length]).toEqual([2, 2])

      state.down = false
      vi.setSystemTime(Date.now() + 1_001)
      expect((await app.request('/me', value)).status).toBe(200)
      expect(state.asked).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  test('without `iss` or `aud` the boot warns, and one without a value stops it', async () => {
    const lines: string[] = []
    const logger = { debug() {}, info() {}, warn: (message: string) => void lines.push(message), error() {} }
    const { fetch } = provider([])
    const verify = { iss: 'https://issuer.example', aud: 'shop' }
    await createTestApp({
      plugins: [jwtAuth({ jwks: { url, fetch, algorithms: ['RS256'] }, verify })],
      logger,
    })
    expect(lines).toEqual([])
    await createTestApp({ plugins: [jwtAuth({ jwks: { url, fetch, algorithms: ['RS256'] } })], logger })
    expect(lines).toEqual([expect.stringContaining('`verify` has no `iss` and no `aud`')])

    // Keys that are given are a provider's too.
    const pair = await keyPair('k1')
    lines.length = 0
    await createTestApp({
      plugins: [jwtAuth({ jwks: { keys: [pair.public], algorithms: ['RS256'] } })],
      logger,
    })
    expect(lines).toEqual([expect.stringContaining('`verify` has no `iss` and no `aud`')])

    const loose = jwtAuth as (options: object) => unknown
    for (const empty of ['', undefined, null]) {
      expect(() => loose({ secret, alg: 'HS256', verify: { aud: empty } })).toThrow(/`aud` without a value/)
      expect(() => loose({ secret, alg: 'HS256', verify: { iss: empty } })).toThrow(/`iss` without a value/)
    }
  })

  test('a key that was given is used without the provider, and the provider for every other', async () => {
    const [given, published] = [await keyPair('given'), await keyPair('published')]
    const { state, fetch } = provider([published.public])
    state.down = true
    const app = await boot({ url, fetch, keys: [given.public] })
    const status = async (key: Jwk) => (await app.request('/me', bearer(await signed(key)))).status
    expect(await status(given.private)).toBe(200)
    expect(state.asked).toBe(0)
    expect(await status(published.private)).toBe(503)
    // In the pause after the failure, too.
    expect(await status(given.private)).toBe(200)

    // A given key that is not one for the algorithm does not hide the provider's of the same name.
    const up = provider([published.public])
    const other = await boot({
      url,
      fetch: up.fetch,
      keys: [{ ...given.public, kid: 'published', use: 'enc' }],
    })
    expect((await other.request('/me', bearer(await signed(published.private)))).status).toBe(200)
  })

  test('`allowHttp` takes http from another machine, and nothing else', async () => {
    const lines: string[] = []
    const logger = { debug() {}, info() {}, warn: (message: string) => void lines.push(message), error() {} }
    const { fetch } = provider([])
    const more = { logger, verify: { iss: 'x', aud: 'y' } }
    await boot({ url: 'http://keycloak.auth.svc:8080/certs?a=b', fetch, allowHttp: true }, more)
    expect(lines).toEqual([expect.stringContaining('the keys come from keycloak.auth.svc:8080 over http')])
    for (const bad of ['file:///etc/keys.json', 'ftp://keycloak/certs', 'keycloak:8080/certs', '']) {
      await expect(boot({ url: bad, fetch, allowHttp: true }, more), bad).rejects.toThrow(/needs a `url`/)
    }
    await expect(boot({ url: 'http://keycloak/certs', fetch, allowHttp: 'no' }, more)).rejects.toThrow(
      /needs a `url`/,
    )
    lines.length = 0
    await boot({ url, fetch, allowHttp: true }, more)
    expect(lines).toEqual([])
  })

  test('the algorithms have to be ones of a public key', () => {
    const loose = jwtAuth as (options: object) => unknown
    for (const algorithms of [undefined, [], ['HS256'], ['none'], ['RS256', 'HS256'], ['toString']]) {
      expect(() => loose({ jwks: { url, algorithms } })).toThrow(/needs `algorithms`: one or more of RS256/)
    }
  })

  test('one way to find the key', () => {
    const one = 'hino: jwtAuth() takes `secret` and `alg`, or `jwks`: one way to find the key.'
    const loose = jwtAuth as (options: object) => unknown
    expect(() => loose({ secret, alg: 'HS256', jwks: { url, algorithms: ['RS256'] } })).toThrow(one)
    expect(() => loose({ secret })).toThrow(one)
    expect(() => loose({})).toThrow(one)
    expect(() => loose({ jwks: { algorithms: ['RS256'] } })).toThrow(
      'hino: jwtAuth({ jwks }) needs a `url`, or `keys`.',
    )
  })
})
