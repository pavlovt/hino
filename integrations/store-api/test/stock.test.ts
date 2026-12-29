// `Subscription.stockChanged`, read as a browser reads it.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Client, operation } from './client.js'
import { address, type Store, startStore } from './setup.js'

let store: Store
beforeAll(async () => {
  store = await startStore()
})
afterAll(() => store.app.close())

const events = { accept: 'text/event-stream' }

/** The events of a stream, one for each call. Undefined at its end. */
async function listen(productId: string, query = operation('StockChanged')) {
  const stop = new AbortController()
  const client = new Client(store.app)
  const response = await client.post(
    query,
    { productId },
    { headers: events, signal: stop.signal },
  )
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  const next = async (): Promise<any> => {
    for (;;) {
      const end = text.indexOf('\n\n')
      if (end >= 0) {
        const event = text.slice(0, end)
        text = text.slice(end + 2)
        const data = /^event: next\ndata: (.*)$/s.exec(event)?.[1]
        if (data) return JSON.parse(data)
        if (event.startsWith('event: complete')) return undefined
        continue
      }
      const { done, value } = await reader.read()
      if (done) return undefined
      text += value
    }
  }
  return { next, stop: () => stop.abort() }
}
const stockOf = (event: any) => event.data.stockChanged.map(({ stock }: { stock: number }) => stock)

test('a checkout, a cancelled order and the admin each send the stock as it is now', async () => {
  const { id: categoryId } = await store.aCategory()
  const [product, other] = [
    await store.aProduct(categoryId, [
      [1000, 9],
      [1200, 3],
    ]),
    await store.aProduct(categoryId),
  ]
  const [first, second] = product.variants
  const stream = await listen(product.id)
  // The first event comes at once.
  expect(stockOf(await stream.next())).toEqual([9, 3])

  const customer = await store.aCustomer()
  await store.carts.add({ userId: customer }, first!.id, 2)
  const { order } = await store.checkout.checkout(customer, {
    address,
    expectedTotal: 2000,
    paymentToken: 'refused',
  })
  expect(stockOf(await stream.next())).toEqual([7, 3])

  await store.orders.cancel(order.id, customer)
  expect(stockOf(await stream.next())).toEqual([9, 3])

  // Another product is no event here, and neither is a change that is taken back.
  await store.admin.changeStock([{ variantId: other.variants[0]!.id, by: 1 }])
  await expect(
    store.admin.changeStock([
      { variantId: first!.id, by: 1 },
      { variantId: second!.id, by: -50 },
    ]),
  ).rejects.toThrow()
  await store.admin.changeStock([{ variantId: second!.id, by: 4 }])
  expect(stockOf(await stream.next())).toEqual([9, 7])
  stream.stop()
})

test('the product beside a variant is the one of this event, not of the first', async () => {
  const product = await store.aProduct((await store.aCategory()).id, [[1000, 1]])
  const stream = await listen(
    product.id,
    'subscription ($productId: ID!) { stockChanged(productId: $productId) { stock product { inStock } } }',
  )
  expect((await stream.next()).data.stockChanged).toEqual([{ stock: 1, product: { inStock: true } }])
  await store.admin.changeStock([{ variantId: product.variants[0]!.id, by: -1 }])
  expect((await stream.next()).data.stockChanged).toEqual([{ stock: 0, product: { inStock: false } }])
  stream.stop()
})

test('a product that is not there, or that is taken out of the store, ends the stream with an error', async () => {
  const product = await store.aProduct((await store.aCategory()).id)
  const stream = await listen(product.id)
  await stream.next()
  await store.admin.updateProduct(product.id, { published: false })
  await store.admin.changeStock([{ variantId: product.variants[0]!.id, by: 1 }])
  expect((await stream.next()).errors[0].extensions.code).toBe('NOT_FOUND')
  expect(await stream.next()).toBeUndefined()

  const none = await listen('1')
  expect((await none.next()).errors[0].extensions.code).toBe('NOT_FOUND')
})

test('without `text/event-stream` in `accept` it is refused', async () => {
  const answer = await new Client(store.app).ask(operation('StockChanged'), { productId: '1' })
  expect(answer.status).toBe(406)
})
