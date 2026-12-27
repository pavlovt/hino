import { afterAll, beforeAll, expect, test } from 'vitest'
import { TRIES } from '../src/account.js'
import { BetterAuth } from '../src/session.js'
import { issues, refusal, type Store, startStore, url } from './setup.js'

let store: Store
beforeAll(async () => {
  store = await startStore()
})
afterAll(() => store.app.close())

const password = 'correct horse battery'
let n = 0
const from = (cartToken?: string) => ({ headers: new Headers(), address: `10.0.0.${++n}`, cartToken })
const asCookie = (cookies: string[]) =>
  new Headers({ cookie: cookies.map((each) => each.split(';')[0]).join('; ') })
const session = (headers: Headers) => store.app.get(BetterAuth).api.getSession({ headers })

test('a sign-up signs in, with a cookie that better-auth reads, and takes the cart along', async () => {
  const { variants } = await store.aProduct((await store.aCategory()).id)
  const { token } = await store.carts.add({}, variants[0]!.id, 2)
  const input = { name: 'Ada', email: 'Ada@Example.com', password }
  const { viewer, cart, cookies } = await store.account.signUp(input, from(token))
  expect(viewer).toMatchObject({ name: 'Ada', email: 'ada@example.com', role: 'CUSTOMER' })
  expect(cart).toMatchObject({ itemCount: 2 })
  expect((await session(asCookie(cookies)))?.user).toMatchObject({ id: viewer.id, role: 'CUSTOMER' })
  expect(await refusal(store.account.signUp(input, from()))).toEqual([409, 'EMAIL_TAKEN'])
  expect(await issues(store.account.signUp({ name: ' ', email: 'x', password: 'short' }, from()))).toEqual([
    'input.name',
    'input.email',
    'input.password',
  ])

  // The next sign-in brings what was put in since.
  const guest = await store.carts.add({}, variants[0]!.id, 1)
  const again = await store.account.signIn('ada@example.com', password, from(guest.token))
  expect(again.cart).toMatchObject({ itemCount: 3 })

  const out = await store.account.signOut(asCookie(again.cookies))
  expect(out.cookies.join()).toContain('Max-Age=0')
  expect(await session(asCookie(again.cookies))).toBeNull()
  expect(await store.carts.find({ userId: viewer.id })).toMatchObject({ itemCount: 3 })
})

test('a wrong password and an unknown email look the same, and the tries are counted', async () => {
  await store.account.signUp({ name: 'Ben', email: 'ben@example.com', password }, from())
  const visitor = from()
  const signIn = (email: string, word: string, who = visitor) =>
    refusal(store.account.signIn(email, word, who))
  expect(await signIn('nobody@example.com', password)).toEqual([401, 'WRONG_PASSWORD'])
  expect(await signIn('not an email', password)).toEqual([401, 'WRONG_PASSWORD'])
  for (let i = 0; i < TRIES.forOneEmail; i++) {
    expect(await signIn('ben@example.com', 'wrong')).toEqual([401, 'WRONG_PASSWORD'])
  }
  // Now the right one does not help either, but from another address it does.
  expect(await signIn('BEN@example.com', password)).toEqual([429, undefined])
  expect(await signIn('ben@example.com', password, from())).toBe('no error')
})

test('nobody makes themselves an admin at the sign-up of better-auth', async () => {
  const response = await store.app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({ name: 'Eve', email: 'eve@example.com', password, role: 'ADMIN' }),
  })
  const role = response.ok ? ((await response.json()) as { user: { role?: string } }).user.role : 'refused'
  expect(role).not.toBe('ADMIN')
  expect([400, 200]).toContain(response.status)
})
