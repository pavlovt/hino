import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { events, OnEvent } from '../../src/events/index.js'
import { Controller, createApp, Injectable, inject, type LogFields, Logger, Post } from '../../src/index.js'
import {
  Consume,
  createQueue,
  type JobContext,
  JobFailed,
  memoryQueue,
  QueuePayloadError,
  Queues,
  queues,
  UnrecoverableJobError,
} from '../../src/queue/index.js'

class MemoryLogger extends Logger {
  entries: Array<{ level: string; message: string; fields?: LogFields }> = []
  debug() {}
  info() {}
  warn(message: string, fields?: LogFields) {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields) {
    this.entries.push({ level: 'error', message, fields })
  }
}

const Emails = createQueue('emails', z.object({ to: z.email(), sendAt: z.coerce.date().optional() }), {
  attempts: 3,
  backoff: 5,
})
const Reports = createQueue<{ id: number }>('reports')

describe('queues', () => {
  test('a job added in a request is validated, stored and consumed with injected services', async () => {
    const sent: Array<{ to: string; date: boolean; job: JobContext }> = []
    @Injectable()
    class Outbox {
      deliver(to: string, date: boolean, job: JobContext) {
        sent.push({ to, date, job })
      }
    }
    @Injectable()
    class Mailer {
      private outbox = inject(Outbox)

      @Consume(Emails)
      send(email: { to: string; sendAt?: Date }, job: JobContext) {
        this.outbox.deliver(email.to, email.sendAt instanceof Date, job)
      }
    }
    @Controller('invites')
    class Invites {
      private queues = inject(Queues)

      @Post()
      async invite() {
        return this.queues.add(Emails, { to: 'ada@example.com', sendAt: '2027-01-01T00:00:00Z' })
      }
    }
    const adapter = memoryQueue()
    const app = await createApp({
      plugins: [queues({ adapter })],
      controllers: [Invites],
      providers: [Mailer],
      logger: false,
    })
    const response = await app.request('/invites', { method: 'POST' })
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }
    await adapter.idle()
    expect(sent).toEqual([
      { to: 'ada@example.com', date: true, job: { id, queue: 'emails', attempt: 1, attempts: 3 } },
    ])

    await expect(app.get(Queues).add(Emails, { to: 'not-an-email' })).rejects.toThrow(QueuePayloadError)
    await expect(app.get(Queues).add(Emails, { to: 'not-an-email' })).rejects.toThrow(
      /invalid payload for queue emails:\n {2}to: /,
    )
    await app.close()
  })

  test('failed jobs are retried with backoff, then kept as failed; unrecoverable errors are not retried', async () => {
    const logger = new MemoryLogger()
    const attempts: number[] = []
    @Injectable()
    class Workers {
      @Consume(Emails)
      async flaky(email: { to: string }, job: JobContext) {
        attempts.push(job.attempt)
        if (email.to === 'never@example.com') throw new Error('smtp down')
        if (email.to === 'bad@example.com') throw new UnrecoverableJobError('address is blocked')
        if (job.attempt < 2) throw new Error('try again')
      }
    }
    const adapter = memoryQueue()
    const app = await createApp({ plugins: [queues({ adapter })], providers: [Workers], logger })
    const queue = app.get(Queues)

    await queue.add(Emails, { to: 'ok@example.com' })
    await adapter.idle()
    expect(attempts).toEqual([1, 2])
    expect(adapter.failed).toEqual([])
    expect(logger.entries.map((entry) => entry.message)).toEqual(['Queue job failed and will be retried'])

    attempts.length = 0
    await queue.add(Emails, { to: 'never@example.com' })
    await adapter.idle()
    expect(attempts).toEqual([1, 2, 3])
    expect(adapter.failed).toMatchObject([
      { queue: 'emails', attempt: 3, payload: { to: 'never@example.com' } },
    ])
    expect(logger.entries.at(-1)).toMatchObject({
      level: 'error',
      message: 'Queue job failed',
      fields: { queue: 'emails', attempt: 3 },
    })

    attempts.length = 0
    await queue.add(Emails, { to: 'bad@example.com' })
    await adapter.idle()
    expect(attempts).toEqual([1])
    expect(adapter.failed).toHaveLength(2)
    await app.close()
  })

  test('concurrency, delay, job ids and waiting for running jobs on close', async () => {
    let running = 0
    let peak = 0
    const done: number[] = []
    @Injectable()
    class Workers {
      @Consume(Reports, { concurrency: 2 })
      async build(report: { id: number }) {
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 20))
        running--
        done.push(report.id)
      }
    }
    const adapter = memoryQueue()
    const app = await createApp({ plugins: [queues({ adapter })], providers: [Workers], logger: false })
    const queue = app.get(Queues)
    for (const id of [1, 2, 3, 4]) await queue.add(Reports, { id })
    await adapter.idle()
    expect(peak).toBe(2)
    expect(done.sort()).toEqual([1, 2, 3, 4])

    done.length = 0
    const first = await queue.add(Reports, { id: 10 }, { id: 'nightly', delay: 30 })
    const again = await queue.add(Reports, { id: 11 }, { id: 'nightly' })
    expect([first.id, again.id]).toEqual(['nightly', 'nightly'])
    await adapter.idle()
    expect(done).toEqual([10])

    done.length = 0
    await queue.add(Reports, { id: 20 })
    await app.close()
    expect(done).toEqual([20])
  })

  test('an app without consumers only produces, and two consumers of one queue stop the boot', async () => {
    const adapter = memoryQueue()
    const producer = await createApp({ plugins: [queues({ adapter })], logger: false })
    await producer.get(Queues).add(Reports, { id: 1 })
    expect(adapter.size('reports')).toBe(1)
    await producer.close()

    @Injectable()
    class A {
      @Consume(Reports)
      a() {}
    }
    @Injectable()
    class B {
      @Consume(Reports)
      b() {}
    }
    await expect(createApp({ plugins: [queues()], providers: [A, B], logger: false })).rejects.toThrow(
      /queue reports has two consumers/,
    )
  })
})

