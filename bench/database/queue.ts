// One BullMQ `add()` for each job against `addBulk()`: CPU of this process and of Redis for a job.
//
//   $env:REDIS_URL = 'redis://127.0.0.1:6379'; pnpm exec tsx bench/database/queue.ts
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { bullmq } from '../../src/queue/bullmq.js'
import { compare } from './measure.js'

const url = process.env.REDIS_URL
if (!url) {
  console.error(
    'Set REDIS_URL to a Redis server. The script uses and deletes the keys hino-bench-queue:* there.',
  )
  process.exit(1)
}
const redis = new Redis(url, { maxRetriesPerRequest: null })
const prefix = 'hino-bench-queue'
const adapter = bullmq({ connection: redis, prefix })
const queue = new Queue('mails', { connection: redis, prefix })
const options = { attempts: 3, backoff: 1000 }
const opts = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
  removeOnFail: 1000,
}
const JOBS = 1000
let next = 0
const id = () => `job-${next++}`
const numbers = Array.from({ length: JOBS }, (_, n) => n)
const inParts = (size: number, work: (part: number[]) => Promise<unknown>) => async () => {
  for (let at = 0; at < JOBS; at += size) await work(numbers.slice(at, at + size))
}
const add = (orderId: number) => adapter.add('mails', { orderId }, { ...options, id: id() })
const bulk = (part: number[]) =>
  queue.addBulk(part.map((orderId) => ({ name: 'mails', data: { orderId }, opts: { ...opts, jobId: id() } })))

/** CPU of Redis so far, in microseconds. */
const server = async () => {
  const info = await redis.info('cpu')
  const of = (name: string) => Number(info.match(new RegExp(`${name}:([\\d.]+)`))![1]) * 1e6
  return of('used_cpu_user') + of('used_cpu_sys')
}
await compare(
  'CPU us for a job',
  {
    'add(), one after the other': inParts(1, (part) => add(part[0]!)),
    'add(), 100 at once, as the relay': inParts(100, (part) => Promise.all(part.map(add))),
    'addBulk() of 100': inParts(100, bulk),
    'addBulk() of 1000': inParts(1000, bulk),
  },
  { runs: 7, times: 10, per: JOBS, server },
)
await queue.obliterate({ force: true })
await queue.close()
await adapter.close?.()
await redis.quit()
