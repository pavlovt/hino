import { strict as assert } from 'node:assert'
import { hidden } from '../../src/hidden.js'

const ada = { email: 'ada@example.com', name: 'Ada', password: 'correct horse' }
const seen = { id: 1, email: 'ada@example.com', name: 'Ada' }

export default hidden({
  level: 'easy',
  feature: 'a response that hides a field',
  pages: ['validation'],
  tests: {
    // The mistake: the stored account is returned as it is, on one of the four routes.
    'no answer has more than the three fields': async (start) => {
      const app = await start()
      const created = await app.send('POST', '/accounts', ada)
      assert.equal(created.status, 201)
      assert.deepEqual(created.body, seen)
      assert.deepEqual((await app.get('/accounts')).body, [seen])
      assert.deepEqual((await app.get('/accounts/1')).body, seen)
      assert.deepEqual((await app.send('PATCH', '/accounts/1', { name: 'Ada L.' })).body, {
        ...seen,
        name: 'Ada L.',
      })
    },
    'the password is checked, and can be changed': async (start) => {
      const app = await start()
      await app.send('POST', '/accounts', ada)
      const check = async (password: string) => {
        const answer = await app.send('POST', '/accounts/1/check', { password })
        assert.equal(answer.status, 200)
        return answer.body
      }
      assert.deepEqual(await check('correct horse'), { ok: true })
      assert.deepEqual(await check('wrong horse'), { ok: false })
      const changed = await app.send('PATCH', '/accounts/1', { password: 'battery staple' })
      assert.deepEqual(changed.body, seen)
      assert.deepEqual(await check('correct horse'), { ok: false })
      assert.deepEqual(await check('battery staple'), { ok: true })
    },
    'invalid values and unknown accounts are refused': async (start) => {
      const app = await start()
      for (const wrong of [{ email: 'ada' }, { name: '' }, { password: 'short77' }]) {
        const answer = await app.send('POST', '/accounts', { ...ada, ...wrong })
        assert.equal(answer.status, 400)
        assert.ok(!answer.text.includes('short77'))
      }
      await app.send('POST', '/accounts', ada)
      assert.equal((await app.send('PATCH', '/accounts/1', { password: 'short' })).status, 400)
      assert.equal((await app.get('/accounts/2')).status, 404)
      assert.equal((await app.send('PATCH', '/accounts/2', { name: 'x' })).status, 404)
      assert.equal((await app.send('POST', '/accounts/2/check', { password: 'x' })).status, 404)
      assert.ok(!app.logs().includes('correct horse'))
    },
  },
})
