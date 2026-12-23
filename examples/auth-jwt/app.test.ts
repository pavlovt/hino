import { createTestApp } from 'hino/testing'
import { expect, test } from 'vitest'
import { Env, options } from './app.js'

// The configuration is a provider like any other, so a test replaces it.
const build = () =>
  createTestApp({
    ...options,
    overrides: [{ provide: Env, useValue: { JWT_SECRET: 'a-secret-for-tests-only' } }],
  })

const signIn = (password: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'ada@example.com', password }),
})

test('a token from /login opens the guarded route', async () => {
  const app = await build()

  const wrong = await app.request('/login', signIn('nope'))
  expect(wrong.status).toBe(401)

  const { token } = (await (await app.request('/login', signIn('correct horse'))).json()) as { token: string }
  const me = await app.request('/me', { headers: { authorization: `Bearer ${token}` } })
  expect(await me.json()).toEqual({ email: 'ada@example.com', role: 'member' })
})

test('no token and a bad token are both refused', async () => {
  const app = await build()

  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(await none.json()).toMatchObject({ title: 'Unauthorized', detail: 'Sign in first' })

  const forged = await app.request('/me', { headers: { authorization: 'Bearer not.a.token' } })
  expect(forged.status).toBe(401)
})
