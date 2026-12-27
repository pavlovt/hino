// A process beside others on one SQLite file, for sqlite.test.ts:
//   node --import tsx test/outbox/sqlite.process.ts <driver> <file> <name> <count> <flaky|sure>
// It writes `count` orders, each with a message, and as many that are rolled back. What its queue was given
// goes to `<file>.sent`, a line for each. It ends when the outbox is empty, or is killed before that.
import { appendFileSync } from 'node:fs'
import { defineDatabase } from '../../src/drizzle/sqlite.js'
import { createApp } from '../../src/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { type Driver, open } from '../drizzle/sqlite.connect.js'
import { spyQueue } from './fixture.js'
import { orders, outboxMessages, relations } from './sqlite.fixture.js'

const [driver, path, name, count, kind] = process.argv.slice(2) as [Driver, string, string, string, string]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const Mails = createQueue<{ sku: string }>('mails')
const { Database } = defineDatabase(relations, () => open(driver, path, { relations }))

let given = 0
const queue = spyQueue(async ({ payload, options }) => {
  await sleep(2)
  if (kind === 'flaky' && ++given % 10 === 0) throw new Error('the queue is down')
  appendFileSync(`${path}.sent`, `${payload.sku} ${options.id}\n`)
})
const app = await createApp({
  logger: false,
  providers: [Database],
  plugins: [queues({ adapter: queue.adapter }), outbox({ database: Database, table: outboxMessages })],
})
const database = app.get(Database)
const box = app.get(Outbox)
const place = (sku: string, fail = false) =>
  database.transaction(async (tx) => {
    await tx.insert(orders).values({ sku })
    await box.add(Mails, { sku })
    if (fail) throw new Error('on purpose')
  })
await Promise.all(
  Array.from({ length: Number(count) }, async (_, n) => {
    await sleep(n * 5)
    await place(`${name}-${n}`)
    await place(`${name}-${n}-undone`, true).catch(() => {})
  }),
)
while ((await box.messages()).length > 0) await sleep(20)
await app.close()
