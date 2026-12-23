import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Env, options } from './app.js'

const env = { provide: Env, useValue: { PORT: 0, API_TOKEN: 'test-token' } }
const signedIn = { authorization: 'Bearer test-token' }
const json = { ...signedIn, 'content-type': 'application/json' }

test('the public route needs no token, every other route does', async () => {
  const app = await createTestApp({ ...options, overrides: [env] })

  expect((await app.request('/')).status).toBe(200)
  expect((await app.request('/users')).status).toBe(401)
  expect(await (await app.request('/users', { headers: signedIn })).json()).toEqual([])
  await app.close()
})

test('a user is created, read without its password hash, and removed', async () => {
  const app = await createTestApp({ ...options, overrides: [env] })
  const body = JSON.stringify({ email: 'ada@example.com', name: 'Ada' })

  const created = await app.request('/users', { method: 'POST', headers: json, body })
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 1, email: 'ada@example.com', name: 'Ada' })

  const again = await app.request('/users', { method: 'POST', headers: json, body })
  expect(again.status).toBe(409)
  expect(await again.json()).toMatchObject({ title: 'Conflict', field: 'email' })

  const invalid = await app.request('/users', { method: 'POST', headers: json, body: '{"email":"nope"}' })
  expect(invalid.status).toBe(400)

  expect((await app.request('/users/1', { method: 'DELETE', headers: signedIn })).status).toBe(204)
  expect((await app.request('/users/1', { headers: signedIn })).status).toBe(404)
  await app.close()
})

test('health and the OpenAPI document are served', async () => {
  const app = await createTestApp({ ...options, overrides: [env] })

  expect(await (await app.request('/health')).json()).toMatchObject({ status: 'ok' })
  const document = (await (await app.request('/openapi.json')).json()) as { paths: object }
  expect(Object.keys(document.paths)).toEqual(expect.arrayContaining(['/users', '/users/{id}']))
  await app.close()
})
