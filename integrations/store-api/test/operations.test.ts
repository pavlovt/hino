// Every operation of the pages, on the seeded store, with the variables of `scripts/samples.ts`.
import { readdirSync } from 'node:fs'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { samples } from '../scripts/samples.js'
import { CatalogueService } from '../src/catalogue.js'
import { cartLines, carts, orders, photos, products, user, variants } from '../src/schema.js'
import { Seed, seedAccounts } from '../src/seed.js'
import { Client, operation, signedIn } from './client.js'
import { type Store, startStore } from './setup.js'

let store: Store
let guest: Client
let ada: Client
let admin: Client
beforeAll(async () => {
  store = await startStore([Seed])
  await store.app.get(Seed).run()
  guest = new Client(store.app)
  ada = await signedIn(store.app, seedAccounts.customer)
  admin = await signedIn(store.app, seedAccounts.admin)
})
afterAll(() => store.app.close())

const orderIn = async (status: 'PENDING' | 'PAID') => {
  const [order] = await store.db
    .select()
    .from(orders)
    .where(eq(orders.status, status))
    .orderBy(orders.placedAt)
  return order!.id
}
const linen = async () => {
  const product = (await store.app.get(CatalogueService).product('linen-shirt'))!
  const rows = await store.db
    .select()
    .from(variants)
    .where(eq(variants.productId, product.id))
    .orderBy(asc(variants.added))
  return { id: product.id, variants: rows, inStock: rows.find(({ stock }) => stock > 2)! }
}
const totalOf = async (client: Client) => (await client.run('CartDetails')).data.cart.total as number

type Values = Record<string, unknown>
type Sample = Record<string, any>
/** Who sends each operation, and what stands in the sample for something of the database. */
const senders: Record<string, [who: () => Client, change?: (sample: Sample) => Values | Promise<Values>]> = {
  Layout: [() => ada],
  Home: [() => guest],
  Catalogue: [() => guest],
  Suggestions: [() => guest],
  ProductDetails: [() => ada],
  ProductReviews: [
    () => guest,
    async () => {
      const first = await guest.run('ProductReviews', { slug: 'linen-shirt', first: 1 })
      return { after: first.data.product.reviews.next }
    },
  ],
  CartDetails: [() => ada],
  CheckoutDetails: [() => ada],
  Orders: [() => ada],
  OrderDetails: [() => ada, async () => ({ id: await orderIn('PAID') })],
  OrderState: [() => ada, async () => ({ id: await orderIn('PAID') })],
  AdminProducts: [() => admin],
  AdminProduct: [() => admin, async () => ({ id: (await linen()).id })],
  AdminOrders: [() => admin],
  AdminOrder: [() => admin, async () => ({ id: await orderIn('PAID') })],
  AddToCart: [() => ada, async () => ({ variantId: (await linen()).inStock.id })],
  ChangeCart: [
    () => ada,
    async ({ changes }) => {
      const lines = await store.db
        .select({ id: cartLines.id })
        .from(cartLines)
        .innerJoin(carts, eq(carts.id, cartLines.cartId))
        .innerJoin(user, eq(user.id, carts.userId))
        .where(eq(user.email, seedAccounts.customer.email))
        .orderBy(asc(cartLines.added))
      return { changes: changes.map((each: Sample, i: number) => ({ ...each, lineId: lines[i]!.id })) }
    },
  ],
  ApplyVoucher: [() => ada],
  Checkout: [() => ada, async ({ input }) => ({ input: { ...input, expectedTotal: await totalOf(ada) } })],
  PayOrder: [() => ada, async () => ({ id: await orderIn('PENDING') })],
  CancelOrder: [
    () => ada,
    async () => {
      // The payment of the order before is open. Now it has failed, so the order can be cancelled.
      const { data } = await ada.run('AddToCart', { variantId: (await linen()).inStock.id })
      expect(data.addToCart).toBeTruthy()
      const input = {
        ...(samples.Checkout!.input as object),
        expectedTotal: await totalOf(ada),
        paymentToken: 'refused',
      }
      const { data: placed } = await ada.run('Checkout', { input })
      return { id: placed.checkout.order.id }
    },
  ],
  AddReview: [
    () => ada,
    async ({ input }) => {
      const { data } = await ada.ask(
        '{ viewer { orders(status: PAID) { items { items { product { id } } } } } }',
      )
      return { input: { ...input, productId: data.viewer.orders.items[0].items[0].product.id } }
    },
  ],
  CreateProduct: [
    () => admin,
    async ({ input }) => {
      const [product] = await store.db.select().from(products).limit(1)
      return { input: { ...input, categoryId: product!.categoryId } }
    },
  ],
  SaveProduct: [
    () => admin,
    async (sample) => {
      const { id, variants } = await linen()
      return { id, variants: sample.variants.map((each: Sample) => ({ ...each, id: variants[0]!.id })) }
    },
  ],
  RemovePhoto: [() => admin, async () => ({ id: (await store.db.select().from(photos).limit(1))[0]!.id })],
  ChangeStock: [
    () => admin,
    async ({ changes }) => {
      const { inStock } = await linen()
      return { changes: changes.map((each: Sample) => ({ ...each, variantId: inStock.id })) }
    },
  ],
  ShipOrder: [() => admin, async () => ({ id: await orderIn('PAID') })],
  SignUp: [() => new Client(store.app)],
  SignIn: [() => new Client(store.app)],
  SignOut: [() => admin],
}

const isSubscription = (name: string) => /^subscription /m.test(operation(name))

test('each operation has a sender here', () => {
  const files = readdirSync(new URL('../operations/', import.meta.url)).map((file) =>
    file.replace('.graphql', ''),
  )
  expect(files.filter((name) => !isSubscription(name)).sort()).toEqual(Object.keys(senders).sort())
})

test.each(Object.keys(senders))('%s', async (name) => {
  const [who, change] = senders[name]!
  const sample = samples[name] ?? {}
  const answer = await who().run(name, { ...sample, ...(await change?.(sample)) })
  expect(answer).not.toHaveProperty('errors')
  expect(answer.status).toBe(200)
  // A field at the start that is null has found nothing, so the operation would have shown nothing.
  for (const [field, value] of Object.entries(answer.data)) expect(value, field).not.toBeNull()
})

/** The queries of the database while `work` runs. */
async function queriesOf(work: () => Promise<unknown>) {
  // `memoryDatabase()` takes no logger, so the driver is watched: see FOUND.md, "Counting queries".
  const spy = vi.spyOn(
    (store.db as unknown as { $client: { query(text: string): unknown } }).$client,
    'query',
  )
  try {
    await work()
    return spy.mock.calls.map(([text]) => text)
  } finally {
    spy.mockRestore()
  }
}

// They need 5 and 8. One more is allowed, since what is collected depends a little on the time.
test.each([
  ['Home', {}, { perCategory: 1 }, 6],
  ['ProductDetails', { slug: 'linen-shirt' }, { slug: 'linen-shirt', reviews: 1 }, 9],
])('%s makes no query for each row of a list', async (name, large, small, most) => {
  const long = await queriesOf(() => guest.run(name, large))
  const short = await queriesOf(() => guest.run(name, small))
  expect(long.length).toBeGreaterThan(0)
  expect(long.length).toBeLessThanOrEqual(most)
  expect(short.length).toBeLessThanOrEqual(long.length)
})
