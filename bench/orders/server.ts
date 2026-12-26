// The process that is measured: examples/orders as its `main.ts` starts it, with a limit that no
// load reaches (it is still counted in Redis), and with a count of the SQL statements.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { bullmq } from 'hinojs/queue/bullmq'
import type { MiddlewareHandler } from 'hono'
import { Redis } from 'ioredis'
import pg from 'pg'
import { options } from '../../examples/orders/app.js'
import { serveProbe } from '../load/probe.js'

const url = process.env.REDIS_URL!
// Not the one of the example: a real one may run on the same Redis, and its jobs are not ours to take.
const prefix = process.env.BENCH_PREFIX!

// Everything goes through this: a pool's own query(), a transaction and its `begin`.
let statements = 0
const inRequest = new AsyncLocalStorage<string[]>()
const query = pg.Client.prototype.query as (...args: unknown[]) => unknown
pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
  statements++
  const [first] = args as [string | { text: string }]
  inRequest.getStore()?.push(typeof first === 'string' ? first : first.text)
  return query.apply(this, args)
} as typeof pg.Client.prototype.query

// Only in the run that lists the statements of one request, before anything is timed. The outbox
// and the queue work outside of the request, so theirs are not in the list.
let last: string[] = []
const list: MiddlewareHandler = async (_c, next) => {
  last = []
  await inRequest.run(last, next)
}

const app = await createApp({
  ...options({
    redis: new Redis(url),
    queue: bullmq({ connection: { url }, prefix }),
    prefix,
    limit: 1_000_000_000,
  }),
  ...(process.env.BENCH_LIST_STATEMENTS && { middleware: [list] }),
})
const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })

serveProbe({
  url: `http://127.0.0.1:${server.port}`,
  stop: () => server.close(),
  counters: () => ({ statements }),
  answers: { statements: () => last },
})
