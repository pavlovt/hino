// The typed client, for a front end in the same repository, a script or a test. See docs/client.md
// for a front end that is built apart: it takes the types from here and the manifest as a file.
import type { App } from 'hinojs'
import { type ClientOptions, createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { AccountController } from './accounts/accounts.controller.js'
import { OrderController } from './orders/orders.controller.js'
import { PaymentController } from './payments/payments.controller.js'
import { ProductController } from './products/products.controller.js'

export const api = {
  accounts: AccountController,
  products: ProductController,
  orders: OrderController,
  payments: PaymentController,
}

export const clientFor = (app: App, options: ClientOptions) =>
  createClient<typeof api>(createClientManifest(app, api), options)
