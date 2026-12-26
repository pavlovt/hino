import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

test('the decorator value decides who may call, and routeOf names the route', async () => {
  const app = await createTestApp(options)
  const create = (key: string) => app.request('/exports', { method: 'POST', headers: { 'x-api-key': key } })

  expect((await create('key-of-free')).status).toBe(403)
  expect((await create('key-of-pro')).status).toBe(201)

  const formats = await app.request('/exports/formats')
  expect(formats.headers.get('x-route')).toBe('GET /exports/formats')
})

test('a value set with SetMetadata is read by its key', async () => {
  const app = await createTestApp(options)
  expect((await app.request('/exports/old')).headers.get('deprecation')).toBe('true')
  expect((await app.request('/exports')).headers.get('deprecation')).toBeNull()
})
