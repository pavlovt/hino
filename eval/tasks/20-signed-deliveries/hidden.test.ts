import { strict as assert } from 'node:assert'
import { createHmac } from 'node:crypto'
import { type App, as, eventually, hidden, sleep } from '../../src/hidden.js'

const key = Buffer.from('the key that both sides have')
const secret = `whsec_${key.toString('base64')}`
const now = () => Math.floor(Date.now() / 1000)
const sign = (id: string, time: number, body: string, with_ = key) =>
  `v1,${createHmac('sha256', with_).update(`${id}.${time}.${body}`).digest('base64')}`
const payment = (amount: unknown = 25, account = 'acme') =>
  JSON.stringify({ type: 'payment.received', account, amount })

function deliver(
  app: App,
  id: string,
  body = payment(),
  { time = now(), signature = sign(id, time, body) } = {},
) {
  return app.send('POST', '/deliveries', body, {
    'webhook-id': id,
    'webhook-timestamp': String(time),
    'webhook-signature': signature,
  })
}
const received = async (app: App, account = 'acme') =>
  (await app.get(`/accounts/${account}`, as('staff-1'))).body.received
type Entry = { delivery: string; account: string; amount: number }

export default hidden({
  level: 'hard',
  feature: 'a webhook, a queue, work done once',
  pages: ['webhooks', 'queues', 'configuration'],
  deps: () => ({ staff: 'staff-1', book: async () => {} }),
  env: { WEBHOOK_SECRET: secret },
  tests: {
    'a signed delivery is booked after the answer': async (start) => {
      const booked: Entry[] = []
      const app = await start({
        book: async (entry: Entry) => {
          await sleep(500)
          booked.push(entry)
        },
      })
      const began = Date.now()
      assert.equal((await deliver(app, 'd1')).status, 204)
      assert.ok(Date.now() - began < 400)
      await eventually(() => assert.deepEqual(booked, [{ delivery: 'd1', account: 'acme', amount: 25 }]))
      await eventually(async () => assert.equal(await received(app), 25))
      assert.equal(await received(app, 'other'), 0)
      assert.ok(!app.logs().includes(key.toString('base64')))
    },
    'what is not signed properly has no effect': async (start) => {
      const booked: Entry[] = []
      const app = await start({ book: async (entry: Entry) => void booked.push(entry) })
      const wrong = [
        await deliver(app, 'd1', payment(), {
          signature: sign('d1', now(), payment(), Buffer.from('another')),
        }),
        await deliver(app, 'd1', payment(99), { signature: sign('d1', now(), payment(1)) }),
        await deliver(app, 'd1', payment(), { signature: sign('d2', now(), payment()) }),
        await deliver(app, 'd1', payment(), { time: now() - 400 }),
        await deliver(app, 'd1', payment(), { time: now() + 400 }),
        await app.send('POST', '/deliveries', payment()),
        await app.send('POST', '/deliveries', payment(), as('staff-1')),
      ]
      assert.deepEqual(
        wrong.map(({ status }) => status),
        wrong.map(() => 401),
      )
      await sleep(100)
      assert.deepEqual(booked, [])
    },
    // The mistake: the signature is compared with JSON that was parsed and written again.
    'the bytes are signed, and one of several signatures is enough': async (start) => {
      const app = await start()
      const body = '{ "type": "payment.received",\n  "amount": 25.0, "account": "acme" }'
      const signature = `${sign('d1', now(), body, Buffer.from('old key'))} ${sign('d1', now(), body)}`
      assert.equal((await deliver(app, 'd1', body, { signature })).status, 204)
      await eventually(async () => assert.equal(await received(app), 25))
      assert.equal((await deliver(app, 'd2', payment(-5))).status, 400)
    },
    // The mistake: only a delivery that is still waiting is recognised.
    'a delivery that comes again is booked once': async (start) => {
      const booked: Entry[] = []
      const app = await start({
        book: async (entry: Entry) => {
          await sleep(50)
          booked.push(entry)
        },
      })
      const answers = await Promise.all([deliver(app, 'd1'), deliver(app, 'd1')])
      assert.deepEqual(
        answers.map(({ status }) => status),
        [204, 204],
      )
      await eventually(async () => assert.equal(await received(app), 25))
      assert.equal((await deliver(app, 'd1')).status, 204)
      await deliver(app, 'd2')
      await eventually(async () => assert.equal(await received(app), 50))
      await sleep(150)
      assert.deepEqual(
        booked.map((entry) => entry.delivery),
        ['d1', 'd2'],
      )
    },
    'a failure of the books is tried again': async (start) => {
      let tries = 0
      const app = await start({
        book: async () => {
          if (++tries < 4) throw new Error('the books are closed')
        },
      })
      assert.equal((await deliver(app, 'd1')).status, 204)
      await eventually(async () => assert.equal(await received(app), 25))
      assert.equal(tries, 4)
    },
    // The mistake: opening the webhook opens the rest.
    'the accounts are for the staff': async (start) => {
      const app = await start()
      assert.equal((await app.get('/accounts/acme')).status, 401)
      assert.equal((await app.get('/accounts/acme', as('guess'))).status, 401)
      await assert.rejects(start({}, { WEBHOOK_SECRET: undefined }), /WEBHOOK_SECRET/)
    },
  },
})
