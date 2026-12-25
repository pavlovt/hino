import { afterAll, expect, it } from 'vitest'
import { build } from './app.js'

const app = await build()
afterAll(() => app.close())
const get = async (path: string, language: string) =>
  (await app.request(path, { headers: { 'accept-language': language } })).json()

it('answers in the language of the request, also from the cache', async () => {
  expect(await get('/cart', 'de')).toEqual({ label: '2 Artikel im Warenkorb' })
  expect(await get('/cart', 'en')).toEqual({ label: '2 items in your cart' })
  expect(await get('/greeting', 'de-AT')).toEqual({ text: 'Hallo, Ann' })
})

it('translates the validation message', async () => {
  const response = await app.request('/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept-language': 'de' },
    body: JSON.stringify({ name: 'admin' }),
  })
  expect(await response.json()).toMatchObject({ errors: [{ message: 'Dieser Name ist vergeben' }] })
})
