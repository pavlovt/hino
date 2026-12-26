import { strict as assert } from 'node:assert'
import { type App, eventually, hidden, sleep } from '../../src/hidden.js'

interface Receipt {
  order: string
  email: string
  attempt: number
}
const send = (app: App, order: string) =>
  app.send('POST', '/receipts', { order, email: `${order}@example.com` })

export default hidden({
  level: 'medium',
  feature: 'a queue with retries',
  pages: ['queues'],
  deps: () => ({ deliver: async () => 'sent' }),
  tests: {
    'the request does not wait for the delivery': async (start) => {
      const calls: Receipt[] = []
      const app = await start({
        deliver: async (receipt: Receipt) => {
          calls.push(receipt)
          await sleep(1_000)
          return 'sent'
        },
      })
      const began = Date.now()
      const answer = await send(app, 'a1')
      assert.ok(Date.now() - began < 800)
      assert.equal(answer.status, 202)
      assert.deepEqual(answer.body, { queued: true })
      await eventually(() => assert.deepEqual(calls, [{ order: 'a1', email: 'a1@example.com', attempt: 1 }]))
      assert.equal((await app.send('POST', '/receipts', { order: '', email: 'x' })).status, 400)
    },
    'a failure is tried again, and given up after four times': async (start) => {
      const calls: Receipt[] = []
      const app = await start({
        deliver: async (receipt: Receipt) => {
          calls.push(receipt)
          if (receipt.order === 'bad' || receipt.attempt < 3) throw new Error('timeout')
          return 'sent'
        },
      })
      await send(app, 'good')
      await send(app, 'bad')
      const attempts = (order: string) =>
        calls.filter((call) => call.order === order).map((call) => call.attempt)
      await eventually(async () =>
        assert.deepEqual((await app.get('/receipts/failed')).body, [{ order: 'bad', attempts: 4 }]),
      )
      await sleep(250)
      assert.deepEqual(attempts('good'), [1, 2, 3])
      assert.deepEqual(attempts('bad'), [1, 2, 3, 4])
      assert.ok(!app.logs().includes('@example.com'))
    },
    'a blocked address is not tried again': async (start) => {
      let calls = 0
      const app = await start({
        deliver: async () => {
          calls++
          return 'blocked'
        },
      })
      await send(app, 'b1')
      await eventually(async () =>
        assert.deepEqual((await app.get('/receipts/failed')).body, [{ order: 'b1', attempts: 1 }]),
      )
      await sleep(200)
      assert.equal(calls, 1)
    },
    'three at a time, and closing waits for them': async (start) => {
      let running = 0
      let most = 0
      let done = 0
      const app = await start({
        deliver: async () => {
          most = Math.max(most, ++running)
          await sleep(150)
          running--
          done++
          return 'sent'
        },
      })
      for (let n = 0; n < 7; n++) await send(app, `c${n}`)
      await eventually(() => assert.ok(done >= 3))
      await eventually(() => assert.ok(running > 0))
      await app.close()
      assert.equal(running, 0)
      assert.equal(most, 3)
    },
  },
})
