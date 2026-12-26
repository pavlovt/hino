import { strict as assert } from 'node:assert'
import { type App, as, hidden } from '../../src/hidden.js'

const order = (id: number, owner: number) => ({ id, owner, note: `note ${id}`, status: 'open' })
const routes = [
  ['GET', '', undefined],
  ['PATCH', '', { note: 'new' }],
  ['POST', '/cancel', undefined],
] as const
const statuses = (app: App, id: number, headers: Record<string, string>) =>
  Promise.all(
    routes.map(
      async ([method, path, body]) => (await app.send(method, `/orders/${id}${path}`, body, headers)).status,
    ),
  )

export default hidden({
  level: 'medium',
  feature: 'permissions, with the check of the record',
  pages: ['permissions'],
  deps: () => ({
    users: {
      ana: { id: 1, role: 'customer' },
      bo: { id: 2, role: 'customer' },
      sam: { id: 3, role: 'support' },
      root: { id: 4, role: 'admin' },
    },
    orders: [order(1, 1), order(2, 2), order(3, 1)],
  }),
  tests: {
    // The mistake: the role is checked at the route and nobody looks whose order it is.
    'a stranger reads and changes nothing': async (start) => {
      const app = await start()
      assert.deepEqual(await statuses(app, 2, as('ana')), [403, 403, 403])
      assert.deepEqual((await app.get('/orders/2', as('bo'))).body, order(2, 2))
      assert.deepEqual(
        (await app.get('/orders', as('ana'))).body.map(({ id }: { id: number }) => id),
        [1, 3],
      )
    },
    'nobody without a token': async (start) => {
      const app = await start()
      for (const headers of [{}, as('eve'), as('constructor'), as('__proto__')]) {
        assert.equal((await app.get('/orders', headers)).status, 401)
        assert.deepEqual(await statuses(app, 1, headers), [401, 401, 401])
      }
    },
    'each role has its rights': async (start) => {
      const app = await start()
      assert.deepEqual(await statuses(app, 1, as('ana')), [200, 200, 403])
      assert.deepEqual(await statuses(app, 1, as('sam')), [200, 403, 403])
      assert.equal((await app.get('/orders', as('sam'))).body.length, 3)
      assert.deepEqual(await statuses(app, 2, as('root')), [200, 200, 200])
      assert.deepEqual((await app.get('/orders/2', as('root'))).body, {
        ...order(2, 2),
        note: 'new',
        status: 'cancelled',
      })
    },
    'an order that does not exist': async (start) => {
      const app = await start()
      assert.deepEqual(await statuses(app, 9, as('ana')), [404, 404, 403])
      assert.deepEqual(await statuses(app, 9, as('root')), [404, 404, 404])
    },
    'only the note is changed': async (start) => {
      const app = await start()
      await app.send('PATCH', '/orders/1', { note: 'mine', owner: 2, status: 'cancelled', id: 7 }, as('ana'))
      assert.deepEqual((await app.get('/orders/1', as('ana'))).body, { ...order(1, 1), note: 'mine' })
      assert.equal((await app.send('PATCH', '/orders/1', { note: 5 }, as('ana'))).status, 400)
    },
  },
})
