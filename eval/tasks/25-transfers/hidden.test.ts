import { strict as assert } from 'node:assert'
import { type App, hidden } from '../../src/hidden.js'

const open = (app: App, owner: string, balance: unknown) => app.send('POST', '/accounts', { owner, balance })
const move = (app: App, from: unknown, to: unknown, amount: unknown) =>
  app.send('POST', '/transfers', { from, to, amount })
const balance = async (app: App, id: number) => (await app.get(`/accounts/${id}`)).body.balance

export default hidden({
  level: 'hard',
  feature: 'Drizzle, a transaction, concurrent writes',
  pages: ['repositories', 'concurrency', 'database'],
  tests: {
    'a transfer changes both accounts and is remembered': async (start) => {
      const app = await start()
      assert.deepEqual((await open(app, 'Ana', 100)).body, { id: 1, owner: 'Ana', balance: 100 })
      await open(app, 'Bo', 0)
      const made = await move(app, 1, 2, 30)
      assert.equal(made.status, 201)
      assert.deepEqual(made.body, { id: 1, from: 1, to: 2, amount: 30 })
      assert.deepEqual([await balance(app, 1), await balance(app, 2)], [70, 30])
      await move(app, 2, 1, 5)
      assert.deepEqual((await app.get('/accounts/2/transfers')).body, [
        made.body,
        { id: 2, from: 2, to: 1, amount: 5 },
      ])
      for (const path of ['/accounts/9', '/accounts/9/transfers'])
        assert.equal((await app.get(path)).status, 404)
      assert.equal((await open(app, '', 5)).status, 400)
      assert.equal((await open(app, 'Cy', -5)).status, 400)
    },
    'one that cannot be made changes nothing': async (start) => {
      const app = await start()
      await open(app, 'Ana', 100)
      await open(app, 'Bo', 0)
      assert.equal((await move(app, 1, 9, 30)).status, 404)
      assert.equal((await move(app, 9, 1, 30)).status, 404)
      assert.equal((await move(app, 1, 2, 101)).status, 409)
      for (const [from, to, amount] of [
        [1, 1, 5],
        [1, 2, 0],
        [1, 2, -5],
        [1, 2, 1.5],
      ]) {
        assert.equal((await move(app, from, to, amount)).status, 400)
      }
      assert.deepEqual([await balance(app, 1), await balance(app, 2)], [100, 0])
      assert.deepEqual((await app.get('/accounts/1/transfers')).body, [])
    },
    // The mistake: the balance is read, changed and written, and one of two at the same time is lost.
    'many at the same moment lose nothing': async (start) => {
      const app = await start()
      await open(app, 'Ana', 100)
      await open(app, 'Bo', 100)
      const made = await Promise.all(
        Array.from({ length: 20 }, (_, n) => (n % 2 ? move(app, 1, 2, 7) : move(app, 2, 1, 3))),
      )
      assert.deepEqual([...new Set(made.map(({ status }) => status))], [201])
      assert.deepEqual([await balance(app, 1), await balance(app, 2)], [60, 140])
      assert.equal((await app.get('/accounts/1/transfers')).body.length, 20)
    },
    'no balance goes below nothing': async (start) => {
      const app = await start()
      await open(app, 'Ana', 50)
      await open(app, 'Bo', 0)
      const made = await Promise.all(Array.from({ length: 8 }, () => move(app, 1, 2, 10)))
      assert.equal(made.filter(({ status }) => status === 201).length, 5)
      assert.equal(made.filter(({ status }) => status === 409).length, 3)
      assert.deepEqual([await balance(app, 1), await balance(app, 2)], [0, 50])
    },
  },
})
