import { randomBytes } from 'node:crypto'
import { listen } from 'hinojs/node'
import { AccountService } from './accounts/accounts.service.js'
import { fromEnvironment } from './adapters.js'
import { buildApp } from './app.js'
import { ProductService } from './products/products.service.js'
import { seedProducts } from './seed.js'

const adapters = await fromEnvironment()
const { env } = adapters
const app = await buildApp(adapters)

if (!env.DATABASE_URL) {
  // The database is new and in memory, so there is something to look at, and somebody to do it.
  await seedProducts(app.get(ProductService))
  const password = randomBytes(12).toString('base64url')
  await app.get(AccountService).register('admin@shop.example', password, 'admin')
  console.log(`Try it: http://localhost:${env.PORT}/docs, as admin@shop.example with ${password}`)
}

await listen(app, {
  port: env.PORT,
  // In development for this machine alone: the payments are not real, and the mail is on the screen.
  hostname: env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1',
  // Time for the load balancer to see that /health/ready says no, before connections are refused.
  shutdownDelay: env.NODE_ENV === 'production' ? 5_000 : 0,
})
