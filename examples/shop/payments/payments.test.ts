import { Outbox } from 'hinojs/outbox'
import { Scheduler } from 'hinojs/schedule'
import { expect, test } from 'vitest'
import { ProductService } from '../products/products.service.js'
import { orders, payments } from '../schema.js'
import { once, testShop } from '../testing.js'
import { signedWebhook } from './fake-provider.js'

/** A shop with one order that waits for its payment. */
async function withOrder() {
  const shop = await testShop()
  const ada = await shop.user()
  const { id: productId } = await shop.product({ price: 500 })
  const order = await ada.client.orders.place({ body: { items: [{ productId, quantity: 1 }] } }, once())
  const params = { id: order.id }
  return {
    ...shop,
    client: ada.client,
    params,
    pay: (options = once()) => ada.client.payments.pay({ params }, options),
    status: async () => (await ada.client.orders.show({ params })).status,
  }
}

test('five requests at once, each with a key of its own, are one payment', async () => {
  const shop = await withOrder()
  const paid = await Promise.all(Array.from({ length: 5 }, () => shop.pay()))
  expect(new Set(paid.map(({ id }) => id)).size).toBe(1)
  // The provider was asked with one id, which is its idempotency key.
  expect(new Set(shop.payments.started.map(({ id }) => id)).size).toBe(1)
  await shop.app.close()
})

test('when the provider does not answer, the same key may try again', async () => {
  const shop = await withOrder()
  const key = once()
  shop.payments.fail = true
  await expect(shop.pay(key)).rejects.toMatchObject({ status: 500 })
  shop.payments.fail = false
  expect((await shop.pay(key)).amount).toBe(500)
  await shop.app.close()
})

test('an event that comes twice, also at once, is one mail', async () => {
  const shop = await withOrder()
  const payment = await shop.pay()
  const answers = await Promise.all([1, 2, 3].map(() => shop.webhook('payment.succeeded', payment)))
  expect(answers.map(({ status }) => status)).toEqual([204, 204, 204])
  await shop.app.get(Outbox).flush()
  await shop.queue.idle()
  expect(shop.sent).toHaveLength(1)
  expect(shop.errors).toEqual([]) // and not "refund it"
  await expect(shop.pay()).rejects.toMatchObject({ status: 409 })
  await shop.app.close()
})

test('a payment that failed may be made again, and late news of it changes nothing that is paid', async () => {
  const shop = await withOrder()
  const first = await shop.pay()
  // While it is under way, the order cannot be cancelled under the customer's hands.
  await expect(shop.client.orders.cancel({ params: shop.params })).rejects.toMatchObject({ status: 409 })
  await shop.webhook('payment.failed', first)
  expect(await shop.status()).toBe('pending')

  const second = await shop.pay()
  expect(second.id).not.toBe(first.id)
  await shop.webhook('payment.succeeded', second)
  await shop.webhook('payment.failed', second)
  expect(await shop.status()).toBe('paid')
  await shop.app.close()
})

test('money that comes after all for a cancelled order is an error to look at', async () => {
  const shop = await withOrder()
  const payment = await shop.pay()
  await shop.webhook('payment.failed', payment)
  await shop.client.orders.cancel({ params: shop.params })
  expect((await shop.webhook('payment.succeeded', payment)).status).toBe(204)
  expect(await shop.status()).toBe('cancelled')
  expect(shop.errors).toEqual([expect.stringContaining('refund it')])
  await shop.app.close()
})

test('a webhook with another signature or another amount pays nothing', async () => {
  const shop = await withOrder()
  const payment = await shop.pay()
  const event = { type: 'payment.succeeded', data: { paymentId: payment.id, amount: 500, currency: 'EUR' } }
  const forged = signedWebhook('whsec_Zm9yZ2VkLWZvcmdlZC1mb3JnZWQtZm9yZ2Vk', event)
  expect((await shop.app.request('/webhooks/payments', forged)).status).toBe(401)
  expect((await shop.webhook('payment.succeeded', { ...payment, amount: 1 })).status).toBe(409)
  expect(await shop.status()).toBe('pending')
  await shop.app.close()
})

test('a customer who leaves gives the products back, also when the provider was down', async () => {
  const shop = await withOrder()
  const products = shop.app.get(ProductService)
  const { productId } = (await shop.client.orders.show({ params: shop.params })).items[0]!
  const job = async () => {
    const old = new Date(Date.now() - 2 * 3_600_000)
    await shop.db.update(orders).set({ createdAt: old })
    await shop.db.update(payments).set({ createdAt: old })
    await shop.app.get(Scheduler).run('AbandonedOrders.cancel')
  }
  shop.payments.fail = true
  await expect(shop.pay()).rejects.toMatchObject({ status: 500 })
  await expect(shop.client.orders.cancel({ params: shop.params })).rejects.toMatchObject({ status: 409 })

  // Still down: it may have the money, so nothing is decided.
  await job()
  expect(await shop.status()).toBe('pending')
  expect((await products.getById(productId)).stock).toBe(9)

  shop.payments.fail = false
  await job()
  expect(await shop.status()).toBe('cancelled')
  expect((await products.getById(productId)).stock).toBe(10)
  await shop.app.close()
})

test('an old payment that has the money pays the order, though no webhook ever came', async () => {
  const shop = await withOrder()
  const { id } = await shop.pay()
  shop.payments.paid.add(id)
  const old = new Date(Date.now() - 2 * 3_600_000)
  await shop.db.update(orders).set({ createdAt: old })
  await shop.db.update(payments).set({ createdAt: old })
  await shop.app.get(Scheduler).run('AbandonedOrders.cancel')
  expect(await shop.status()).toBe('paid')
  await shop.app.close()
})

test('an event that the shop has no use for is taken, and one without its data is not', async () => {
  const shop = await withOrder()
  const send = (event: object) =>
    shop.app.request('/webhooks/payments', signedWebhook(shop.env.PAYMENT_WEBHOOK_SECRET, event))
  expect((await send({ type: 'customer.created', data: { name: 'Ada' } })).status).toBe(204)
  expect((await send({ type: 'payment.succeeded', data: { paymentId: 'x' } })).status).toBe(400)
  await shop.app.close()
})

test('guests who use up their limit do not stop the news of the payments', async () => {
  const shop = await withOrder()
  const payment = await shop.pay()
  let status = 200
  for (let n = 0; n < 400 && status !== 429; n++) status = (await shop.app.request('/products')).status
  expect(status).toBe(429)
  expect((await shop.webhook('payment.succeeded', payment)).status).toBe(204)
  await shop.app.close()
})
