import { afterAll, beforeAll, expect, test } from 'vitest'
import { photos } from '../src/schema.js'
import { issues, refusal, type Store, startStore } from './setup.js'

let store: Store
let categoryId: string
beforeAll(async () => {
  store = await startStore()
  categoryId = (await store.aCategory()).id
})
afterAll(() => store.app.close())

const variant = (sku: string) => ({ sku, price: 4580, options: [{ name: 'Size', value: sku }] })
const variantsOf = async (id: string) => (await store.catalogue.variantsOf([id])).get(id)!

test('a product is made, changed and published', async () => {
  const input = {
    name: 'Linen shirt',
    slug: 'linen-shirt',
    categoryId,
    variants: [variant('S'), variant('M')],
  }
  const product = await store.admin.createProduct(input)
  expect(product).toMatchObject({
    published: false,
    badge: null,
    description: '',
    priceFrom: 4580,
    inStock: false,
  })
  expect(await store.catalogue.product('linen-shirt')).toBeUndefined()

  expect(await refusal(store.admin.createProduct({ ...input, variants: [variant('L')] }))).toEqual([
    409,
    'SLUG_TAKEN',
  ])
  expect(await refusal(store.admin.createProduct({ ...input, slug: 'other' }))).toEqual([409, 'SKU_TAKEN'])
  expect(
    await issues(store.admin.createProduct({ ...input, slug: 'Not good', categoryId: '1', variants: [] })),
  ).toEqual(['input.slug', 'input.variants'])
  expect(await issues(store.admin.createProduct({ ...input, categoryId: '1' }))).toEqual(['input.categoryId'])

  await store.admin.updateProduct(product.id, { badge: 'New', published: true })
  expect(await store.catalogue.product('linen-shirt')).toMatchObject({ badge: 'New', name: 'Linen shirt' })
  expect(await store.admin.updateProduct(product.id, { badge: null })).toMatchObject({
    badge: null,
    published: true,
  })
  expect(await issues(store.admin.updateProduct(product.id, { name: null as never }))).toEqual([
    'changes.name',
  ])
  expect(await refusal(store.admin.updateProduct('1', { name: 'x' }))).toEqual([404, undefined])
  await store.admin.createProduct({ ...input, slug: 'second', variants: [variant('X')] })
  expect(await refusal(store.admin.updateProduct(product.id, { slug: 'second' }))).toEqual([
    409,
    'SLUG_TAKEN',
  ])
})

test('variants are changed and added, and those that are not named stay', async () => {
  const product = await store.aProduct(categoryId, [
    [100, 1],
    [200, 1],
  ])
  const [first, second] = product.variants
  await store.admin.saveVariants(product.id, [{ id: first!.id, sku: 'A-1', price: 150 }, variant('A-2')])
  expect(await variantsOf(product.id)).toMatchObject([
    { id: first!.id, sku: 'A-1', price: 150, stock: 1 },
    { id: second!.id, price: 200 },
    { sku: 'A-2', stock: 0 },
  ])
  // Nothing is changed when one is wrong.
  const other = await store.aProduct(categoryId)
  const wrong = [
    { id: first!.id, sku: 'A-9', price: 1 },
    { id: other.variants[0]!.id, sku: 'B', price: 1 },
  ]
  expect(await refusal(store.admin.saveVariants(product.id, wrong))).toEqual([404, undefined])
  expect((await variantsOf(product.id))[0]).toMatchObject({ sku: 'A-1' })
  const many = Array.from({ length: 18 }, (_, i) => variant(`many-${i}`))
  expect(await issues(store.admin.saveVariants(product.id, many))).toEqual(['variants'])
  expect(await refusal(store.admin.saveVariants(product.id, [variant('A-1')]))).toEqual([409, 'SKU_TAKEN'])
})

test('all changes of the stock are made or none', async () => {
  const { variants } = await store.aProduct(categoryId, [
    [1, 5],
    [1, 2],
  ])
  const [a, b] = variants.map(({ id }) => id) as [string, string]
  const change = (...changes: [string, number][]) =>
    store.admin.changeStock(changes.map(([variantId, by]) => ({ variantId, by })))
  const stocks = async () => (await variantsOf(variants[0]!.productId)).map(({ stock }) => stock)

  expect(await refusal(change([a, 10], [b, -3]))).toEqual([409, 'NOT_ENOUGH'])
  expect(await refusal(change([a, 10], ['00000000-0000-4000-8000-000000000000', 1]))).toEqual([
    404,
    undefined,
  ])
  expect(await stocks()).toEqual([5, 2])
  // In the order of the changes, and two of one variant are added up.
  expect(await change([b, -3], [a, 1], [b, 2])).toMatchObject([
    { id: b, stock: 1 },
    { id: a, stock: 6 },
    { id: b },
  ])
  expect(await stocks()).toEqual([6, 1])
  expect(await issues(change(...Array.from({ length: 51 }, () => [a, 1] as [string, number])))).toEqual([
    'changes',
  ])
})

test('the list of an admin: the least stock first, by text and by stock', async () => {
  const names = ['Zeta one', 'Zeta two', 'Zeta three']
  for (const [i, name] of names.entries()) {
    await store.aProduct(
      categoryId,
      [
        [1, i],
        [1, 1],
      ],
      { name, published: i > 0 },
    )
  }
  const list = async (args: object) => {
    const page = await store.admin.products({ first: 20, text: 'zeta', ...args })
    return { names: page.items.map(({ name }) => name), next: page.next, total: await page.total() }
  }
  expect(await list({})).toEqual({ names, next: null, total: 3 })
  expect(await list({ published: true })).toMatchObject({ names: names.slice(1) })
  expect(await list({ maxStock: 1 })).toMatchObject({ names: ['Zeta one'], total: 1 })
  const { next } = await list({ first: 2 })
  expect(await list({ first: 2, after: next })).toEqual({ names: ['Zeta three'], next: null, total: 3 })
})

test('a photo is removed', async () => {
  const product = await store.aProduct(categoryId)
  const [photo] = await store.db
    .insert(photos)
    .values({ productId: product.id, url: 'a', alt: 'A', width: 1, height: 1 })
    .returning()
  expect(await store.admin.removePhoto(photo!.id)).toMatchObject({ id: product.id })
  expect((await store.catalogue.photosOf([product.id])).size).toBe(0)
  expect(await refusal(store.admin.removePhoto(photo!.id))).toEqual([404, undefined])
})
