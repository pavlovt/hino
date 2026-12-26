import { createApp } from 'hinojs'
import { redisTransport } from 'hinojs/events'
import { redisStore } from 'hinojs/lock'
import { listen } from 'hinojs/node'
import { redisLock } from 'hinojs/schedule'
import { Redis } from 'ioredis'
import { options } from './app.js'

// One connection for all of them. Without REDIS_URL the app runs as one process and shares nothing.
const url = process.env.REDIS_URL
const redis = url ? new Redis(url) : undefined
const base = options(
  redis ? { lock: redisLock(redis), store: redisStore(redis), transport: redisTransport(redis) } : {},
)

const app = await createApp({
  ...base,
  // First in the list, so it stops last: the plugins after it use the connection until then.
  plugins: [{ name: 'redis', stop: async () => void (await redis?.quit()) }, ...base.plugins],
})

// Start it twice to see it: PORT=3000 and PORT=3001, with the same REDIS_URL.
await listen(app, { port: Number(process.env.PORT ?? 3000) })
