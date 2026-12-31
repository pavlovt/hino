// A process that is killed: after the commit and before the outbox hears of it (`committed`), or while a
// relay sends the message and has not noted it (`taken`). outbox-clients.test.ts runs it.
import { createApp } from '../../src/index.js'
import { Outbox } from '../../src/outbox/sql.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { spyQueue } from '../outbox/fixture.js'
import { type ClientName, clientOf } from './outbox-clients.js'

const [, , name, moment] = process.argv
const die = () => {
  process.kill(process.pid, 'SIGKILL')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
}
const client = clientOf(name as ClientName, process.env.HINO_OUTBOX_URL!)
const queue = spyQueue(() => {
  if (moment === 'taken') die()
})
const app = await createApp({ logger: false, plugins: [queues({ adapter: queue.adapter }), client.plugin()] })
const outbox = app.get(Outbox)
const publish = async (tx: unknown) => {
  await client.order(tx, 'tea')
  const { id } = await outbox.in(tx as object).add(createQueue<{ sku: string }>('mails'), { sku: 'tea' })
  process.stdout.write(id)
}
if (moment === 'committed') {
  // The client's own transaction, so that nobody wakes the relay; it dies before the first look finds it.
  await client.begin(publish)
  die()
} else {
  await outbox.transaction(publish)
}
