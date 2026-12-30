import { createApp } from '../../src/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { spyQueue } from '../outbox/fixture.js'
import { clients } from './clients.js'

const [, , name, moment] = process.argv
const die = () => {
  process.kill(process.pid, 'SIGKILL')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
}
const it = clients[name!]!()
const queue = spyQueue(() => {
  if (moment === 'taken') die()
})
const app = await createApp({ plugins: [queues({ adapter: queue.adapter }), outbox({ client: it.client })] })
const box = app.get(Outbox)
// The client's own transaction resolves first, and the process dies before the outbox hears of it.
const connection = it.client(undefined as never)
if (moment === 'committed') {
  await connection.transaction(async (tx: any) => {
    await it.order(tx, 'tea')
    const { id } = await box.in(tx).add(createQueue<any>('mails'), { sku: 'tea' })
    process.stdout.write(id)
    // Its looks start at once: none may have found it before the kill.
  })
  die()
} else {
  await box.transaction(async (tx: any) => {
    await it.order(tx, 'tea')
    const { id } = await box.in(tx).add(createQueue<any>('mails'), { sku: 'tea' })
    process.stdout.write(id)
    await new Promise((r) => setTimeout(r, 50))
  })
}
