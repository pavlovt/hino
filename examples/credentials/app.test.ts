import { createTestApp } from 'hinojs/testing'
import { sign } from 'hono/jwt'
import { expect, test } from 'vitest'
import { Env, options } from './app.js'

const env = { JWT_SECRET: 'a secret for tests only, 32 chars', PRINTER_API_KEY: 'printer-key-for-tests' }
const testApp = () => createTestApp({ ...options, overrides: [{ provide: Env, useValue: env }] })

const person = async (role: string) => ({
  authorization: `Bearer ${await sign(
    { kind: 'person', sub: 'ada', role, exp: Math.floor(Date.now() / 1000) + 60 },
    env.JWT_SECRET,
    'HS256',
  )}`,
})
const printer = { 'x-api-key': env.PRINTER_API_KEY }

test('each kind of credentials is told apart, and roles hold for both', async () => {
  const app = await testApp()
  const next = (headers: Record<string, string>) => app.request('/jobs/next', { method: 'POST', headers })

  expect((await next(printer)).status).toBe(201)
  expect((await next(await person('admin'))).status).toBe(403)
  expect((await app.request('/jobs', { headers: await person('admin') })).status).toBe(200)
  expect((await app.request('/jobs', { headers: printer })).status).toBe(403)
  expect((await app.request('/me')).status).toBe(401)
})

test('a wrong key does not fall back to the token beside it', async () => {
  const app = await testApp()
  const headers = { ...(await person('admin')), 'x-api-key': 'wrong' }
  expect((await app.request('/me', { headers })).status).toBe(401)
})

test('a public route can still ask who it is', async () => {
  const app = await testApp()
  expect(await (await app.request('/greeting', { headers: printer })).json()).toEqual({ hello: 'printer' })
  expect(await (await app.request('/greeting')).json()).toEqual({ hello: 'stranger' })
})
