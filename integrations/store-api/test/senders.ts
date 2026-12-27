// Who sends each operation on the seeded store, and what stands in the samples for something of the database.
import { asc, eq } from 'drizzle-orm'
import { expect } from 'vitest'
import { samples } from '../scripts/samples.js'
import { CatalogueService } from '../src/catalogue.js'
import { cartLines, carts, orders, photos, products, user, variants } from '../src/schema.js'
import { Seed, seedAccounts } from '../src/seed.js'
import { Client, signedIn } from './client.js'
import { type Store, startStore } from './setup.js'

type Values = Record<string, unknown>
type Sample = Record<string, any>

interface Seeded {
  store: Store
  guest: Client
  ada: Client
  admin: Client
}

function sendersOf({ store, guest, ada, admin }: Seeded) {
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

  const senders: Record<string, [who: () => Client, change?: (sample: Sample) => Values | Promise<Values>]> =
    {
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
      Checkout: [
        () => ada,
        async ({ input }) => ({ input: { ...input, expectedTotal: await totalOf(ada) } }),
      ],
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
      RemovePhoto: [
        () => admin,
        async () => ({ id: (await store.db.select().from(photos).limit(1))[0]!.id }),
      ],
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

  return { senders, linen }
}

/** Every query and mutation, in the order in which they work on one store. */
export const names = Object.keys(sendersOf({} as Seeded).senders)

export async function seededStore() {
  const store = await startStore([Seed])
  await store.app.get(Seed).run()
  const guest = new Client(store.app)
  const ada = await signedIn(store.app, seedAccounts.customer)
  const admin = await signedIn(store.app, seedAccounts.admin)
  const { senders, linen } = sendersOf({ store, guest, ada, admin })

  /** The variables of an operation: its sample, with what the database has in place of the ids. */
  const variablesOf = async (name: string): Promise<Values> => {
    const sample = samples[name] ?? {}
    return { ...sample, ...(await senders[name]?.[1]?.(sample)) }
  }
  return { ...store, guest, ada, admin, senders, variablesOf, linen }
}
export type SeededStore = Awaited<ReturnType<typeof seededStore>>
