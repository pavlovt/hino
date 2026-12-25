import { trace } from '@opentelemetry/api'
import { Queue } from 'bullmq'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createApp, Injectable } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { Consume, createQueue, type JobContext, Queues, queues } from '../../src/queue/index.js'
import { idOf, parentOf, startSdk, traceOf } from '../otel/sdk.js'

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
  test('the trace goes with the job through Redis, and jobs of an older version still run', async () => {
    const { hostname, port } = new URL(url!)
    const connection = { host: hostname, port: Number(port || 6379) }
    const name = `hino-test-trace-${Date.now()}`
    const Tasks = createQueue(name, z.strictObject({ n: z.number() }))
    const seen: unknown[] = []
    @Injectable()
    class Workers {
      @Consume(Tasks)
      run(...args: unknown[]) {
        seen.push(args[0])
      }
    }
    const options = { connection, prefix: 'hino-test' }
    const sdk = startSdk()
    const plugins = () => [otel(), queues({ adapter: bullmq(options) })]
    const producer = await createApp({ plugins: plugins(), logger: false })
    // As Hino 0.31 stored a job: without anything beside the payload.
    const raw = new Queue(name, options)
    await raw.add(name, { n: 1 }, { attempts: 1, removeOnComplete: true })
    // And as another program may: what is there is not Hino's.
    await raw.add(name, { n: 2 }, { attempts: 1, telemetry: { metadata: 'not json' } })
    await trace.getTracer('test').startActiveSpan('request', async (span) => {
      await producer.get(Queues).add(Tasks, { n: 3 })
      span.end()
    })
    const [stored] = (await raw.getJobs(['waiting'])).filter((job) => job.data.n === 3)
    expect(stored!.data).toEqual({ n: 3 })

    const worker = await createApp({ plugins: plugins(), providers: [Workers], logger: false })
    const runs = () => sdk.spans().filter((span) => span.name === `process ${name}`)
    await expect.poll(() => runs().length, { timeout: 10_000 }).toBe(3)
    expect(seen).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
    const send = sdk.span(`send ${name}`)
    expect(parentOf(send)).toBe(idOf(sdk.span('request')))
    expect(runs().map(parentOf)).toEqual([undefined, undefined, idOf(send)])
    expect(traceOf(runs()[2]!)).toBe(traceOf(send))
    expect(send.attributes['messaging.system.name']).toBe('bullmq')

    await worker.close()
    await producer.close()
    await raw.obliterate({ force: true })
    await raw.close()
    await sdk.stop()
  }, 20_000)
})
