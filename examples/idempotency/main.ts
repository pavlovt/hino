import { createApp } from 'hinojs'
import { redisStore } from 'hinojs/idempotency'
import { listen } from 'hinojs/node'
import { Redis } from 'ioredis'
import { options } from './app.js'

// Without REDIS_URL the answers are in this process alone, and end with it.
const url = process.env.REDIS_URL
const redis = url ? new Redis(url) : undefined
const base = options(redis ? redisStore(redis) : undefined)

const app = await createApp({
  ...base,
  plugins: [{ name: 'redis', stop: async () => void (await redis?.quit()) }, ...base.plugins],
})

await listen(app, { port: Number(process.env.PORT ?? 3000) })
