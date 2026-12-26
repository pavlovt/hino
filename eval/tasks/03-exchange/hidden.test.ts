import { strict as assert } from 'node:assert'
import { hidden } from '../../src/hidden.js'

export default hidden({
  level: 'easy',
  feature: 'injection, a fake in place of a service',
  pages: ['dependency-injection', 'errors'],
  deps: () => ({ rate: async (currency: string) => ({ USD: 1.105, JPY: 160 })[currency] ?? null }),
  tests: {
    'converts and rounds': async (start) => {
      const app = await start()
      const answer = await app.get('/convert?amount=10&to=USD')
      assert.equal(answer.status, 200)
      assert.deepEqual(answer.body, { amount: 10, to: 'USD', result: 11.05 })
      assert.equal((await app.get('/convert?amount=0.333&to=JPY')).body.result, 53.28)
      assert.equal((await app.get('/convert?amount=1&to=XXX')).status, 404)
      for (const query of ['amount=0&to=USD', 'amount=ten&to=USD', 'amount=1&to=usd', 'amount=1']) {
        assert.equal((await app.get(`/convert?${query}`)).status, 400, query)
      }
    },
    'a quote keeps its result, and both routes count': async (start) => {
      let rate = 2
      const app = await start({ rate: async () => rate })
      const added = await app.send('POST', '/quotes', { amount: 5, to: 'USD' })
      assert.equal(added.status, 201)
      assert.deepEqual(added.body, { id: 1, amount: 5, to: 'USD', result: 10 })
      rate = 3
      assert.deepEqual((await app.get('/quotes/1')).body, added.body)
      assert.equal((await app.get('/quotes/2')).status, 404)
      assert.equal((await app.get('/convert?amount=5&to=USD')).body.result, 15)
      assert.deepEqual((await app.get('/stats')).body, { conversions: 2 })
    },
    'a source that fails is a 503 that tells nothing': async (start) => {
      const app = await start({
        rate: async () => {
          throw new Error('bad key s3cr3t-key for rates.internal')
        },
      })
      for (const answer of [
        await app.get('/convert?amount=1&to=USD'),
        await app.send('POST', '/quotes', { amount: 1, to: 'USD' }),
      ]) {
        assert.equal(answer.status, 503)
        assert.ok(!/s3cr3t|internal/.test(answer.text))
      }
      assert.deepEqual((await app.get('/stats')).body, { conversions: 0 })
    },
  },
})
