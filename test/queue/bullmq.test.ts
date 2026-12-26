import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import { trace } from '@opentelemetry/api'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createApp, Injectable } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { Consume, createQueue, type JobContext, Queues, queues } from '../../src/queue/index.js'
import { idOf, parentOf, startSdk, traceOf } from '../otel/sdk.js'
import { memoryLog } from '../outbox/fixture.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

test('adding a job does not wait for ever for a Redis that is gone', async () => {
  const connection = new Redis({ port: 1, host: '127.0.0.1', maxRetriesPerRequest: null })
  connection.on('error', () => {})
  const adapter = bullmq({ connection, readyTimeout: 200 })
  await expect(adapter.add('mail', {}, { attempts: 1, backoff: 1 })).rejects.toThrow(
    'Redis did not take the job for queue mail in 200 ms',
  )
  connection.disconnect()
})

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
  test('otel() reports what waits in Redis, for the queues that the app consumes', async () => {
    const { hostname, port } = new URL(url!)
    const connection = { host: hostname, port: Number(port || 6379) }
    const name = `hino-test-counts-${Date.now()}`
    const Tasks = createQueue(name, z.string())
    let open!: () => void
    const opened = new Promise<void>((resolve) => {
      open = resolve
    })
    @Injectable()
    class Workers {
      @Consume(Tasks)
      async run(task: string) {
        if (task === 'bad') throw new Error('no')
        await opened
      }
    }
    const options = { connection, prefix: 'hino-test' }
    const sdk = startSdk({ delta: true })
    const plugins = () => [otel(), queues({ adapter: bullmq(options) })]
    const producer = await createApp({ plugins: plugins(), logger: false })
    const jobs = producer.get(Queues)
    await jobs.add(Tasks, 'bad')
    for (const task of ['a', 'b', 'c']) await jobs.add(Tasks, task)
    await jobs.add(Tasks, 'later', { delay: 60_000 })
    const raw = new Queue(name, options)
    await raw.add(name, 'first', { priority: 5 }) // as another program may
    // It consumes nothing, so it reports nothing.
    expect(await sdk.gauge('hino.queue.job.count')).toEqual([])

    const worker = await createApp({ plugins: plugins(), providers: [Workers], logger: false })
    const states = async () =>
      Object.fromEntries(
        (await sdk.gauge('hino.queue.job.count')).map(({ attributes, value }) => {
          expect(attributes).toMatchObject({
            'messaging.system.name': 'bullmq',
            'messaging.destination.name': name,
          })
          return [attributes['hino.queue.job.state'], value]
        }),
      )
    await expect.poll(states, { timeout: 10_000 }).toEqual({ waiting: 3, delayed: 1, active: 1, failed: 1 })
    await raw.pause()
    expect(await states()).toEqual({ waiting: 3, delayed: 1, active: 1, failed: 1 })
    open()
    await worker.close()
    expect(await states()).toEqual({})
    await producer.close()
    await raw.obliterate({ force: true })
    await raw.close()
    await sdk.stop()
  }, 20_000)
  test('otel() goes on without Redis, and has the numbers again when it is back', async () => {
    const { hostname, port } = new URL(url!)
    // What stands between the app and Redis can be cut.
    const open = new Set<Socket>()
    const proxy = createServer((near) => {
      const far = connect(Number(port || 6379), hostname)
      for (const [one, other] of [
        [near, far],
        [far, near],
      ] as const) {
        open.add(one)
        one.on('error', () => {})
        one.on('data', (data) => other.write(data))
        one.on('close', () => {
          open.delete(one)
          other.destroy()
        })
      }
    })
    const listen = (at: number) =>
      new Promise<void>((resolve) => void proxy.listen(at, '127.0.0.1', () => resolve()))
    await listen(0)
    const between = (proxy.address() as AddressInfo).port
    const Tasks = createQueue<string>(`hino-test-outage-${Date.now()}`)
    @Injectable()
    class Workers {
      @Consume(Tasks)
      run() {}
    }
    const sdk = startSdk({ delta: true })
    const log = memoryLog()
    const app = await createApp({
      plugins: [
        otel(),
        queues({
          adapter: bullmq({ connection: { host: '127.0.0.1', port: between }, prefix: 'hino-test' }),
        }),
      ],
      providers: [Workers],
      logger: log.logger,
    })
    const points = async () => (await sdk.gauge('hino.queue.job.count')).length
    expect(await points()).toBe(4)
    proxy.close()
    for (const socket of open) socket.destroy()
    const before = performance.now()
    expect(await points()).toBe(0)
    expect(await points()).toBe(0)
    expect(performance.now() - before).toBeLessThan(8_000)
    expect(log.of('what waits could not be read')).toHaveLength(1)
    // The connection that only counts does not log as well.
    expect(log.of('Queue error')).toEqual([])
    await listen(between)
    await expect.poll(points, { timeout: 30_000 }).toBe(4)
    await app.close()
    proxy.close()
    await sdk.stop()
  }, 60_000)
  test('counting leaves the settings of the queue in Redis alone, and adding writes them', async () => {
    const { hostname, port } = new URL(url!)
    const connection = { host: hostname, port: Number(port || 6379) }
    const name = `hino-test-meta-${Date.now()}`
    const options = { connection, prefix: 'hino-test' }
    const producer = new Queue(name, { ...options, streams: { events: { maxLen: 50 } } })
    await producer.waitUntilReady()
    const redis = new Redis(connection)
    const meta = () => redis.hgetall(`hino-test:${name}:meta`)
    await expect.poll(async () => (await meta())['opts.maxLenEvents']).toBe('50')
    // What another version would have written.
    await redis.hset(`hino-test:${name}:meta`, 'version', 'bullmq:other')
    const before = await meta()

    const adapter = bullmq({ ...options, queue: { streams: { events: { maxLen: 70 } } } })
    expect(await adapter.counts!(name)).toEqual({ waiting: 0, delayed: 0, active: 0, failed: 0 })
    // It would be written without anybody waiting for it.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await meta()).toEqual(before)

    await adapter.add(name, {}, { attempts: 1, backoff: 1000 })
    await expect.poll(async () => (await meta())['opts.maxLenEvents']).toBe('70')
    expect(await adapter.counts!(name)).toMatchObject({ waiting: 1 })
    await adapter.close!()
    await producer.obliterate({ force: true })
    await producer.close()
    await redis.quit()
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
