import { createApp } from 'hinojs'
import { redisStore } from 'hinojs/cache'
import { listen } from 'hinojs/node'
import { Redis } from 'ioredis'
import { options } from './app.js'

// Without REDIS_URL the app keeps its entries in its own memory, which is right for one process.
const url = process.env.REDIS_URL
const redis = url ? new Redis(url) : undefined
const base = options(redis ? { store: redisStore(redis) } : {})

const app = await createApp({
  ...base,
  plugins: [{ name: 'redis', stop: async () => void (await redis?.quit()) }, ...base.plugins],
})

await listen(app, { port: Number(process.env.PORT ?? 3000) })
