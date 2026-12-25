import { createApp } from 'hinojs'
import { redisStore } from 'hinojs/lock'
import { listen } from 'hinojs/node'
import { Redis } from 'ioredis'
import { options } from './app.js'

// Without REDIS_URL the locks are in this process alone.
const url = process.env.REDIS_URL
const redis = url ? new Redis(url) : undefined
const base = options(redis ? redisStore(redis) : undefined)

const app = await createApp({
  ...base,
  plugins: [{ name: 'redis', stop: async () => void (await redis?.quit()) }, ...base.plugins],
})

await listen(app, { port: Number(process.env.PORT ?? 3000) })
