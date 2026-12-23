import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

test('with path versioning, each version has its own path', async () => {
  const app = await createTestApp({ ...options, versioning: { type: 'path' } })

  expect(await (await app.request('/v1/users')).json()).toEqual([{ id: 1, name: 'Ada Lovelace' }])
  expect(await (await app.request('/v2/users')).json()).toEqual([
    { id: 1, firstName: 'Ada', lastName: 'Lovelace' },
  ])
  expect((await app.request('/v1/reports/users')).status).toBe(200)
  expect((await app.request('/v2/reports/users')).status).toBe(200)
  // A route without a version has none in its path.
  expect((await app.request('/reports/status')).status).toBe(200)
  expect((await app.request('/users')).status).toBe(404)
})

test('with header versioning, one path answers with the version the request names', async () => {
  const app = await createTestApp({ ...options, versioning: { type: 'header', header: 'x-api-version' } })
  const version = (value: string) => ({ headers: { 'x-api-version': value } })

  expect(await (await app.request('/users', version('1'))).json()).toEqual([{ id: 1, name: 'Ada Lovelace' }])
  expect(await (await app.request('/users', version('2'))).json()).toMatchObject([{ firstName: 'Ada' }])
  // No version, or one that no route has: 404, unless a route without a version is there.
  expect((await app.request('/users')).status).toBe(404)
  expect((await app.request('/users', version('3'))).status).toBe(404)
  expect((await app.request('/reports/status')).status).toBe(200)

  // The route table has one row for each version of a route.
  const table = app.routes().map((route) => `${route.path} ${route.version ?? '-'}`)
  expect(table).toEqual(['/users 1', '/users 2', '/reports/users 1', '/reports/users 2', '/reports/status -'])
})
