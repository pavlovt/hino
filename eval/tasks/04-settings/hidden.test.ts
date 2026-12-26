import { strict as assert } from 'node:assert'
import { createHmac } from 'node:crypto'
import { hidden } from '../../src/hidden.js'

const key = 'a-key-of-the-test-0123456789'
const refused = async (start: () => Promise<unknown>) => {
  try {
    await start()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('the app started with a wrong configuration')
}

export default hidden({
  level: 'easy',
  feature: 'configuration',
  pages: ['configuration', 'lifecycle'],
  env: { SHOP_NAME: 'Corner', SIGNING_KEY: key },
  tests: {
    'defaults and types': async (start) => {
      const app = await start()
      assert.deepEqual((await app.get('/settings')).body, { shopName: 'Corner', pageSize: 20, beta: false })
      await app.close()
      const other = await start({}, { PAGE_SIZE: '50', BETA: 'true' })
      assert.deepEqual((await other.get('/settings')).body, { shopName: 'Corner', pageSize: 50, beta: true })
      await other.close()
      // The mistake: every text that is not empty becomes true.
      const off = await start({}, { BETA: 'false' })
      assert.equal((await off.get('/settings')).body.beta, false)
    },
    'a wrong configuration does not start, and every variable is named': async (start) => {
      const nothing = await refused(() => start({}, { SHOP_NAME: undefined, SIGNING_KEY: undefined }))
      assert.match(nothing, /SHOP_NAME/)
      assert.match(nothing, /SIGNING_KEY/)
      const wrong = await refused(() => start({}, { SIGNING_KEY: 'short', PAGE_SIZE: '0', BETA: 'maybe' }))
      for (const name of ['SIGNING_KEY', 'PAGE_SIZE', 'BETA']) assert.ok(wrong.includes(name), name)
      assert.ok(!wrong.includes('SHOP_NAME'))
    },
    // The mistake: the whole configuration is logged or answered.
    'signs, and never shows the key': async (start) => {
      const app = await start()
      const answer = await app.send('POST', '/signatures', { text: 'hello' })
      assert.equal(answer.status, 201)
      assert.deepEqual(answer.body, { signature: createHmac('sha256', key).update('hello').digest('hex') })
      assert.match(app.logs(), /Configured/)
      assert.match(app.logs(), /Corner/)
      assert.ok(!app.logs().includes(key))
      assert.ok(!(await app.get('/settings')).text.includes(key))
    },
  },
})
