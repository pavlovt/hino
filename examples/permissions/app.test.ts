import { signedInAs } from 'hinojs/auth'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, permits, type User } from './app.js'

const as = (user: User | null) => createTestApp({ ...options, overrides: [signedInAs(user)] })
const admin: User = { id: 1, role: 'admin' }
const bob: User = { id: 2, role: 'member' }
const stranger: User = { id: 9, role: 'member' }

const patch = {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ note: 'Ring twice' }),
}

test('the owner may update an order, and nobody else but an admin', async () => {
  const app = await as(bob)
  expect((await app.request('/orders/1', patch)).status).toBe(200)
  expect((await app.request('/orders/2', patch)).status).toBe(403)
  expect(await (await app.request('/orders')).json()).toMatchObject([{ id: 1 }])

  expect((await (await as(admin)).request('/orders/2', patch)).status).toBe(200)
  expect((await (await as(null)).request('/orders/1', patch)).status).toBe(401)
})

test('what a member may do to no order is refused before the handler', async () => {
  const app = await as(bob)
  expect((await app.request('/orders/1/refund', { method: 'POST' })).status).toBe(403)
  // Not a 404: the handler, which looks for the order, has not run.
  expect((await app.request('/orders/99/refund', { method: 'POST' })).status).toBe(403)
  expect((await app.request('/reports')).status).toBe(403)
  expect((await (await as(admin)).request('/orders/1/refund', { method: 'POST' })).status).toBe(201)
})

// The mistake to look for: a route that has the decorator and does not ask about its record.
test('no route gives an order to a stranger', async () => {
  const app = await as(stranger)
  const routes = app.routes().filter((route) => route.path.includes(':id'))
  expect(routes).toHaveLength(3)
  for (const { method, path } of routes) {
    const init = method === 'GET' ? {} : { ...patch, method }
    expect((await app.request(path.replace(':id', '1'), init)).status, `${method} ${path}`).toBe(403)
  }
})

test('the rule is a function, so it is tested without an app', () => {
  const order = { id: 1, owner: 2, note: '', refunded: false }
  expect(permits(bob)({ resource: 'order', action: 'read' })).toBe(true)
  expect(permits(bob)({ resource: 'order', action: 'read', subject: order })).toBe(true)
  expect(permits(stranger)({ resource: 'order', action: 'read', subject: order })).toBe(false)
})

test('a token is a name of the table, and nothing else', async () => {
  const app = await createTestApp(options)
  const status = async (token: string) =>
    (await app.request('/orders', { headers: { authorization: `Bearer ${token}` } })).status
  expect(await status('bob')).toBe(200)
  for (const token of ['constructor', '__proto__', 'toString']) expect(await status(token), token).toBe(401)
})
