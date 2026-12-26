// The whole way of an order, and who may see what. The tests of one domain are in its folder.
import { parseConfig } from 'hinojs'
import { Outbox } from 'hinojs/outbox'
import { runCommand } from 'hinojs/tasks'
import { expect, test, vi } from 'vitest'
import { type Claims, permits } from './access.js'
import { fromEnvironment } from './adapters.js'
import { commands } from './commands.js'
import { environment } from './config.js'
import { clientOf, once, testShop } from './testing.js'

test('from the registration to the mail that says it is paid', async () => {
  const shop = await testShop()
  const tea = await shop.product({ price: 850, stock: 5 })
  const guest = clientOf(shop.app)
  const account = { email: 'Ada@Example.com', password: 'a long password' }
  await guest.accounts.register({ body: account })
  const { token } = await guest.accounts.signIn({ body: account })
  const ada = clientOf(shop.app, token)

  const order = await ada.orders.place({ body: { items: [{ productId: tea.id, quantity: 2 }] } }, once())
  expect(order).toMatchObject({ status: 'pending', total: 1700, items: [{ price: 850, quantity: 2 }] })
  const payment = await ada.payments.pay({ params: { id: order.id } }, once())
  expect(payment.url).toContain(payment.id)

  expect((await shop.webhook('payment.succeeded', payment)).status).toBe(204)
  expect((await ada.orders.show({ params: { id: order.id } })).status).toBe('paid')
  await shop.app.get(Outbox).flush()
  await shop.queue.idle()
  expect(shop.sent).toHaveLength(1)
  expect(shop.sent[0]).toMatchObject({ to: [{ address: 'ada@example.com' }] })
  expect(shop.sent[0]?.text).toContain('17.00 EUR')
  await shop.app.close()
})

test('no route with an :id gives an order to a stranger, or a product to a customer', async () => {
  const shop = await testShop()
  const tea = await shop.product()
  const [ada, stranger] = [await shop.user(), await shop.user()]
  const body = { items: [{ productId: tea.id, quantity: 1 }] }
  const order = await ada.client.orders.place({ body }, once())

  // A new route is in this list by itself. One that needs a body needs a valid one here, for a 400
  // would say nothing about who may.
  const bodies: Record<string, object> = {
    'PATCH /products/:id': { name: 'Mine' },
    'POST /products/:id/restock': { quantity: 1 },
  }
  const routes = shop.app.routes().filter((route) => route.path.includes(':id') && !route.public)
  expect(routes).toHaveLength(6)
  for (const { method, path } of routes) {
    const name = `${method} ${path}`
    const status = async (headers: Record<string, string>) => {
      const response = await shop.app.request(path.replace(':id', String(order.id)), {
        method,
        headers: { ...headers, ...once().headers, 'content-type': 'application/json' },
        ...(bodies[name] && { body: JSON.stringify(bodies[name]) }),
      })
      return response.status
    }
    expect(await status(stranger.headers), name).toBe(path.startsWith('/orders') ? 404 : 403)
    expect(await status({}), `${name} without a token`).toBe(401)
  }
  expect((await stranger.client.orders.list({ query: {} })).items).toEqual([])
  expect((await ada.client.orders.show({ params: { id: order.id } })).status).toBe('pending')

  // The staff reads every order, and pays for nobody.
  const admin = await shop.user('admin')
  expect((await admin.client.orders.show({ params: { id: order.id } })).id).toBe(order.id)
  await expect(admin.client.payments.pay({ params: { id: order.id } }, once())).rejects.toMatchObject({
    status: 404,
  })
  await shop.app.close()
})

test('production does not start with a default', () => {
  const start = (env: Record<string, string>) => () => parseConfig(environment, { source: () => env })
  expect(start({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET/)
  const all = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://db/shop',
    REDIS_URL: 'redis://redis',
    SMTP_URL: 'smtp://mail',
    FILES_DIR: '/files',
    JWT_SECRET: 'x'.repeat(32),
    PAYMENT_WEBHOOK_SECRET: 'whsec_eA==',
  }
  // How many proxies there are has to be said, and "none" is an answer.
  expect(start(all)).toThrow(/TRUST_PROXY/)
  expect(start({ ...all, TRUST_PROXY: '0' })().TRUST_PROXY).toBe(0)
  // Without NODE_ENV the secrets are random, and so not in this repository.
  expect(start({})().JWT_SECRET).not.toBe(start({})().JWT_SECRET)
})

test('the document has every route, and the commands do their work', async () => {
  const shop = await testShop()
  const document = (await (await shop.app.request('/openapi.json')).json()) as { paths: object }
  expect(Object.keys(document.paths)).toContain('/orders/{id}/payments')
  expect((await shop.app.request('/health/ready')).status).toBe(200)

  await runCommand(shop.app, commands.seed, [])
  await runCommand(shop.app, commands.seed, [])
  expect((await clientOf(shop.app).products.list({ query: {} })).items).toHaveLength(3)
  const ada = await shop.user()
  await runCommand(shop.app, commands['make-admin'], [ada.email])
  expect((await ada.client.accounts.me()).role).toBe('admin')
  await shop.app.close()
})

test('payments that take no money are not used with a real database, unless asked for by name', async () => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DATABASE_URL', 'postgres://localhost/shop')
  await expect(fromEnvironment()).rejects.toThrow('PAYMENTS=fake')
  vi.stubEnv('PAYMENTS', 'fake')
  await expect(fromEnvironment()).resolves.toBeDefined()
  vi.stubEnv('NODE_ENV', 'production')
  await expect(fromEnvironment()).rejects.toThrow()
  vi.unstubAllEnvs()
})

test('what a customer may do is a list, and nothing else', () => {
  const may = (role: Claims['role'], need: object) =>
    permits({ sub: 'ada', role, exp: 0 })(need as Parameters<ReturnType<typeof permits>>[0])
  const mine = { userId: 'ada' }
  for (const action of ['place', 'read', 'pay', 'cancel']) {
    expect(may('customer', { resource: 'order', action, subject: mine })).toBe(true)
    expect(may('customer', { resource: 'order', action, subject: { userId: 'bob' } })).toBe(false)
  }
  expect(may('admin', { resource: 'order', action: 'pay', subject: { userId: 'bob' } })).toBe(false)
  expect(may('customer', { resource: 'product', action: 'manage' })).toBe(false)
  // What somebody adds, and forgets here, does not compile. If it runs all the same, it is no `true`.
  for (const role of ['customer', 'admin'] as const) {
    expect(may(role, { resource: 'order', action: 'refund', subject: mine })).not.toBe(true)
    expect(may(role, { resource: 'coupon', action: 'manage' })).not.toBe(true)
  }
})
