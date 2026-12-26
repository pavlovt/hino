import { createHash, createHmac, randomBytes } from 'node:crypto'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { Env, options, Worker } from './app.js'

// Made up for this run.
const secrets = {
  orders: `whsec_${randomBytes(32).toString('base64')}`,
  github: randomBytes(32).toString('hex'),
}
const build = () =>
  createTestApp({
    ...options(),
    overrides: [
      {
        provide: Env,
        useValue: { ORDERS_WEBHOOK_SECRET: secrets.orders, GITHUB_WEBHOOK_SECRET: secrets.github },
      },
    ],
  })

/** What a sender of Standard Webhooks does. */
function order(id: string, body: string, secret = secrets.orders) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${signature}`,
    },
    body,
  }
}

const paid = JSON.stringify({ type: 'order.paid', orderId: 'o-1' })

test('a signed order is taken, and once for each delivery', async () => {
  const app = await build()
  expect((await app.request('/webhooks/orders', order('msg_1', paid))).status).toBe(204)
  expect((await app.request('/webhooks/orders', order('msg_1', paid))).status).toBe(204)
  await vi.waitFor(() => expect(app.get(Worker).done).toEqual(new Map([['msg_1', 'o-1']])))
  await app.close()
})

test('a signature of another secret is refused', async () => {
  const app = await build()
  const other = `whsec_${randomBytes(32).toString('base64')}`
  expect((await app.request('/webhooks/orders', order('msg_2', paid, other))).status).toBe(401)
  await app.close()
})

test('a push of GitHub is keyed by what it signed', async () => {
  const app = await build()
  const body = JSON.stringify({ ref: 'refs/heads/main' })
  const signature = createHmac('sha256', secrets.github).update(body).digest('hex')
  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${signature}` },
    body,
  }
  expect((await app.request('/webhooks/github', request)).status).toBe(204)
  await vi.waitFor(() => expect([...app.get(Worker).done.values()]).toEqual(['refs/heads/main']))
  await app.close()
})

test('keepRawBody gives the bytes that were sent, beside the validated body', async () => {
  const app = await createTestApp({
    ...options(),
    overrides: [
      {
        provide: Env,
        useValue: { ORDERS_WEBHOOK_SECRET: secrets.orders, GITHUB_WEBHOOK_SECRET: secrets.github },
      },
    ],
  })
  const sent = '{ "text" : "hi" }'
  const response = await app.request('/imports', {
    method: 'POST',
    headers: { authorization: 'Bearer staff-token', 'content-type': 'application/json' },
    body: sent,
  })
  expect(await response.json()).toEqual({
    length: 2,
    checksum: createHash('sha256').update(sent).digest('hex'),
  })
})
