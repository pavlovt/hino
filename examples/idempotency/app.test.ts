import { memoryStore } from 'hinojs/idempotency'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Bank, options } from './app.js'

const pay = (key: string | undefined, amount: number, user = 'ada') => ({
  method: 'POST',
  headers: {
    authorization: `Bearer ${user}-token`,
    'content-type': 'application/json',
    ...(key === undefined ? {} : { 'idempotency-key': key }),
  },
  body: JSON.stringify({ amount }),
})

test('a payment that is sent again is made once, in whichever instance', async () => {
  const store = memoryStore()
  const a = await createTestApp(options(store))
  const b = await createTestApp(options(store))
  const first = await a.request('/payments', pay('key-1', 20))
  const again = await b.request('/payments', pay('key-1', 20))
  expect([first.status, again.status]).toEqual([201, 201])
  expect(await again.json()).toEqual(await first.json())
  expect(a.get(Bank).payments).toHaveLength(1)
  expect(b.get(Bank).payments).toHaveLength(0)
})

test('many at the same moment make one payment', async () => {
  const app = await createTestApp(options())
  const all = await Promise.all(Array.from({ length: 10 }, () => app.request('/payments', pay('key-1', 20))))
  expect(all.every((response) => [201, 409].includes(response.status))).toBe(true)
  expect(app.get(Bank).payments).toHaveLength(1)
})

test('a key is for one request of one caller', async () => {
  const app = await createTestApp(options())
  await app.request('/payments', pay('key-1', 20))
  expect((await app.request('/payments', pay('key-1', 30))).status).toBe(422)
  expect(await (await app.request('/payments', pay('key-1', 30, 'bob'))).json()).toMatchObject({
    user: 'bob',
  })
  expect((await app.request('/payments', pay(undefined, 20))).status).toBe(400)
})

test('a declined card stays declined, and a closed bank can be tried again', async () => {
  const app = await createTestApp(options())
  expect((await app.request('/payments', pay('key-1', 5000))).status).toBe(402)
  expect((await app.request('/payments', pay('key-1', 5000))).status).toBe(402)

  app.get(Bank).open = false
  expect((await app.request('/payments', pay('key-2', 20))).status).toBe(503)
  app.get(Bank).open = true
  expect((await app.request('/payments', pay('key-2', 20))).status).toBe(201)
})
