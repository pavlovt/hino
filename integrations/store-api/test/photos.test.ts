import { afterAll, beforeAll, expect, test } from 'vitest'
import { pictureOf } from '../src/photo-files.js'
import { Seed, seedAccounts } from '../src/seed.js'
import { Client, signedIn } from './client.js'
import { type Store, startStore, url } from './setup.js'

let store: Store
let admin: Client
beforeAll(async () => {
  store = await startStore([Seed])
  await store.app.get(Seed).run()
  admin = await signedIn(store.app, seedAccounts.admin)
})
afterAll(() => store.app.close())

/** The start of a PNG, which is what is read of it. */
function png(width = 3, height = 2) {
  const bytes = Buffer.alloc(40)
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}
const send = (client: Client, productId: string, content: Uint8Array = png(), alt = 'A shirt') => {
  const body = new FormData()
  body.set('alt', alt)
  body.set('photo', new File([new Uint8Array(content)], '../../me.png', { type: 'image/png' }))
  return client.request(`/api/products/${productId}/photos`, {
    method: 'POST',
    body,
    headers: { origin: url },
  })
}

test('an admin adds a photo, everybody sees it, and removing it removes the file', async () => {
  const product = await store.aProduct((await store.aCategory()).id)
  const response = await send(admin, product.id)
  expect(response.status).toBe(201)
  const photo = (await response.json()) as { id: string; url: string }
  expect(photo).toMatchObject({ url: `/api/photos/${photo.id}`, alt: 'A shirt', width: 3, height: 2 })

  const guest = new Client(store.app)
  const query = 'query($slug: String!) { product(slug: $slug) { photo { url alt width height } } }'
  expect((await guest.ask(query, { slug: product.slug })).data.product.photo).toMatchObject({
    url: photo.url,
  })
  const file = await guest.request(photo.url)
  expect(file.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await file.arrayBuffer())).toEqual(png())

  const removed = await admin.run('RemovePhoto', { id: photo.id })
  expect(removed.data.removePhoto.photos).toEqual([])
  expect((await guest.request(photo.url)).status).toBe(404)
})

test('a customer and a guest are refused', async () => {
  const product = await store.aProduct((await store.aCategory()).id)
  expect((await send(new Client(store.app), product.id)).status).toBe(401)
  expect((await send(await signedIn(store.app, seedAccounts.customer), product.id)).status).toBe(403)
})

test('what is no picture, too large, without a text or for no product is refused', async () => {
  const product = await store.aProduct((await store.aCategory()).id)
  const { status } = await send(admin, product.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))
  expect(status).toBe(422)
  expect((await send(admin, product.id, png(), ' ')).status).toBe(422)
  expect((await send(admin, product.id, Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(
    413,
  )
  expect((await send(admin, '00000000-0000-4000-8000-000000000000')).status).toBe(404)
  const body = new FormData()
  body.set('alt', 'No file')
  expect((await admin.request(`/api/products/${product.id}/photos`, { method: 'POST', body })).status).toBe(
    400,
  )
})

test('a product has 8 photos at most, also when they come at once', async () => {
  const product = await store.aProduct((await store.aCategory()).id)
  const answers = await Promise.all(Array.from({ length: 10 }, () => send(admin, product.id)))
  expect(answers.map(({ status }) => status).sort()).toEqual([...Array(8).fill(201), 409, 409])
  const { data } = await admin.run('AdminProduct', { id: product.id, edit: true })
  expect(data.admin.product.photos).toHaveLength(8)
})

test('the size of a JPEG is read from its frame', () => {
  // SOI, a segment of four bytes, a frame of 5 x 4 pixels.
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0, 4, 0, 5, 1, 0, 0, 0]
  expect(pictureOf(new Uint8Array(jpeg))).toEqual({ type: 'image/jpeg', width: 5, height: 4 })
  expect(pictureOf(new Uint8Array(jpeg.slice(0, 12)))).toBeUndefined()
  expect(pictureOf(png(0, 2))).toBeUndefined()
})
