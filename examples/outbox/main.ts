import { listen } from 'hinojs/node'
import { bullmq } from 'hinojs/queue/bullmq'
import { buildApp } from './app.js'

// DATABASE_URL must be set, and `drizzle-kit migrate` must have run: see README.md.
// Without REDIS_URL the queue is in this process alone.
const url = process.env.REDIS_URL ? new URL(process.env.REDIS_URL) : undefined
const adapter = url && bullmq({ connection: { host: url.hostname, port: Number(url.port || 6379) } })

await listen(await buildApp(adapter), { port: Number(process.env.PORT ?? 3000) })
