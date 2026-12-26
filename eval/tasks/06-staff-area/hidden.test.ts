import { strict as assert } from 'node:assert'
import { as, hidden } from '../../src/hidden.js'

const users = {
  'token-ana': { name: 'Ana', roles: [] },
  'token-mo': { name: 'Mo', roles: ['manager'] },
  'token-cy': { name: 'Cy', roles: ['accountant'] },
}
const guarded = [
  ['GET', '/orders'],
  ['DELETE', '/orders/1'],
  ['GET', '/reports'],
  ['GET', '/reports/salaries'],
] as const

export default hidden({
  level: 'easy',
  feature: 'guards, roles, a public route',
  pages: ['auth', 'guards'],
  deps: () => ({ users }),
  tests: {
    'the menu is for everybody': async (start) => {
      const app = await start()
      const dishes = ['soup', 'pie']
      assert.deepEqual((await app.get('/menu')).body, { dishes, welcome: null })
      assert.deepEqual((await app.get('/menu', as('token-ana'))).body, { dishes, welcome: 'Ana' })
      const wrong = await app.get('/menu', as('nobody'))
      assert.equal(wrong.status, 200)
      assert.equal(wrong.body.welcome, null)
    },
    // The mistake: a route without its guard.
    'every other route needs a token that is known': async (start) => {
      const app = await start()
      for (const [method, path] of guarded) {
        for (const headers of [{}, as('nobody'), as('constructor'), { authorization: 'token-mo' }]) {
          const { status } = await app.send(method, path, undefined, headers)
          assert.equal(status, 401, `${method} ${path} ${JSON.stringify(headers)}`)
        }
      }
    },
    'roles decide': async (start) => {
      const app = await start()
      const statuses = async (token: string) =>
        Promise.all(
          guarded.map(async ([method, path]) => (await app.send(method, path, undefined, as(token))).status),
        )
      assert.deepEqual(await statuses('token-ana'), [200, 403, 403, 403])
      assert.deepEqual(await statuses('token-mo'), [200, 204, 200, 403])
      assert.deepEqual(await statuses('token-cy'), [200, 403, 200, 200])
      assert.deepEqual((await app.get('/orders', as('token-cy'))).body, { orders: [1, 2], for: 'Cy' })
    },
  },
})
