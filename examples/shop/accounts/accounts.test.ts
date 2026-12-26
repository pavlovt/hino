import { expect, test } from 'vitest'
import { clientOf, testShop } from '../testing.js'

const account = { email: 'ada@example.com', password: 'a long password' }

test('nobody registers as an admin, or twice', async () => {
  const { app } = await testShop()
  const guest = clientOf(app)
  const sent = { ...account, role: 'admin' }
  expect(await guest.accounts.register({ body: sent })).toMatchObject({ role: 'customer' })
  await expect(guest.accounts.register({ body: account })).rejects.toMatchObject({ status: 409 })
  await app.close()
})

test('a wrong password and an unknown email get the same answer, and the guesses end', async () => {
  const { app } = await testShop()
  const signIn = (body: typeof account) =>
    app.request('/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  await clientOf(app).accounts.register({ body: account })
  const wrong = await signIn({ ...account, password: 'another password' })
  const unknown = await signIn({ ...account, email: 'bob@example.com' })
  expect([wrong.status, unknown.status]).toEqual([401, 401])
  expect(await wrong.json()).toEqual(await unknown.json())

  for (let n = 3; n <= 10; n++) await signIn({ email: 'bob@example.com', password: 'x' })
  expect((await signIn(account)).status).toBe(429)
  await app.close()
})
