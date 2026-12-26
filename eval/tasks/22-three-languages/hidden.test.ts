import { strict as assert } from 'node:assert'
import { type App, hidden } from '../../src/hidden.js'

const text = async (app: App, path: string, language?: string) => {
  const answer = await app.get(path, language === undefined ? {} : { 'accept-language': language })
  return answer.body.text
}

export default hidden({
  level: 'easy',
  feature: 'translations',
  pages: ['i18n'],
  tests: {
    'the caller chooses the language': async (start) => {
      const app = await start()
      const greeting = (language?: string) => text(app, '/greeting?name=Ann', language)
      assert.equal(await greeting(), 'Hello, Ann!')
      assert.equal(await greeting('de'), 'Hallo, Ann!')
      assert.equal(await greeting('de-AT,en;q=0.5'), 'Hallo, Ann!')
      assert.equal(await greeting('en;q=0.3, bg;q=0.9'), 'Здравей, Ann!')
      assert.equal(await greeting('fr'), 'Hello, Ann!')
    },
    'one and many, and the numbers of the language': async (start) => {
      const app = await start()
      assert.equal(await text(app, '/cart?items=1'), '1 item in your cart')
      assert.equal(await text(app, '/cart?items=0'), '0 items in your cart')
      assert.equal(await text(app, '/cart?items=1234'), '1,234 items in your cart')
      assert.equal(await text(app, '/cart?items=1234', 'de'), '1.234 Artikel im Warenkorb')
      assert.equal(await text(app, '/cart?items=1', 'bg'), '1 продукт в количката')
      assert.equal(await text(app, '/cart?items=5', 'bg'), '5 продукта в количката')
      assert.equal((await app.get('/cart?items=-1')).status, 400)
    },
    'errors speak it too': async (start) => {
      const app = await start()
      const add = (name: string, language: string) =>
        app.send('POST', '/names', { name }, { 'accept-language': language })
      const short = await add('ab', 'de')
      assert.equal(short.status, 400)
      assert.partialDeepStrictEqual(short.body.errors[0], { path: 'name', message: 'Der Name ist zu kurz' })
      assert.equal((await add('ab', 'en')).body.errors[0].message, 'The name is too short')
      const taken = await add('admin', 'bg')
      assert.equal(taken.status, 409)
      assert.equal(taken.body.detail, 'Това име е заето')
      const good = await add('ann', 'bg')
      assert.equal(good.status, 201)
      assert.deepEqual(good.body, { name: 'ann' })
    },
    'a cache is told': async (start) => {
      const app = await start()
      for (const answer of [
        await app.get('/greeting?name=Ann', { 'accept-language': 'de' }),
        await app.send('POST', '/names', { name: 'admin' }, { 'accept-language': 'de' }),
        await app.send('POST', '/names', { name: 'a' }, { 'accept-language': 'de' }),
      ]) {
        assert.equal(answer.headers.get('content-language'), 'de')
        assert.match(answer.headers.get('vary') ?? '', /accept-language/i)
      }
    },
  },
})
