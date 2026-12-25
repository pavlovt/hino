import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { redisStore } from 'hinojs/rate-limit'
import { Redis } from 'ioredis'
import { options } from './app.js'

// Without REDIS_URL the app counts in its own memory, which is right for one process.
const url = process.env.REDIS_URL
const redis = url ? new Redis(url) : undefined
const base = options({
  ...(redis ? { store: redisStore(redis) } : {}),
  // How many proxies are in front. Leave it out without one: then the header is not believed.
  ...(process.env.PROXIES ? { trustProxy: Number(process.env.PROXIES) } : {}),
})

const app = await createApp({
  ...base,
  plugins: [{ name: 'redis', stop: async () => void (await redis?.quit()) }, ...base.plugins],
})

await listen(app, { port: Number(process.env.PORT ?? 3000) })
