import { strict as assert } from 'node:assert'
import { type App, eventually, hidden, sleep } from '../../src/hidden.js'

const place = (app: App, sku: string) => app.send('POST', '/orders', { email: 'ana@example.com', sku })
type Parcel = { order: number; sku: string }

export default hidden({
  level: 'hard',
  feature: 'the outbox',
  pages: ['outbox', 'queues', 'repositories'],
  deps: () => ({ ship: async () => {}, approve: async () => true }),
  tests: {
    'an order is answered, and then shipped': async (start) => {
      const parcels: Parcel[] = []
      const app = await start({
        ship: async (parcel: Parcel) => {
          await sleep(500)
          parcels.push(parcel)
        },
      })
      const placed = await place(app, 'tea')
      assert.equal(placed.status, 202)
      assert.deepEqual(placed.body, { id: 1 })
      assert.deepEqual((await app.get('/orders')).body, [{ id: 1, sku: 'tea', shipped: false }])
      await eventually(async () =>
        assert.deepEqual((await app.get('/orders')).body, [{ id: 1, sku: 'tea', shipped: true }]),
      )
      assert.deepEqual(parcels, [{ order: 1, sku: 'tea' }])
      assert.ok(!app.logs().includes('ana@example.com'))
      assert.equal((await app.send('POST', '/orders', { email: 'ana', sku: '' })).status, 400)
    },
    // The mistake: the job is added to the queue directly, and a rollback does not take it back.
    'an order that is refused ships nothing': async (start) => {
      const parcels: Parcel[] = []
      const app = await start({
        ship: async (parcel: Parcel) => void parcels.push(parcel),
        approve: async ({ sku }: { sku: string }) => {
          await sleep(150)
          return sku !== 'poison'
        },
      })
      assert.equal((await place(app, 'poison')).status, 422)
      assert.equal((await place(app, 'tea')).status, 202)
      await eventually(() => assert.equal(parcels.length, 1))
      await sleep(200)
      assert.deepEqual(
        parcels.map(({ sku }) => sku),
        ['tea'],
      )
      assert.equal((await app.get('/orders')).body.length, 1)
    },
    'nothing is sent before the commit': async (start) => {
      let approved = false
      let early = false
      const app = await start({
        ship: async () => {
          early ||= !approved
        },
        approve: async () => {
          await sleep(300)
          approved = true
          return true
        },
      })
      await place(app, 'tea')
      await eventually(async () => assert.equal((await app.get('/orders')).body[0].shipped, true))
      assert.ok(!early)
    },
    'a warehouse that fails is asked again': async (start) => {
      let tries = 0
      const app = await start({
        ship: async () => {
          if (++tries < 4) throw new Error('closed for lunch')
        },
      })
      await place(app, 'tea')
      await eventually(async () => assert.equal((await app.get('/orders')).body[0].shipped, true))
      assert.equal(tries, 4)
    },
  },
})
