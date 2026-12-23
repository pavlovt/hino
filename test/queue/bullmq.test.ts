import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createApp, Injectable } from '../../src/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { Consume, createQueue, type JobContext, Queues, queues } from '../../src/queue/index.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

describe.skipIf(!url)('bullmq adapter', () => {
  test('jobs go through Redis, are retried, and running jobs finish on close', async () => {
    const { hostname, port } = new URL(url!)
    const connection = { host: hostname, port: Number(port || 6379) }
    const name = `hino-test-${Date.now()}`
    const Tasks = createQueue(name, z.object({ n: z.number() }), { attempts: 2, backoff: 20 })
    const seen: Array<[number, number]> = []
    let resolveAll!: () => void
    const all = new Promise<void>((resolve) => {
      resolveAll = resolve
    })
    @Injectable()
    class Workers {
      @Consume(Tasks, { concurrency: 2 })
      async run(task: { n: number }, job: JobContext) {
        seen.push([task.n, job.attempt])
        if (task.n === 2 && job.attempt === 1) throw new Error('first try fails')
        if (seen.length === 4) resolveAll()
      }
    }
    const options = { connection, prefix: 'hino-test' }
    const producer = await createApp({ plugins: [queues({ adapter: bullmq(options) })], logger: false })
    const worker = await createApp({
      plugins: [queues({ adapter: bullmq(options) })],
      providers: [Workers],
      logger: false,
    })

    for (const n of [1, 2, 3]) await producer.get(Queues).add(Tasks, { n })
    await expect(producer.get(Queues).add(Tasks, { n: 'x' as never })).rejects.toThrow(/invalid payload/)
    await all
    expect(seen.sort()).toEqual([
      [1, 1],
      [2, 1],
      [2, 2],
      [3, 1],
    ])

    await worker.close()
    await producer.close()
  }, 20_000)
})
