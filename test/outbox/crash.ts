// A process that dies while it has a message to send. Run by test/drizzle/outbox.test.ts:
//   tsx test/outbox/crash.ts committed|taken|sent
// It prints the message's id, and is killed as `kill -9` does it: no code runs after that.
import { drizzle } from 'drizzle-orm/node-postgres'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createApp } from '../../src/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { orders, outboxMessages, relations, spyQueue } from './fixture.js'

const moment = process.argv[2]
const die = () => {
  process.kill(process.pid, 'SIGKILL')
  // The signal may take a moment, in which nothing else may happen.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
}

const { Database } = defineDatabase(relations, () => drizzle(process.env.POSTGRES_URL!, { relations }))
const queue = spyQueue(() => {
  if (moment === 'taken') die()
})
const { adapter } = queue
const stored = adapter.add.bind(adapter)
adapter.add = async (...job) => {
  const result = await stored(...job)
  if (moment === 'sent') die()
  return result
}

const app = await createApp({
  providers: [Database],
  plugins: [queues({ adapter }), outbox({ database: Database, table: outboxMessages })],
})
const database = app.get(Database)
await database.transaction(async (tx) => {
  await tx.insert(orders).values({ sku: 'tea' })
  // Runs after the commit and before the outbox hears of it.
  if (moment === 'committed') database.afterCommit(die)
  const { id } = await app.get(Outbox).add(createQueue('mails'), { sku: 'tea' })
  process.stdout.write(id)
  // Out of the process before it dies.
  await new Promise((resolve) => setTimeout(resolve, 50))
})
