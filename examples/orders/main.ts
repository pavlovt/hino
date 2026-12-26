import { memoryDatabase } from 'hinojs/drizzle'
import { listen } from 'hinojs/node'
import { bullmq } from 'hinojs/queue/bullmq'
import { sign } from 'hono/jwt'
import { Redis } from 'ioredis'
import { AuthEnv, buildApp } from './app.js'
import { Database, migrations } from './database.js'
import { customers, products } from './schema.js'

// JWT_SECRET must be set. Without DATABASE_URL and REDIS_URL everything is in this process.
const { DATABASE_URL, REDIS_URL, PORT = '3000' } = process.env

const app = await buildApp({
  redis: REDIS_URL ? new Redis(REDIS_URL) : undefined,
  queue: REDIS_URL ? bullmq({ connection: { url: REDIS_URL }, prefix: 'orders' }) : undefined,
  providers: DATABASE_URL ? [] : [await memoryDatabase(Database, { migrations })],
})

if (!DATABASE_URL) {
  // The database is new and in memory, so there is something to order, and somebody to do it.
  const { db } = app.get(Database)
  await db.insert(customers).values({ name: 'Ada', email: 'ada@example.com' })
  await db.insert(products).values([
    { sku: 'tea', name: 'Tea', price: 450 },
    { sku: 'cup', name: 'Cup', price: 1200 },
  ])
  const exp = Math.floor(Date.now() / 1000) + 3600
  console.log(`Authorization: Bearer ${await sign({ sub: '1', exp }, app.get(AuthEnv).JWT_SECRET, 'HS256')}`)
}

await listen(app, { port: Number(PORT) })
