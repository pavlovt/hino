// `createApp({ serve: 'on-demand' })`: messages are written, and sent when somebody flushes.
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { events } from '../../src/events/index.js'
import { createApp } from '../../src/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { createTables, memoryLog, outboxMessages, relations, spyQueue } from './fixture.js'

test('writes messages, says that it does not send them, and sends them with flush()', async () => {
  const client = new PGlite()
  const { Database } = defineDatabase(relations, () => drizzle({ client, relations }))
  await client.exec(createTables)
  const queue = spyQueue()
  const log = memoryLog()
  const Mails = createQueue<{ sku: string }>('mails')
  const app = await createApp({
    serve: 'on-demand',
    logger: log.logger,
    providers: [Database],
    plugins: [
      queues({ adapter: queue.adapter }),
      events(),
      outbox({ database: Database, table: outboxMessages }),
    ],
  })
  expect(JSON.stringify(log.lines)).toContain('does not send them by itself')
  await app.get(Database).transaction(() => app.get(Outbox).add(Mails, { sku: 'a' }))
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(queue.added).toHaveLength(0)
  await app.get(Outbox).flush()
  expect(queue.added).toHaveLength(1)
  await app.close()
})
