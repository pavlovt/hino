import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { redisStore } from '../../src/idempotency/index.js'
import { Controller, createApp, Post, UseGuards } from '../../src/index.js'
import { webhookSignature } from '../../src/webhooks/index.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

describe.skipIf(!url)('webhooks that come twice, with Redis', () => {
  const clients: Redis[] = []
  const prefix = `test:${randomUUID()}:`
  const secret = `whsec_${randomBytes(32).toString('base64')}`

  afterAll(async () => {
    for (const client of clients) client.disconnect()
  })

  /** One instance of the application, with a connection of its own. */
  async function instance(work: () => unknown) {
    const redis = new Redis(url!, { maxRetriesPerRequest: null })
    redis.on('error', () => {})
    clients.push(redis)
    @Controller('hook')
    class HookController {
      @Post()
      @UseGuards(webhookSignature({ secret, once: redisStore(redis, { prefix }) }))
      receive() {
        return work()
      }
    }
    const app = await createApp({ controllers: [HookController], logger: false })
    const send = async (id: string) => {
      const time = String(Math.floor(Date.now() / 1000))
      const key = Buffer.from(secret.slice(6), 'base64')
      const signature = createHmac('sha256', key).update(`${id}.${time}.{}`).digest('base64')
      const headers = { 'webhook-id': id, 'webhook-timestamp': time, 'webhook-signature': `v1,${signature}` }
      return (await app.request('/hook', { method: 'POST', body: '{}', headers })).status
    }
    return { redis, send }
  }

  test('of twenty at two instances one runs, and later ones are skipped by both', async () => {
    let runs = 0
    let finish = () => {}
    const work = () => {
      runs++
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    const [a, b] = [await instance(work), await instance(work)]
    const all = Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).send('msg_1'))
    let refused = 0
    for (const one of all) void one.then((status) => status === 409 && refused++)
    await vi.waitFor(() => expect(refused).toBe(19))
    finish()
    expect((await Promise.all(all)).filter((status) => status === 204)).toHaveLength(1)
    expect([await a.send('msg_1'), await b.send('msg_1')]).toEqual([204, 204])
    expect(runs).toBe(1)
    const [key] = await a.redis.keys(`${prefix}webhook:*`)
    expect(await a.redis.pttl(key!)).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000)
  })

  test('what failed at one instance runs at the other', async () => {
    const a = await instance(() => Promise.reject(new Error('down')))
    const b = await instance(() => undefined)
    expect([await a.send('msg_2'), await b.send('msg_2'), await a.send('msg_2')]).toEqual([500, 204, 204])
  })

  test('a Redis that is gone is a 503, and nothing runs', async () => {
    let runs = 0
    const a = await instance(() => void runs++)
    a.redis.disconnect()
    expect(await a.send('msg_3')).toBe(503)
    expect(runs).toBe(0)
  })
})
