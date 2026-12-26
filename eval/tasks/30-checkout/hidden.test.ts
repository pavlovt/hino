import { strict as assert } from 'node:assert'
import { type App, as, eventually, hidden, sleep } from '../../src/hidden.js'

const stock = (app: App, sku: string, stock: number, token = 'sam') =>
  app.send('PUT', `/products/${sku}`, { price: 5, cost: 7431, stock }, as(token))
const order = (app: App, token: string, key: string, sku = 'tea', quantity: unknown = 1) =>
  app.send('POST', '/orders', { sku, quantity }, { ...as(token), ...(key ? { 'idempotency-key': key } : {}) })

export default hidden({
  level: 'hard',
  feature: 'idempotency, stock, a queue and rights together',
  pages: ['idempotency', 'repositories', 'queues', 'auth'],
  deps: () => ({
    users: {
      ana: { name: 'Ana', staff: false },
      bo: { name: 'Bo', staff: false },
      sam: { name: 'Sam', staff: true },
    },
    notify: async () => {},
  }),
  tests: {
    'an order takes from the stock and is told of': async (start) => {
      const told: unknown[] = []
      let failures = 2
      const app = await start({
        notify: async (notice: unknown) => {
          await sleep(100)
          if (failures-- > 0) throw new Error('nobody there')
          told.push(notice)
        },
      })
      assert.equal((await stock(app, 'tea', 10)).status, 204)
      await stock(app, 'jam', 1)
      const placed = await order(app, 'ana', 'k1', 'tea', 3)
      assert.equal(placed.status, 201)
      assert.deepEqual(placed.body, { id: 1, sku: 'tea', quantity: 3, total: 15 })
      assert.deepEqual((await app.get('/products')).body, [
        { sku: 'jam', price: 5, stock: 1 },
        { sku: 'tea', price: 5, stock: 7 },
      ])
      await eventually(() => assert.deepEqual(told, [{ id: 1, customer: 'Ana' }]))
      await sleep(200)
      assert.equal(told.length, 1)
      assert.equal((await order(app, 'ana', 'k2', 'none')).status, 404)
      assert.equal((await order(app, 'ana', 'k3', 'tea', 0)).status, 400)
      assert.equal((await order(app, 'ana', '')).status, 400)
    },
    // The mistakes: work done twice, and a key that reaches the answer of another user.
    'the same order again is one order': async (start) => {
      const app = await start()
      await stock(app, 'tea', 10)
      const first = await order(app, 'ana', 'k1')
      const again = await order(app, 'ana', 'k1')
      assert.deepEqual([again.status, again.body], [201, first.body])
      const other = await order(app, 'bo', 'k1')
      assert.equal(other.body.id, 2)
      assert.equal((await app.get('/products')).body[0].stock, 8)
      assert.deepEqual((await app.get('/orders', as('ana'))).body, [first.body])
    },
    'never more is sold than there is': async (start) => {
      const app = await start()
      await stock(app, 'tea', 5)
      const answers = await Promise.all(
        Array.from({ length: 8 }, (_, n) => order(app, n % 2 ? 'ana' : 'bo', `k${n}`)),
      )
      const count = (status: number) => answers.filter((answer) => answer.status === status).length
      assert.deepEqual([count(201), count(409)], [5, 3])
      assert.equal((await app.get('/products')).body[0].stock, 0)
      assert.equal((await stock(app, 'tea', 2)).status, 204)
      assert.equal((await order(app, 'ana', 'next', 'tea', 3)).status, 409)
      assert.equal((await order(app, 'ana', 'last', 'tea', 2)).status, 201)
    },
    // The mistake: a missing guard, or a route that shows the order of another.
    'each sees what is theirs': async (start) => {
      const app = await start()
      await stock(app, 'tea', 5)
      await order(app, 'ana', 'k1')
      const status = async (path: string, token?: string) =>
        (await app.get(path, token ? as(token) : {})).status
      assert.deepEqual([await status('/orders/1', 'ana'), await status('/orders/1', 'sam')], [200, 200])
      assert.deepEqual([await status('/orders/1', 'bo'), await status('/orders/9', 'sam')], [404, 404])
      assert.deepEqual((await app.get('/orders', as('bo'))).body, [])
      for (const path of ['/orders', '/orders/1', '/products/costs']) assert.equal(await status(path), 401)
      assert.equal(await status('/products/costs', 'ana'), 403)
      assert.equal((await stock(app, 'tea', 9, 'ana')).status, 403)
      assert.equal((await stock(app, 'tea', 9, 'nobody')).status, 401)
      const everybody = [await app.get('/products'), await app.get('/orders/1', as('ana'))]
      assert.ok(everybody.every(({ text }) => !/cost|7431|Ana/.test(text)))
      assert.deepEqual((await app.get('/products/costs', as('sam'))).body, [{ sku: 'tea', cost: 7431 }])
    },
  },
})