test("the log of a failed job is without the data of a driver's error, and the listener has it", async () => {
  const logger = new MemoryLogger()
  const Orders = createQueue('orders-that-fail', z.object({ n: z.number() }), { attempts: 2, backoff: 1 })
  const thrown = Object.assign(new Error('Failed query: insert $1\nparams: hidden'), {
    query: 'insert $1',
    params: ['hidden'],
  })
  const heard: unknown[] = []
  @Injectable()
  class Worker {
    @Consume(Orders)
    work() {
      throw thrown
    }
    @OnEvent(JobFailed)
    failed(event: { error: unknown }) {
      heard.push(event.error)
    }
  }
  const adapter = memoryQueue()
  const app = await createApp({ providers: [Worker], plugins: [events(), queues({ adapter })], logger })
  await app.get(Queues).add(Orders, { n: 1 })
  await adapter.idle()
  expect(heard).toHaveLength(1)
  await app.close()
  expect(logger.entries.map(({ message }) => message)).toEqual([
    'Queue job failed and will be retried',
    'Queue job failed',
  ])
  for (const { fields } of logger.entries) {
    const error = fields!.error as Error & { params?: unknown }
    expect(error.message).toBe('Failed query: insert $1')
    expect(error.params).toBeUndefined()
  }
  expect(heard[0]).toBe(thrown)
})

test('a job without a pause uses up more than a thousand attempts', async () => {
  const adapter = memoryQueue()
  let runs = 0
  await adapter.consume('q', { concurrency: 1 }, async () => {
    runs++
    throw new Error('down')
  })
  await adapter.add('q', {}, { attempts: 1_100, backoff: 0 })
  await adapter.idle()
  expect(runs).toBe(1_100)
  expect(adapter.failed).toHaveLength(1)
})
