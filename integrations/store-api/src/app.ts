/** The back end of the store, without its GraphQL endpoint: that comes with the resolvers. */
import { type AppOptions, inject } from 'hinojs'
import { betterAuthPlugin } from 'hinojs/better-auth'
import { AccountService } from './account.js'
import { AdminService } from './admin.js'
import { makeAuth } from './auth.js'
import { CartService } from './cart.js'
import { CatalogueService } from './catalogue.js'
import { CheckoutService } from './checkout.js'
import { Env } from './config.js'
import { Database, LocalMigrations } from './database.js'
import { mapDatabaseErrors } from './errors.js'
import { OrderService } from './orders.js'
import { FakePayments, PaymentProvider } from './payments.js'
import { ReviewService } from './reviews.js'

/** Without what a test replaces: `LocalMigrations` is for the database on the disk. */
export const services = [
  AccountService,
  AdminService,
  CartService,
  CatalogueService,
  CheckoutService,
  OrderService,
  ReviewService,
  FakePayments,
  { provide: PaymentProvider, useExisting: FakePayments },
]

export const options = {
  providers: [LocalMigrations, ...services],
  plugins: [
    betterAuthPlugin({
      auth: () => {
        const env = inject(Env)
        return makeAuth(inject(Database).db, { secret: env.BETTER_AUTH_SECRET, url: env.APP_URL })
      },
      bodyLimit: 100_000,
    }),
  ],
  mapError: mapDatabaseErrors,
} satisfies AppOptions
