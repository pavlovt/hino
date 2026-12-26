// What a queue refuses, so that the one in memory does not take what BullMQ would not.
import { QueueKeys } from 'bullmq'
import { describe, expect, test, vi } from 'vitest'
import { createApp } from '../../src/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import {
  Consume,
  createQueue,
  memoryQueue,
  type QueueAdapter,
  Queues,
  queues,
} from '../../src/queue/index.js'

const Tasks = createQueue<any>('tasks')
const store = { attempts: 1, backoff: 1 }

async function add(adapter: QueueAdapter, name: string, id?: string) {
  const app = await createApp({ plugins: [queues({ adapter })], logger: false })
  try {
    return await app.get(Queues).add(createQueue<number>(name), 1, id === undefined ? {} : { id })
  } finally {
    await app.close()
  }
}

test.each(['42', 'order:42'])('the queue in memory refuses the job id %o', async (id) => {
  await expect(add(memoryQueue(), 'tasks', id)).rejects.toThrow('BullMQ refuses')
})
test.each(['active', 'meta', 'events'])('and %s, a key of BullMQ that the job would replace', async (id) => {
  await expect(add(memoryQueue(), 'tasks', id)).rejects.toThrow('a key of BullMQ')
})
test('and a queue name with a colon', async () => {
  await expect(add(memoryQueue(), 'a:b')).rejects.toThrow('BullMQ refuses')
  expect(await add(memoryQueue(), 'tasks', 'order-42')).toEqual({ id: 'order-42' })
})

test('an empty id or name is refused also for an adapter that checks nothing', async () => {
  const inner = memoryQueue()
  const adapter: QueueAdapter = {
    add: (queue, payload, options) => inner.add(queue, payload, options),
    consume: (queue, options, handler) => inner.consume(queue, options, handler),
  }
  await expect(add(adapter, 'tasks', '')).rejects.toThrow('the job id for queue tasks is empty')
  await expect(add(adapter, '')).rejects.toThrow('the queue name is empty')
  expect(await add(adapter, 'tasks', 'order:42')).toEqual({ id: 'order:42' }) // its own matter
})

test('a payload that cannot be copied does not take its id', async () => {
  const adapter = memoryQueue()
  await expect(adapter.add('tasks', { run: () => {} }, { ...store, id: 'one' })).rejects.toThrow()
  await adapter.add('tasks', { n: 1 }, { ...store, id: 'one' })
  expect(adapter.size('tasks')).toBe(1)
})

test('concurrency is a whole number from 1', () => {
  for (const concurrency of [0, -1, 1.5, Number.NaN]) {
    expect(() => Consume(Tasks, { concurrency })).toThrow('`concurrency` is a whole number from 1')
  }
  expect(() => Consume(Tasks, { concurrency: 2 })).not.toThrow()
})

describe('a wait that is longer than a timer takes', () => {
  test.each([
    ['a delay', 40, async () => {}],
    // The second attempt comes after 20 days, the third would after 40.
    ['a backoff', 60, async () => Promise.reject(new Error('no'))],
  ])('%s of 40 days', async (what, days, handler) => {
    vi.useFakeTimers()
    try {
      const day = 86_400_000
      const adapter = memoryQueue()
      let runs = 0
      await adapter.consume('tasks', { concurrency: 1 }, () => {
        runs++
        return handler()
      })
      const options =
        what === 'a delay' ? { ...store, delay: 40 * day } : { ...store, attempts: 3, backoff: 20 * day }
      await adapter.add('tasks', 1, options)
      await vi.advanceTimersByTimeAsync((days - 1) * day)
      expect(runs).toBe(what === 'a delay' ? 0 : 2)
      await vi.advanceTimersByTimeAsync(1.1 * day)
      expect(runs).toBe(what === 'a delay' ? 1 : 3)
      await adapter.close()
    } finally {
      vi.useRealTimers()
    }
  })
})

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL
describe.skipIf(!url)('bullmq', () => {
  const { hostname = '', port = '' } = url ? new URL(url) : {}
  const adapter = () => bullmq({ connection: { host: hostname, port: Number(port) }, prefix: 'hino-checks' })

  test.each(['', '42', 'order:42'])('refuses the job id %o as well', async (id) => {
    await expect(add(adapter(), `tasks-${Date.now()}`, id)).rejects.toThrow()
  })

  test('the names that are refused are the keys that BullMQ has', () => {
    const names = Object.keys(new QueueKeys('hino').getKeys('tasks')).filter((name) => name !== '')
    for (const name of names) expect(() => memoryQueue().check('tasks', name)).toThrow('a key of BullMQ')
  })
})
