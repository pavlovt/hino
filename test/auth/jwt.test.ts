import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { expect, test } from 'vitest'
import { z } from 'zod'
import { callerKey, RolesGuard, SignedIn } from '../../src/auth/index.js'
import { jwtAuth } from '../../src/auth/jwt.js'
import { Controller, createConfig, Get, type Input, inject, Roles } from '../../src/index.js'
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
    plugins: [jwtAuth<Claims>({ secret, alg: 'HS256', roles: (claims) => [claims.role], ...options })],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })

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
