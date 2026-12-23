import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { AuthGuard, options, RolesGuard } from './app.js'

const as = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })

test('guards decide per route, and @Public() skips them', async () => {
  const app = await createTestApp(options)

  expect(await (await app.request('/reports/status')).json()).toEqual({ open: true, signedIn: false })

  const anonymous = await app.request('/reports/mine')
  expect(anonymous.status).toBe(401)
  expect(anonymous.headers.get('www-authenticate')).toBe('Bearer')

  expect(await (await app.request('/reports/mine', as('token-of-bob'))).json()).toEqual({ owner: 'bob' })

  expect((await app.request('/reports/7', { method: 'DELETE', ...as('token-of-bob') })).status).toBe(403)
  expect((await app.request('/reports/7', { method: 'DELETE', ...as('token-of-ada') })).status).toBe(204)
})

test('the route table shows which guards protect each route', async () => {
  const app = await createTestApp(options)
  const audit = app.routes().map((route) => [route.method, route.path, route.public, route.guards])
  expect(audit).toEqual([
    ['GET', '/reports/status', true, []],
    ['GET', '/reports/mine', false, [AuthGuard, RolesGuard]],
    ['DELETE', '/reports/:id', false, [AuthGuard, RolesGuard]],
  ])
})
