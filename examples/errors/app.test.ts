import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

const withdraw = (amount: number) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount }),
})

test('errors of the application are mapped to problem documents', async () => {
  const app = await createTestApp(options)

  expect(await (await app.request('/accounts/1/withdrawals', withdraw(30))).json()).toEqual({ balance: 70 })

  const missing = await app.request('/accounts/9/withdrawals', withdraw(1))
  expect(missing.status).toBe(404)
  expect(missing.headers.get('content-type')).toBe('application/problem+json')
  expect(await missing.json()).toEqual({
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    detail: 'No account with id 9',
  })

  const poor = await app.request('/accounts/1/withdrawals', withdraw(500))
  expect(poor.status).toBe(422)
  expect(await poor.json()).toEqual({
    type: 'https://example.com/problems/insufficient-funds',
    title: 'Unprocessable Entity',
    status: 422,
    detail: 'Not enough money',
    missing: 430,
  })
})

test('an HTTP exception is sent as it is, and an unknown error never leaks', async () => {
  const app = await createTestApp(options)

  expect(await (await app.request('/accounts/closed')).json()).toMatchObject({ status: 404 })

  const broken = await app.request('/accounts/broken')
  expect(broken.status).toBe(500)
  expect(await broken.text()).not.toContain('hunter2')
})
