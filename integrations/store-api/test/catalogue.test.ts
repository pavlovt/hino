import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { ProductArgs } from '../src/catalogue.js'
import { photos, products, reviews as reviewTable } from '../src/schema.js'
import { address, refusal, type Store, startStore } from './setup.js'

let store: Store
let top: string
let child: string
const args = (more: Partial<ProductArgs> = {}): ProductArgs => ({ first: 24, sort: 'NEWEST', ...more })
const slugs = (page: { items: { slug: string }[] }) => page.items.map(({ slug }) => slug)

beforeAll(async () => {
  store = await startStore()
  top = (await store.aCategory({ slug: 'clothes', name: 'Clothes', position: 1 })).id
  child = (await store.aCategory({ slug: 'shirts', name: 'Shirts', parentId: top })).id
  const tools = (await store.aCategory({ slug: 'tools', name: 'Tools', position: 2 })).id
  const at = (day: number) => new Date(Date.UTC(2026, 0, day))
  const linen = await store.aProduct(
    child,
    [
      [3000, 2],
      [2500, 0],
    ],
    {
      slug: 'linen',
      name: 'Linen shirt',
      description: '100% linen',
      createdAt: at(1),
    },
  )
  const wool = await store.aProduct(top, [[2500, 1]], { slug: 'wool', name: 'Wool coat', createdAt: at(2) })
  await store.aProduct(child, [[900, 0]], { slug: 'cotton', name: 'Cotton shirt', createdAt: at(2) })
  await store.aProduct(tools, [[2500, 9]], { slug: 'hammer', name: 'Hammer', createdAt: at(3) })
  await store.aProduct(tools, [[1, 1]], { slug: 'secret', name: 'Secret shirt', published: false })
  const [ada, ben, eve] = [
    await store.aCustomer('Ada'),
    await store.aCustomer('Ben'),
    await store.aCustomer('Eve'),
  ]
  const review = (productId: string, authorId: string, rating: number, day: number) => ({
    productId,
    authorId,
    rating,
    title: `${rating} stars`,
    createdAt: at(day),
  })
  await store.db
    .insert(reviewTable)
    .values([
      review(linen.id, ada, 5, 4),
      review(linen.id, ben, 4, 5),
      review(linen.id, eve, 4, 5),
      review(wool.id, ada, 3, 6),
    ])
  const photo = (productId: string, url: string) => ({ productId, url, alt: 'A', width: 1, height: 1 })
  await store.db.insert(photos).values([photo(linen.id, 'l1'), photo(linen.id, 'l2'), photo(wool.id, 'w1')])
})
afterAll(() => store.app.close())

test('a card has the sums of its variants and reviews', async () => {
  expect(await store.catalogue.product('linen')).toMatchObject({
    priceFrom: 2500,
    inStock: true,
    rating: 4.33,
    reviewCount: 3,
    badge: null,
  })
  expect(await store.catalogue.product('cotton')).toMatchObject({
    priceFrom: 900,
    inStock: false,
    rating: null,
    reviewCount: 0,
  })
  expect(await store.catalogue.product('secret')).toBeUndefined()
})

test('products are filtered', async () => {
  const find = async (filter: ProductArgs['filter']) =>
    slugs(await store.catalogue.products(args({ filter }))).sort()
  expect(await find(null)).toEqual(['cotton', 'hammer', 'linen', 'wool'])
  expect(await find({ text: 'SHIRT linen' })).toEqual(['linen'])
  expect(await find({ text: '100%' })).toEqual(['linen'])
  expect(await find({ text: '%' })).toEqual(['linen'])
  expect(await find({ minPrice: 1000, maxPrice: 2500, minRating: null })).toEqual(['hammer', 'linen', 'wool'])
  expect(await find({ minRating: 4 })).toEqual(['linen'])
  expect(await find({ inStock: true })).toEqual(['hammer', 'linen', 'wool'])
})

test.each([
  ['NEWEST', ['hammer', null, null, 'linen']],
  ['PRICE_UP', ['cotton', null, null, null]],
  ['PRICE_DOWN', [null, null, null, 'cotton']],
  ['RATING', ['linen', 'wool', null, null]],
] as const)('pages by %s show each product once, also where the values are equal', async (sort, expected) => {
  const whole = slugs(await store.catalogue.products(args({ sort })))
  for (const [i, slug] of expected.entries()) if (slug) expect(whole[i]).toBe(slug)
  for (const first of [1, 2, 3]) {
    const seen: string[] = []
    let after: string | null = null
    do {
      const page = await store.catalogue.products(args({ sort, first, after }))
      seen.push(...slugs(page))
      after = page.next
    } while (after)
    expect(seen).toEqual(whole)
  }
})

test('a cursor belongs to one order, and one made by hand is refused', async () => {
  const { next } = await store.catalogue.products(args({ sort: 'PRICE_UP', first: 1 }))
  expect(await refusal(store.catalogue.products(args({ sort: 'PRICE_DOWN', after: next })))).toEqual([
    400,
    undefined,
  ])
  const made = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  for (const after of ['', 'x', made(null), made(['PRICE_UP', 'a', 'b']), made(['PRICE_UP', 1, 'b'])]) {
    expect(await refusal(store.catalogue.products(args({ sort: 'PRICE_UP', after })))).toEqual([
      400,
      undefined,
    ])
  }
  expect(await refusal(store.catalogue.products(args({ first: -1 })))).toEqual([400, undefined])
})

