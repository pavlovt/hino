// hinojs/mail with BullMQ on a real Redis.
// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
import { randomUUID } from 'node:crypto'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { expect, test, vi } from 'vitest'
import { createApp } from '../../src/index.js'
import { Mailer, type MailTransport, mail } from '../../src/mail/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { queues } from '../../src/queue/index.js'

const url = process.env.REDIS_URL

test.skipIf(!url)(
  'every recipient gets a mail once, whatever is refused for now',
  { timeout: 60_000 },
  async () => {
    const prefix = `hino-test-mail-${randomUUID()}`
    const connection = new Redis(url!, { maxRetriesPerRequest: null })
    const later = new Map([
      ['bob@example.com', 1],
      ['cal@example.com', 3],
    ])
    const got: string[] = []
    const transport: MailTransport = {
      async send({ to, envelope = to.map(({ address }) => address) }) {
        const refused = envelope.filter((address) => (later.get(address) ?? 0) > 0)
        for (const address of refused) later.set(address, later.get(address)! - 1)
        got.push(...envelope.filter((address) => !refused.includes(address)))
        // With one that was taken the job is done, and a job of its own tries the others again.
        return { rejected: refused.map((address) => ({ address, responseCode: 451 })) }
      },
    }
    const app = await createApp({
      logger: false,
      plugins: [
        queues({ adapter: bullmq({ connection, prefix }) }),
        mail({ transport, from: 'shop@example.com' }),
      ],
    })
    const queue = new Queue('hinojs.mail', { connection, prefix })
    try {
      await app
        .get(Mailer)
        .send({ to: ['ann@example.com', ...later.keys()], subject: 'Hello', text: 'Hello' })
      await vi.waitFor(
        async () => {
          // The tries wait for 30 seconds and more.
          await queue.promoteJobs()
          expect([...got].sort()).toEqual(['ann@example.com', 'bob@example.com', 'cal@example.com'])
        },
        { timeout: 40_000, interval: 100 },
      )
      await vi.waitFor(
        async () => expect(await queue.getJobCountByTypes('active', 'waiting', 'delayed', 'failed')).toBe(0),
        { timeout: 10_000 },
      )
    } finally {
      await app.close()
      await queue.obliterate({ force: true })
      await queue.close()
      await connection.quit()
    }
  },
)
