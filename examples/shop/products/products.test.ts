import { expect, test } from 'vitest'
import { clientOf, once, testShop } from '../testing.js'

test('an admin adds and changes a product, and the cached pages follow', async () => {
  const { app, user } = await testShop()
  const admin = await user('admin')
  const guest = clientOf(app)
  expect((await guest.products.list({ query: {} })).items).toEqual([]) // kept in the cache from here

  const { id } = await admin.client.products.add({ body: { sku: 'TEA', name: 'Tea', price: 500, stock: 1 } })
  expect((await guest.products.list({ query: {} })).items).toMatchObject([
    { id, price: 500, available: true },
  ])
  await admin.client.products.change({ params: { id }, body: { price: 600 } })
  expect((await guest.products.show({ params: { id } })).price).toBe(600)

  await admin.client.orders.place({ body: { items: [{ productId: id, quantity: 1 }] } }, once())
  expect((await guest.products.show({ params: { id } })).available).toBe(false)
  await admin.client.products.restock({ params: { id }, body: { quantity: 4 } })
  expect((await guest.products.show({ params: { id } })).available).toBe(true)
  await app.close()
})

test('what the database could not take is a 400', async () => {
  const { app, user } = await testShop()
  const { client } = await user('admin')
  const body = { sku: 'TEA', name: 'Tea', price: 500 }
  for (const wrong of [{ price: 0 }, { price: 1.5 }, { price: 2 ** 40 }, { name: ' ' }, { name: 'a\0b' }]) {
    await expect(client.products.add({ body: { ...body, ...wrong } })).rejects.toMatchObject({ status: 400 })
  }
  await expect(client.products.change({ params: { id: 1 }, body: {} })).rejects.toMatchObject({ status: 400 })
  await expect(client.products.show({ params: { id: 2 ** 40 } })).rejects.toMatchObject({ status: 400 })
  await app.close()
})

test('a photo is a picture by its content, and is replaced as a whole', async () => {
  const { app, user, product } = await testShop()
  const { headers } = await user('admin')
  const { id } = await product()
  const put = (content: Uint8Array<ArrayBuffer>) => {
    const body = new FormData()
    body.set('photo', new File([content], 'tea.png', { type: 'image/png' }))
    return app.request(`/products/${id}/photo`, { method: 'PUT', headers, body })
  }
  expect((await put(new TextEncoder().encode('<script>alert(1)</script>'))).status).toBe(400)
  expect((await app.request(`/products/${id}/photo`)).status).toBe(404)

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  expect((await put(png)).status).toBe(204)
  const response = await app.request(`/products/${id}/photo`)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(png)
  await app.close()
})
