import { strict as assert } from 'node:assert'
import { type App, as, hidden, sleep } from '../../src/hidden.js'

function bank(pause = 0) {
  const charged: { user: string; amount: number }[] = []
  return {
    charged,
    charge: async (payment: { user: string; amount: number }) => {
      charged.push(payment)
      const reference = `ref-${charged.length}`
      await sleep(pause)
      return reference
    },
  }
}
const pay = (app: App, token: string, amount: unknown, key?: string) =>
  app.send('POST', '/payments', { amount }, { ...as(token), ...(key ? { 'idempotency-key': key } : {}) })

export default hidden({
  level: 'medium',
  feature: 'idempotency keys',
  pages: ['idempotency'],
  deps: () => ({ users: { ana: 'u1', bo: 'u2' }, charge: bank().charge }),
  tests: {
    'the same request again is one payment': async (start) => {
      const { charge, charged } = bank()
      const app = await start({ charge })
      const first = await pay(app, 'ana', 30, 'k1')
      const again = await pay(app, 'ana', 30, 'k1')
      assert.equal(first.status, 201)
      assert.deepEqual(first.body, { id: 1, amount: 30, reference: 'ref-1' })
      assert.equal(again.status, 201)
      assert.deepEqual(again.body, first.body)
      assert.equal((await pay(app, 'ana', 40, 'k1')).status, 422)
      assert.deepEqual(charged, [{ user: 'u1', amount: 30 }])
      assert.equal((await pay(app, 'ana', 30, 'k2')).body.id, 2)
    },
    'twice at the same time is one payment': async (start) => {
      const { charge, charged } = bank(150)
      const app = await start({ charge })
      const first = pay(app, 'ana', 30, 'k1')
      await sleep(50)
      assert.equal((await pay(app, 'ana', 30, 'k1')).status, 409)
      assert.equal((await first).status, 201)
      assert.equal(charged.length, 1)
    },
    // The mistake: keys are not kept apart by user, and one gets the other's answer.
    'a key belongs to its user': async (start) => {
      const { charge, charged } = bank()
      const app = await start({ charge })
      await pay(app, 'ana', 30, 'k1')
      const other = await pay(app, 'bo', 30, 'k1')
      assert.equal(other.status, 201)
      assert.equal(other.body.reference, 'ref-2')
      assert.deepEqual(
        charged.map(({ user }) => user),
        ['u1', 'u2'],
      )
      const list = (await app.get('/payments', as('bo'))).body
      assert.deepEqual(list, [other.body])
    },
    'a declined card can be tried again': async (start) => {
      let declines = 1
      const app = await start({
        charge: async () => {
          if (declines-- > 0) throw new Error('declined')
          return 'ref'
        },
      })
      assert.equal((await pay(app, 'ana', 30, 'k1')).status, 402)
      assert.deepEqual((await app.get('/payments', as('ana'))).body, [])
      assert.equal((await pay(app, 'ana', 30, 'k1')).status, 201)
    },
    'what is refused before': async (start) => {
      const { charge, charged } = bank()
      const app = await start({ charge })
      assert.equal((await pay(app, 'ana', 30)).status, 400)
      assert.equal((await pay(app, 'ana', 0, 'k1')).status, 400)
      assert.equal((await pay(app, 'eve', 30, 'k1')).status, 401)
      assert.equal((await app.get('/payments')).status, 401)
      assert.equal(charged.length, 0)
    },
  },
})
