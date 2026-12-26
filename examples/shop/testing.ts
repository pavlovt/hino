// The shop for a test: PostgreSQL in memory, no server and no network. Real tokens, so the tests go
// the way of a client. Each call is a new shop with an empty database.
import { randomUUID } from 'node:crypto'
import { type App, parseConfig } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import { factory } from 'hinojs/drizzle/factory'
import { memoryMail } from 'hinojs/mail'
import { memoryQueue } from 'hinojs/queue'
import { memoryStorage } from 'hinojs/storage'
import { createTestApp } from 'hinojs/testing'
import { AccountService } from './accounts/accounts.service.js'
import { options } from './app.js'
import { clientFor } from './client.js'
import { environment } from './config.js'
import { Database, migrations } from './database.js'
import { signedWebhook } from './payments/fake-provider.js'
import { PaymentProvider, type PaymentRequest } from './payments/provider.js'
import { products, users } from './schema.js'

const env = parseConfig(environment, { source: () => ({ NODE_ENV: 'test' }) })
const userFactory = factory(users, (n) => ({ email: `user${n}@example.com`, passwordHash: 'none' }))
const productFactory = factory(products, (n) => ({
  sku: `SKU-${n}`,
  name: `Tea ${n}`,
  price: 500,
  stock: 10,
}))

/** A provider that writes down what it was asked, and can be told to fail. */
export class TestPayments extends PaymentProvider {
  started: PaymentRequest[] = []
  /** The ids that were paid, though no webhook said so. */
  paid = new Set<string>()
  fail = false
  async start(payment: PaymentRequest) {
    if (this.fail) throw new Error('The provider does not answer')
    this.started.push(payment)
    return { url: `https://payments.example/pay/${payment.id}` }
  }
  async end({ id }: PaymentRequest) {
    if (this.fail) throw new Error('The provider does not answer')
    return this.paid.has(id) ? 'succeeded' : 'failed'
  }
}

export async function testShop() {
  const transport = memoryMail()
  const queue = memoryQueue()
  const payments = new TestPayments()
  const errors: string[] = []
  const app = await createTestApp({
    ...options({ env, queue, transport, files: memoryStorage(), providers: [] }),
    // What somebody has to look at is an error in the log, so a test can ask for it.
    logger: { debug() {}, info() {}, warn() {}, error: (message: string) => void errors.push(message) },
    overrides: [
      await memoryDatabase(Database, { migrations }),
      { provide: PaymentProvider, useValue: payments },
    ],
  })
  const { db } = app.get(Database)
  return {
    app,
    env,
    db,
    queue,
    payments,
    errors,
    sent: transport.sent,
    product: (values: Parameters<typeof productFactory.create>[1] = {}) => productFactory.create(db, values),
    /** A user with a client of their own. */
    async user(role: 'customer' | 'admin' = 'customer') {
      const user = await userFactory.create(db, { role })
      const token = await app.get(AccountService).tokenFor(user)
      return { ...user, headers: { authorization: `Bearer ${token}` }, client: clientOf(app, token) }
    },
    /** What the provider would send. */
    webhook: (type: string, { id, amount }: { id: string; amount: number }) =>
      app.request(
        '/webhooks/payments',
        signedWebhook(env.PAYMENT_WEBHOOK_SECRET, { type, data: { paymentId: id, amount, currency: 'EUR' } }),
      ),
  }
}

export const clientOf = (app: App, token?: string) =>
  clientFor(app, {
    baseUrl: 'http://shop.test',
    fetch: (url, init) => app.request(url, init),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })

/** A new key for one thing that a client wants done. */
export const once = () => ({ headers: { 'idempotency-key': randomUUID() } })
