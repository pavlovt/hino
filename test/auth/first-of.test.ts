import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { expect, test } from 'vitest'
import {
  Auth,
  type Authenticator,
  auth,
  callerKey,
  firstOf,
  RolesGuard,
  type SelectiveAuthenticator,
  SignedIn,
} from '../../src/auth/index.js'
import { jwtAuthenticator } from '../../src/auth/jwt.js'
import { Controller, Get, type Input, inject, Public, Roles } from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

interface Machine {
  machine: string
}
interface Claims {
  sub: string
}
const Caller = callerKey<Machine | Claims>()
const secret = 'a-secret-for-tests-only-0123456789'
const token = (sub = 'ada', key = secret) => sign({ sub }, key, 'HS256')

const apiKeys: SelectiveAuthenticator<Machine> = {
  challenge: 'ApiKey realm="shop"',
  has: (c) => c.req.header('x-api-key') !== undefined,
  authenticate: (c) => {
    const key = c.req.header('x-api-key')
    if (key === 'broken') throw new Error('the database is away')
    return key === 'k-1' ? { machine: 'printer' } : null
  },
}

@Controller()
class Routes {
  private auth = inject(Auth)

  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c)
  }

  @Roles('machine')
  @Get('print')
  print() {
    return { ok: true }
  }

  @Public()
  @Get('open')
  async open(_input: Input, c: Context) {
    return { caller: (await this.auth.find(c, Caller)) ?? null }
  }
}

const build = (make: () => Authenticator<Machine | Claims>) =>
  createTestApp({
    controllers: [Routes],
    plugins: [
      auth<Machine | Claims>({
        authenticator: make,
        roles: (caller) => ('machine' in caller ? ['machine'] : ['person']),
      }),
    ],
    guards: [SignedIn, RolesGuard],
  })
const both = () => firstOf(apiKeys, jwtAuthenticator<Claims>({ secret, alg: 'HS256', cookie: 'session' }))
const from = (headers: Record<string, string>) => ({ headers })

test('each kind of credentials finds its caller, and one rule knows the roles of both', async () => {
  const app = await build(both)
  const bearer = `Bearer ${await token()}`
  expect(await (await app.request('/me', from({ 'x-api-key': 'k-1' }))).json()).toEqual({
    machine: 'printer',
  })
  expect(await (await app.request('/me', from({ authorization: bearer }))).json()).toEqual({ sub: 'ada' })
  expect((await app.request('/print', from({ 'x-api-key': 'k-1' }))).status).toBe(200)
  expect((await app.request('/print', from({ authorization: bearer }))).status).toBe(403)
})

test('wrong credentials end it: the next authenticator is not asked', async () => {
  const app = await build(both)
  const authorization = `Bearer ${await token()}`
  expect((await app.request('/me', from({ 'x-api-key': 'wrong', authorization }))).status).toBe(401)
  // An empty header is credentials too, and wrong ones.
  expect((await app.request('/me', from({ 'x-api-key': '', authorization }))).status).toBe(401)
  expect(await (await app.request('/open', from({ 'x-api-key': 'wrong', authorization }))).json()).toEqual({
    caller: null,
  })
  // Both right: the first.
  expect(await (await app.request('/me', from({ 'x-api-key': 'k-1', authorization }))).json()).toEqual({
    machine: 'printer',
  })
})

test('a token in front: a wrong one, or half of one, does not leave the request to the next', async () => {
  const app = await build(() =>
    firstOf(jwtAuthenticator<Claims>({ secret, alg: 'HS256', cookie: 'session' }), {
      authenticate: () => ({ machine: 'whoever' }),
    }),
  )
  const status = async (headers: Record<string, string>) => (await app.request('/me', from(headers))).status
  const forged = await token('ada', 'another-secret-0123456789')
  for (const authorization of [
    `Bearer ${forged}`,
    `bearer ${forged}`,
    'Bearer x.y.',
    'Bearer ..',
    'Bearer\tx.y.z',
    'Bearer x.y.z extra',
    'Bearer x.y.z and.more',
  ]) {
    expect(await status({ authorization }), authorization).toBe(401)
    // The cookie beside it is a right one, and is not read.
    expect(await status({ authorization, cookie: `session=${await token()}` }), authorization).toBe(401)
  }
  // A bearer token of another kind, as a session has, is the next one's: also beside the cookie.
  for (const authorization of ['Bearer s3ss10n', 'Bearer', 'Bearer a.b', 'Bearer a.b.c.d.e']) {
    expect(await status({ authorization }), authorization).toBe(200)
    expect(await status({ authorization, cookie: `session=${forged}` }), authorization).toBe(200)
  }
  // Alone, the authenticator has nobody for it.
  const alone = await build(() => jwtAuthenticator<Claims>({ secret, alg: 'HS256' }))
  expect((await alone.request('/me', from({ authorization: 'Bearer s3ss10n' }))).status).toBe(401)
  expect(await status({ cookie: 'session=forged' })).toBe(401)
  // What is not a token's is the next one's: another scheme, and the cookie of a sign-out.
  expect(await status({ authorization: 'Basic eA==' })).toBe(200)
  expect(await status({ cookie: 'session=' })).toBe(200)
  expect(await status({})).toBe(200)
})

test('a fault of the first is a 500, and not somebody else', async () => {
  const app = await build(both)
  const authorization = `Bearer ${await token()}`
  expect((await app.request('/me', from({ 'x-api-key': 'broken', authorization }))).status).toBe(500)
})

test('the 401 names every scheme once', async () => {
  const app = await build(both)
  expect((await app.request('/me')).headers.get('www-authenticate')).toBe('ApiKey realm="shop", Bearer')
  const jwt = jwtAuthenticator<Claims>
  const twice = firstOf(jwt({ secret, alg: 'HS256' }), jwt({ secret, alg: 'HS512' }))
  expect(twice.challenge).toBe('Bearer')
  const { challenge: _challenge, ...quiet } = apiKeys
  expect(firstOf(quiet, quiet)).not.toHaveProperty('challenge')
})

test('one authenticator, or one that cannot say what is its own, stops the boot', async () => {
  const loose = firstOf as unknown as (...parts: object[]) => Authenticator<Claims>
  await expect(build(() => loose(apiKeys))).rejects.toThrow(/needs two authenticators/)
  await expect(build(() => loose())).rejects.toThrow(/needs two authenticators/)
  await expect(build(() => loose({ authenticate: () => null }, apiKeys))).rejects.toThrow(/needs `has\(c\)`/)
})
