// What PostgreSQL in memory cannot show, because it has one connection: many requests at once, on
// two instances of the shop with their own pools, and one Redis.
// Needs servers: POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres REDIS_URL=redis://127.0.0.1:6379
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { type App, createApp, parseConfig } from 'hinojs'
import { memoryMail } from 'hinojs/mail'
import { bullmq } from 'hinojs/queue/bullmq'
import { memoryStorage } from 'hinojs/storage'
import { Redis } from 'ioredis'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { AccountService } from './accounts/accounts.service.js'
import { options } from './app.js'
import { environment } from './config.js'
import { Database, migrations } from './database.js'
import { AbandonedOrders } from './orders/abandoned.js'
import { OrderService } from './orders/orders.service.js'
import { signedWebhook } from './payments/fake-provider.js'
import { PaymentService } from './payments/payments.service.js'
import { PaymentProvider } from './payments/provider.js'
import { ProductService } from './products/products.service.js'
import { clientOf, once, TestPayments } from './testing.js'

const { POSTGRES_URL, REDIS_URL } = process.env

describe.skipIf(!POSTGRES_URL || !REDIS_URL)(
  'two shops on one PostgreSQL and one Redis',
  { timeout: 120_000 },
  () => {
    const name = `shop_${randomUUID().replaceAll('-', '')}`
    const url = new URL(POSTGRES_URL ?? 'postgres://localhost')
    url.pathname = `/${name}`
    // The shop gives a statement 10 seconds and a lock 5. On a slow disk thirty orders for one product wait
    // longer than that for each other's commits, and a 503 here would say nothing about the shop. What is
    // in the address wins over what `database.ts` sets.
    url.searchParams.set('statement_timeout', '60000')
    url.searchParams.set('lock_timeout', '60000')
    const env = parseConfig(environment, {
      source: () => ({ NODE_ENV: 'test', DATABASE_URL: url.href, REDIS_URL }),
    })
    const { sent, ...transport } = memoryMail()
    const payments = new TestPayments()
    const errors: string[] = []
    const shops: App[] = []
    let keys: Redis | undefined

    const administer = async (statement: string) => {
      const admin = new Client(POSTGRES_URL)
      await admin.connect()
      await admin.query(statement).finally(() => admin.end())
    }

    beforeAll(async () => {
      await administer(`create database ${name}`)
      const db = drizzle(url.href)
      await migrate(db, { migrationsFolder: migrations })
      await db.$client.end()
      keys = new Redis(REDIS_URL!)
      for (let n = 0; n < 2; n++) {
        shops.push(
          await createApp({
            ...options({
              env,
              // A prefix of this run, so that it meets no keys of another one.
              redis: new Redis(REDIS_URL!, { keyPrefix: `${name}:` }),
              queue: bullmq({ connection: { url: REDIS_URL! }, prefix: name }),
              transport,
              files: memoryStorage(),
              providers: [{ provide: PaymentProvider, useValue: payments }],
            }),
            accessLog: false,
            logger: {
              debug() {},
              info() {},
              warn() {},
              error: (message: string) => void errors.push(message),
            },
          }),
        )
      }
    }, 60_000)

    afterAll(async () => {
      for (const shop of shops) await shop.close()
      const left = (await keys?.keys(`${name}:*`)) ?? []
      if (left.length > 0) await keys?.del(...left)
      await keys?.quit()
      await administer(`drop database ${name} with (force)`)
    }, 60_000)

    /** A request goes to one shop and then the other, as a load balancer sends them. */
    let turn = 0
    const next = () => shops[turn++ % shops.length]!
    const stockOf = async (id: number) => (await shops[0]!.get(ProductService).getById(id)).stock
    const product = (stock: number) =>
      shops[0]!.get(ProductService).insert({ sku: randomUUID(), name: 'Tea', price: 500, stock })

    async function customer() {
      const accounts = shops[0]!.get(AccountService)
      const user = await accounts.register(`${randomUUID()}@example.com`, 'a long password', 'customer')
      const token = await accounts.tokenFor(user)
      return { ...user, client: () => clientOf(next(), token), authorization: `Bearer ${token}` }
    }
    const order = (userId: string, productId: number, quantity = 1) =>
      shops[0]!.get(OrderService).place(userId, [{ productId, quantity }])

    const post = (path: string, authorization: string, key: string, body?: unknown) =>
      next().request(path, {
        method: 'POST',
        headers: {
          authorization,
          'idempotency-key': key,
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
    const webhook = (type: string, { id, amount }: { id: string; amount: number }) =>
      next().request(
        '/webhooks/payments',
        signedWebhook(env.PAYMENT_WEBHOOK_SECRET, { type, data: { paymentId: id, amount, currency: 'EUR' } }),
      )
    /** The provider sends again what is not answered with a 2xx. */
    async function deliver(type: string, payment: { id: string; amount: number }) {
      for (let tries = 0; tries < 20; tries++) if ((await webhook(type, payment)).ok) return
      throw new Error('The shop does not take the event')
    }
    const count = (answers: Response[]) => {
      const by: Record<number, number> = {}
      for (const { status } of answers) by[status] = (by[status] ?? 0) + 1
      return by
    }
    const many = <T>(times: number, run: (n: number) => T | Promise<T>) =>
      Promise.all(Array.from({ length: times }, (_, n) => run(n)))
    const mailsTo = (email: string) => sent.filter(({ to }) => to.some(({ address }) => address === email))

    test('50 orders at once for 10 pieces: 10 are sold, and 40 are told so', async () => {
      const [ada, tea] = [await customer(), await product(10)]
      const answers = await many(50, () =>
        post('/orders', ada.authorization, randomUUID(), { items: [{ productId: tea.id, quantity: 1 }] }),
      )
      const { 201: sold = 0, 409: refused = 0, 503: busy = 0 } = count(answers)
      expect(sold + refused + busy).toBe(50)
      // On a slow machine one may wait for the lock longer than `lock_timeout`, and is not told "sold out".
      expect(sold).toBe(busy === 0 ? 10 : 10 - (await stockOf(tea.id)))
      expect(await stockOf(tea.id)).toBe(10 - sold)
      expect(await shops[0]!.get(OrderService).findMany({ where: { userId: ada.id } })).toHaveLength(sold)
    })

    test('orders with the same products in another sequence do not wait for each other', async () => {
      const [ada, a, b] = [await customer(), await product(100), await product(100)]
      const items = [a, b].map(({ id }) => ({ productId: id, quantity: 1 }))
      const answers = await many(30, (n) =>
        post('/orders', ada.authorization, randomUUID(), { items: n % 2 ? items : items.toReversed() }),
      )
      expect(count(answers)).toEqual({ 201: 30 })
      expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([70, 70])
    })

    test('one payment sent 20 times at once is one payment, with one key and with 20', async () => {
      const [ada, tea] = [await customer(), await product(10)]
      for (const keyOf of [() => 'the-same', () => randomUUID()]) {
        const { id } = await order(ada.id, tea.id)
        const path = `/orders/${id}/payments`
        const answers = await many(20, () => post(path, ada.authorization, `${id}-${keyOf()}`))
        const good = answers.filter(({ ok }) => ok)
        expect(good.length).toBeGreaterThan(0)
        // With one key, a repeat that comes while the first still runs is told to come later. On a slow
        // machine the last of 20 may wait for the lock longer than `lock_timeout`: a 503, and nothing done.
        for (const { status } of answers) expect([201, 409, 503]).toContain(status)
        const ids = new Set(await Promise.all(good.map(async (r) => ((await r.json()) as { id: string }).id)))
        expect(ids.size).toBe(1)
        expect(await shops[0]!.get(PaymentService).findMany({ where: { orderId: id } })).toHaveLength(1)
      }
    })

    test('an event twice at once, and a late "failed": paid once, one mail', async () => {
      const [ada, tea] = [await customer(), await product(10)]
      const { id } = await order(ada.id, tea.id)
      const payment = await shops[0]!.get(PaymentService).start(id)
      const answers = await many(10, () => webhook('payment.succeeded', payment))
      for (const { status } of answers) expect([204, 503]).toContain(status)
      await deliver('payment.succeeded', payment)
      await deliver('payment.failed', payment)
      expect(await shops[0]!.get(OrderService).getById(id)).toMatchObject({ status: 'paid' })
      expect(await shops[0]!.get(PaymentService).getById(payment.id)).toMatchObject({ status: 'succeeded' })

      // The other way round: "failed" first, and the money after all.
      const second = await order(ada.id, tea.id)
      const again = await shops[0]!.get(PaymentService).start(second.id)
      await deliver('payment.failed', again)
      await deliver('payment.succeeded', again)
      expect(await shops[0]!.get(OrderService).getById(second.id)).toMatchObject({ status: 'paid' })

      await vi.waitFor(() => expect(mailsTo(ada.email)).toHaveLength(2), { timeout: 20_000 })
      expect(errors.filter((message) => !message.includes('busy'))).toEqual([])
    })

    test('cancel against pay: one of them wins, and the stock agrees', async () => {
      const [ada, tea] = [await customer(), await product(20)]
      const orders = await many(20, () => order(ada.id, tea.id))
      expect(await stockOf(tea.id)).toBe(0)
      const outcomes = await Promise.all(
        orders.map(async ({ id }) => {
          const [cancelled, paid] = await Promise.all([
            ada
              .client()
              .orders.cancel({ params: { id } })
              .then(
                () => true,
                () => false,
              ),
            ada
              .client()
              .orders.list()
              .then(() =>
                post(`/orders/${id}/payments`, ada.authorization, once().headers['idempotency-key']),
              )
              .then(({ ok }) => ok),
          ])
          return { cancelled, paid }
        }),
      )
      for (const { cancelled, paid } of outcomes) expect(cancelled && paid).toBe(false)
      expect(outcomes.some(({ cancelled, paid }) => cancelled || paid)).toBe(true)
      expect(await stockOf(tea.id)).toBe(outcomes.filter(({ cancelled }) => cancelled).length)
    })

    test('a product that was read just before a change is not kept after it, on both shops', async () => {
      for (const changer of shops) {
        const tea = await product(5)
        const reader = shops[0]!.get(ProductService)
        const { stock } = await reader.getById(tea.id)
        let read!: () => void
        let go!: () => void
        const hasRead = new Promise<void>((resolve) => (read = resolve))
        const mayStore = new Promise<void>((resolve) => (go = resolve))
        const original = reader.getById.bind(reader)
        const paused = vi.spyOn(reader, 'getById').mockImplementationOnce(async (...args) => {
          const row = await original(...args)
          read()
          await mayStore
          return row
        })
        const early = reader.show(tea.id)
        await hasRead
        await changer.get(ProductService).restock(tea.id, 1)
        go()
        expect((await early).stock).toBe(stock) // It asked before the change.
        paused.mockRestore()
        for (const shop of shops) {
          expect((await shop.get(ProductService).show(tea.id)).stock).toBe(stock + 1)
        }
      }
    })

    test('each mail once, and the job for abandoned orders gives the stock back once', async () => {
      const [ada, tea] = [await customer(), await product(30)]
      const paid = await many(20, () => order(ada.id, tea.id))
      await Promise.all(
        paid.map(async ({ id }) => deliver('payment.succeeded', await next().get(PaymentService).start(id))),
      )
      await vi.waitFor(() => expect(mailsTo(ada.email)).toHaveLength(20), { timeout: 30_000 })

      const old = await many(10, () => order(ada.id, tea.id))
      expect(await stockOf(tea.id)).toBe(0)
      const { $client } = shops[0]!.get(Database).db as unknown as { $client: Client }
      await $client.query(`update orders set created_at = now() - interval '2 hours' where id = any($1)`, [
        old.map(({ id }) => id),
      ])
      await Promise.all(shops.map((shop) => shop.get(AbandonedOrders).cancel()))
      expect(await stockOf(tea.id)).toBe(10)

      // Time for a second mail, if there were one.
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      expect(new Set(mailsTo(ada.email).map(({ subject }) => subject)).size).toBe(20)
      expect(mailsTo(ada.email)).toHaveLength(20)
      expect(errors.filter((message) => !message.includes('busy'))).toEqual([])
    })
  },
)