test('the total is counted when it is asked for, also with first: 0', async () => {
  const page = await store.catalogue.products(args({ first: 0, filter: { inStock: true } }))
  expect(page).toMatchObject({ items: [], next: null })
  expect(await page.total()).toBe(3)
})

test('categories are a tree, and a category has the products under it', async () => {
  const tops = await store.catalogue.topCategories()
  expect(tops.map(({ slug }) => slug)).toEqual(['clothes', 'tools'])
  const ids = tops.map(({ id }) => id)
  expect((await store.catalogue.childrenOf(ids)).get(top)).toMatchObject([{ slug: 'shirts' }])
  expect(await store.catalogue.category('none')).toBeUndefined()

  const pages = await store.catalogue.productsOf([...ids, child], args({ sort: 'RATING', first: 2 }))
  const [clothes, tools, shirts] = [...pages.values()]
  expect(slugs(clothes!)).toEqual(['linen', 'wool'])
  expect(await clothes!.total()).toBe(3)
  expect(slugs(tools!)).toEqual(['hammer'])
  expect(slugs(shirts!)).toEqual(['linen', 'cotton'])
  const more = await store.catalogue.productsOf(
    [top],
    args({ sort: 'RATING', first: 2, after: clothes!.next }),
  )
  expect(slugs(more.get(top)!)).toEqual(['cotton'])
  expect(more.get(top)!.next).toBeNull()
  expect((await store.catalogue.productsOf([], args())).size).toBe(0)
})

test('many products get their photos and variants together', async () => {
  const { items } = await store.catalogue.products(args())
  const ids = items.map(({ id }) => id)
  const linen = items.find(({ slug }) => slug === 'linen')!
  expect((await store.catalogue.photosOf(ids)).get(linen.id)?.map(({ url }) => url)).toEqual(['l1', 'l2'])
  expect((await store.catalogue.variantsOf(ids)).get(linen.id)?.map(({ price }) => price)).toEqual([
    3000, 2500,
  ])
})

test('related products and suggestions leave out what is not published', async () => {
  const linen = (await store.catalogue.product('linen'))!
  expect((await store.catalogue.related(linen, 4)).map(({ slug }) => slug)).toEqual(['cotton'])
  const found = await store.catalogue.suggestions('shirt', 6)
  expect(found.map((each) => (each.kind === 'product' ? each.product.slug : each.category.slug))).toEqual([
    'shirts',
    'cotton',
    'linen',
  ])
  expect(await store.catalogue.suggestions('shirt', 1)).toHaveLength(1)
  expect(await store.catalogue.suggestions(' ', 6)).toEqual([])
})

test('reviews come the newest first, and their authors are read together', async () => {
  const linen = (await store.catalogue.product('linen'))!
  const one = await store.reviews.ofProduct(linen.id, { first: 2 })
  expect(one.items.map(({ rating }) => rating)).toEqual([4, 4])
  const two = await store.reviews.ofProduct(linen.id, { first: 2, after: one.next })
  expect(two).toMatchObject({ items: [{ rating: 5 }], next: null })
  expect(await one.total()).toBe(3)
  const best = await store.reviews.ofProduct(linen.id, { first: 5, minRating: 5 })
  expect(await best.total()).toBe(1)
  const authors = await store.reviews.reviewersByIds(
    [...one.items, ...two.items].map(({ authorId }) => authorId!),
  )
  expect(authors.map(({ name }) => name).sort()).toEqual(['Ada', 'Ben', 'Eve'])
  expect(Object.keys(authors[0]!).sort()).toEqual(['id', 'name'])
})

test('a review is for who has bought the product, once', async () => {
  const [ada, category] = [await store.aCustomer(), await store.aCategory()]
  const product = await store.aProduct(category.id)
  const review = () => store.reviews.add(ada, { productId: product.id, rating: 5, title: ' Good ' })
  expect(await refusal(review())).toEqual([403, 'NOT_BOUGHT'])
  const may = () => store.reviews.canAdd(ada, product.id)
  expect(await may()).toBe(false)
  await store.carts.add({ userId: ada }, product.variants[0]!.id, 1)
  await store.checkout.checkout(ada, { address, expectedTotal: 1000, paymentToken: 'pays' })
  expect(await refusal(review())).toEqual([403, 'NOT_BOUGHT'])
  expect(await may()).toBe(false)
  await store.provider.finish()
  expect(await may()).toBe(true)
  expect(await review()).toMatchObject({ title: 'Good', text: '', authorId: ada })
  expect(await refusal(review())).toEqual([409, 'REVIEWED_BEFORE'])
  expect(await may()).toBe(false)
  expect(await refusal(store.reviews.add(ada, { productId: '1', rating: 5, title: 'x' }))).toEqual([
    404,
    undefined,
  ])
  await store.db.update(products).set({ published: false }).where(eq(products.id, product.id))
  expect(await refusal(review())).toEqual([404, undefined])
})
