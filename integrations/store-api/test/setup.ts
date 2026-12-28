// The store's services on PostgreSQL in memory, and a few rows to work with.
import { type AppOptions, HttpException, parseConfig } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import { memoryMail } from 'hinojs/mail'
import { memoryStorage } from 'hinojs/storage'
import { createTestApp } from 'hinojs/testing'
import { AccountService } from '../src/account.js'
import { AdminService } from '../src/admin.js'
import { storeOptions } from '../src/app.js'
import { CartService } from '../src/cart.js'
import { CatalogueService } from '../src/catalogue.js'
import { CheckoutService } from '../src/checkout.js'
import { settings } from '../src/config.js'
import { Database } from '../src/database.js'
import { mapDatabaseErrors } from '../src/errors.js'
import { OrderService } from '../src/orders.js'
import { type Outcome, PaymentProvider, PaymentRefused } from '../src/payments.js'
import { ReviewService } from '../src/reviews.js'
import { categories, products, user, variants } from '../src/schema.js'

/** The tokens of the faked provider, but it says how a payment ended only when the test asks for it. */
export class ProviderByHand extends PaymentProvider {
  private waiting: (() => Promise<void>)[] = []

  async start(_payment: { id: string }, token: string, settled: (outcome: Outcome) => Promise<void>) {
    if (token === 'breaks') throw new Error('No answer from the provider')
    if (token !== 'pays' && token !== 'fails') throw new PaymentRefused()
    this.waiting.push(() => settled(token === 'pays' ? 'SUCCEEDED' : 'FAILED'))
  }

  async finish() {
    for (const settle of this.waiting.splice(0)) await settle()
  }
}

export const url = 'http://localhost:3000'

export async function startStore(
  more: NonNullable<AppOptions['providers']> = [],
  variables: Record<string, string> = {},
) {
  const provider = new ProviderByHand()
  const mails = memoryMail()
  const env = parseConfig(settings, {
    source: { BETTER_AUTH_SECRET: 'for-tests-only-0123456789abcdefgh', APP_URL: url, ...variables },
  })
  const options = storeOptions({ env, files: memoryStorage(), mails })
  /** The queries of the database, but not those of the migrations. A test empties it to count. */
  const queries: string[] = []
  const app = await createTestApp({
    ...options,
    providers: [...options.providers, ...more],
    overrides: [
      await memoryDatabase(Database, {
        migrations: 'migrations',
        logger: { logQuery: (query) => queries.push(query) },
      }),
      { provide: PaymentProvider, useValue: provider },
    ],
  })
  const { db } = app.get(Database)
  let n = 0

  return {
    app,
    db,
    queries,
    provider,
    mails,
    account: app.get(AccountService),
    admin: app.get(AdminService),
    carts: app.get(CartService),
    catalogue: app.get(CatalogueService),
    checkout: app.get(CheckoutService),
    orders: app.get(OrderService),
    reviews: app.get(ReviewService),

    async aCustomer(name = 'Ada') {
      const id = `user-${++n}`
      await db.insert(user).values({ id, name, email: `${id}@example.com` })
      return id
    },
    async aCategory(values: Partial<typeof categories.$inferInsert> = {}) {
      const slug = `category-${++n}`
      const [row] = await db
        .insert(categories)
        .values({ slug, name: slug, ...values })
        .returning()
      return row!
    },
    /** A published product with one variant for each `[price, stock]`. */
    async aProduct(
      categoryId: string,
      sold: [price: number, stock: number][] = [[1000, 5]],
      values: Partial<typeof products.$inferInsert> = {},
    ) {
      const slug = `product-${++n}`
      const [product] = await db
        .insert(products)
        .values({ slug, name: slug, published: true, categoryId, ...values })
        .returning()
      const rows = await db
        .insert(variants)
        .values(
          sold.map(([price, stock], i) => ({ productId: product!.id, sku: `${slug}-${i}`, price, stock })),
        )
        .returning()
      return { ...product!, variants: rows }
    },
  }
}
export type Store = Awaited<ReturnType<typeof startStore>>

/** `[status, reason]` of what the client would be told, or 'no error'. An error of the database is mapped as in the app. */
export const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: unknown) => {
      const told = error instanceof HttpException ? error : mapDatabaseErrors(error, undefined as never)
      if (!(told instanceof HttpException)) throw error
      return [told.status, told.extensions.reason]
    },
  )

/** The paths of the issues of a form. */
export const issues = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: unknown) => {
      if (!(error instanceof HttpException) || error.status !== 422) throw error
      return (error.extensions.issues as { path: string }[]).map(({ path }) => path)
    },
  )

export const address = {
  name: 'Ada Byron',
  street: 'Vitosha 1',
  postcode: '1000',
  city: 'Sofia',
  country: 'BG',
}
