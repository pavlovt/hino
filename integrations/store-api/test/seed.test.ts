import { afterAll, beforeAll, expect, test } from 'vitest'
import { listSizes } from '../src/list-sizes.js'
import { Seed, seedAccounts } from '../src/seed.js'
import { type Store, startStore } from './setup.js'

let store: Store
beforeAll(async () => {
  store = await startStore([Seed])
  expect(await store.app.get(Seed).run()).toBe(true)
})
afterAll(() => store.app.close())

/** The catalogue as text, without the ids. */
async function shown({ catalogue }: Store) {
  const { items } = await catalogue.products({ first: 100, sort: 'PRICE_UP' })
  return items
    .map(({ slug, priceFrom, rating, reviewCount }) => [slug, priceFrom, rating, reviewCount].join())
    .sort()
}

test('each page of the catalogue has something to show, and no list is longer than its cost says', async () => {
  const { catalogue, reviews } = store
  const tops = await catalogue.topCategories()
  const children = [...(await catalogue.childrenOf(tops.map(({ id }) => id))).values()].flat()
  expect(tops.length + children.length).toBe(8)
  const pages = await catalogue.productsOf(
    [...tops, ...children].map(({ id }) => id),
    { first: 4, sort: 'RATING' },
  )
  for (const page of pages.values()) expect(page.items).toHaveLength(4)

  const all = await catalogue.products({ first: 100, sort: 'NEWEST' })
  expect(all.items).toHaveLength(58)
  expect(all.items.some(({ inStock }) => !inStock)).toBe(true)
  expect(all.items.some(({ rating }) => rating === null)).toBe(true)
  const ids = all.items.map(({ id }) => id)
  for (const list of (await catalogue.variantsOf(ids)).values()) {
    expect(list.length).toBeLessThanOrEqual(listSizes['Product.variants'].size)
  }
  for (const list of (await catalogue.photosOf(ids)).values()) {
    expect(list.length).toBeLessThanOrEqual(listSizes['Product.photos'].size)
  }
  const most = all.items.reduce((a, b) => (a.reviewCount > b.reviewCount ? a : b))
  expect((await reviews.ofProduct(most.id, { first: 5 })).next).not.toBeNull()
})

test('the customer has an order in each state and a cart, and the admin is one', async () => {
  const visitor = { headers: new Headers() }
  const ada = seedAccounts.customer
  const { viewer, cart } = await store.account.signIn(ada.email, ada.password, visitor)
  expect(cart).toMatchObject({ itemCount: 2 })
  const { items } = await store.orders.ofCustomer(viewer.id, { first: 10 })
  expect(new Set(items.map(({ status }) => status))).toEqual(
    new Set(['PENDING', 'PAID', 'SHIPPED', 'CANCELLED']),
  )
  const grace = seedAccounts.admin
  expect((await store.account.signIn(grace.email, grace.password, visitor)).viewer.role).toBe('ADMIN')
})

test('a second run writes nothing, and another store gets the same rows', async () => {
  expect(await store.app.get(Seed).run()).toBe(false)
  const other = await startStore([Seed])
  await other.app.get(Seed).run()
  expect(await shown(other)).toEqual(await shown(store))
  await other.app.close()
})
