import { strict as assert } from 'node:assert'
import { hidden, sleep } from '../../src/hidden.js'

export default hidden({
  level: 'medium',
  feature: 'errors of a service',
  pages: ['errors'],
  deps: () => ({ copies: { dune: 2, emma: 1 }, record: async () => {} }),
  tests: {
    'lends and takes back': async (start) => {
      const loans: unknown[] = []
      const app = await start({ record: async (loan: unknown) => void loans.push(loan) })
      const lent = await app.send('POST', '/loans', { member: 'ana', book: 'dune' })
      assert.equal(lent.status, 201)
      assert.deepEqual(lent.body, { id: 1, member: 'ana', book: 'dune' })
      assert.deepEqual(loans, [{ member: 'ana', book: 'dune' }])
      assert.deepEqual((await app.get('/books/dune')).body, { book: 'dune', available: 1 })
      assert.equal((await app.send('DELETE', '/loans/1')).status, 204)
      assert.equal((await app.get('/books/dune')).body.available, 2)
      assert.equal((await app.send('DELETE', '/loans/1')).status, 404)
      assert.equal((await app.get('/books/dune')).body.available, 2)
      assert.equal((await app.get('/books/none')).status, 404)
      assert.equal((await app.send('POST', '/loans', { member: 'ana', book: 'none' })).status, 404)
      assert.equal((await app.send('POST', '/loans', { member: '', book: 'dune' })).status, 400)
    },
    'no copy left is a problem of its own': async (start) => {
      const app = await start()
      await app.send('POST', '/loans', { member: 'ana', book: 'emma' })
      const refused = await app.send('POST', '/loans', { member: 'bo', book: 'emma' })
      assert.equal(refused.status, 409)
      assert.match(refused.headers.get('content-type') ?? '', /application\/problem\+json/)
      assert.equal(refused.body.type, 'https://library.example/problems/no-copies')
      assert.equal(refused.body.book, 'emma')
      assert.equal(refused.body.status, 409)
    },
    'one copy is lent once, also at the same time': async (start) => {
      const app = await start({ record: () => sleep(50) })
      const answers = await Promise.all(
        ['ana', 'bo', 'cy'].map((member) => app.send('POST', '/loans', { member, book: 'emma' })),
      )
      assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409, 409])
      assert.equal((await app.get('/books/emma')).body.available, 0)
    },
    'a register that fails makes no loan and tells nothing': async (start) => {
      let down = true
      const app = await start({
        record: async () => {
          if (down) throw new Error('cannot reach postgres://admin:hunter2@register')
        },
      })
      const failed = await app.send('POST', '/loans', { member: 'ana', book: 'emma' })
      assert.equal(failed.status, 500)
      assert.ok(!/postgres|hunter2|register/.test(failed.text))
      assert.match(app.logs(), /cannot reach/)
      assert.equal((await app.get('/books/emma')).body.available, 1)
      down = false
      assert.equal((await app.send('POST', '/loans', { member: 'ana', book: 'emma' })).status, 201)
    },
  },
})
