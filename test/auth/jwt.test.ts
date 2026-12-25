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

  test('a provider that is away: the keys it gave are still used, and without any it is a 500', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pair = await keyPair('k1')
      const warnings: Array<[string, LogFields | undefined]> = []
      const logger = {
        debug() {},
        info() {},
        warn: (message: string, fields?: LogFields) => void warnings.push([message, fields]),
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
      expect((await none.request('/me', bearer(await signed(pair.private)))).status).toBe(500)
      // An answer that is not a key set is the same fault.
      cold.state.down = false
      cold.state.answer = { not: 'keys' }
      expect((await none.request('/me', bearer(await signed(pair.private)))).status).toBe(500)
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
