import { randomUUID } from 'node:crypto'
import { Client as Pg } from 'pg'
import { createApp } from '../../src/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { onPostgres, sql } from '../../src/outbox/sql.js'
import { dialects, outboxStore } from '../../src/outbox/store.js'
import { Relay } from '../../src/outbox/relay.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { createTables, dropTables, memoryLog, spyQueue } from '../outbox/fixture.js'
import { clients, url } from './clients.js'
const pg = new Pg({ connectionString: url })
await pg.connect()
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const mid = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1]!.toFixed(2)
for (const name of Object.keys(clients)) {
  await pg.query(dropTables); await pg.query(createTables)
  // A: a plain insert in the transaction's client, without the check of the transaction's id.
  const it = clients[name]!(1)
  const c = it.client(undefined as never)
  let refused = 0
  const errors = new Set<string>()
  await Promise.all(Array.from({ length: 400 }, (_, n) => it.begin(async (tx) => {
    await it.order(tx, String(n))
    void (async () => {
      for (let k = 0; k < n % 40; k++) await undefined
      await c.runIn(tx, 'insert into outbox_messages (message_id, kind, name, payload, options) values ($1,$2,$3,$4,$5)', [randomUUID(), 'job', 'mails', String(n), '{}'])
    })().catch((e) => { refused++; errors.add(String(e.message).trim().slice(-110)) })
    for (let k = 0; k < (n * 7) % 40; k++) await undefined
    if (n % 2) throw new Error('no')
  }, { maxWait: 60_000, timeout: 60_000 }).catch(() => {})))
  await wait(200)
  const { rows } = await pg.query('select count(*)::int as messages, (count(*) filter (where payload not in (select sku from orders)))::int as orphans from outbox_messages')
  const o = await pg.query('select count(*)::int as n from orders')
  console.log('NAIVE', name, rows[0], 'orders', o.rows[0].n, 'refused', refused, [...errors])
  await it.close()

  // B: costs
  await pg.query('truncate outbox_messages')
  const it2 = clients[name]!(10)
  const c2 = it2.client(undefined as never)
  const store = outboxStore(dialects.PostgreSQL, 'outbox_messages', onPostgres(c2.run))
  const time = async (n: number, work: () => Promise<unknown>) => {
    const l: number[] = []
    for (let i = 0; i < n; i++) { const at = performance.now(); await work(); l.push(performance.now() - at) }
    return mid(l)
  }
  await time(50, () => c2.run('select 1', []))
  console.log('COST', name, 'select 1:', await time(300, () => c2.run('select 1', [])), 'empty claim:', await time(300, () => store.claim({ kind: 'job', taken: [], room: 100, half: 50, claim: 60 })))
  const app = await createApp({ logger: false, plugins: [queues({ adapter: spyQueue().adapter }), outbox({ client: it2.client })] })
  const box = app.get(Outbox)
  const Mails = createQueue<any>('mails')
  console.log('COST', name, 'tx with an order:', await time(300, () => it2.begin((tx) => it2.order(tx, 'x'))),
    'and one in(tx):', await time(300, () => it2.begin(async (tx) => { await it2.order(tx, 'x'); await box.in(tx).add(Mails, {}) })),
    'and transaction():', await time(300, () => box.transaction(async (tx) => { await it2.order(tx, 'x'); await box.in(tx).add(Mails, {}) })))
  await app.close()
  // looks under a stream
  await pg.query('truncate outbox_messages')
  let sent = 0
  const relay = new Relay(store, memoryLog().logger as never, { job: async () => void sent++ })
  const start = performance.now()
  let n = 0
  while (performance.now() - start < 2000) {
    await it2.begin(async (tx) => {
      const run = onPostgres((t, v) => c2.runIn(tx, t, v))
      await store.insertIn(run, await store.transactionId(run), { messageId: String(n++), kind: 'job', name: 'm', payload: null, options: '{}' })
    })
    relay.expect('job')
  }
  const during = relay.looks
  await wait(6000)
  console.log('LOOKS', name, 'published', n, 'in 2 s; looks', during, 'then', relay.looks - during, 'more; sent', sent)
  await relay.flush(); await relay.stop()
  await it2.close()
}
// C: 1000 messages in one statement, and the plan of a claim among 200,000
const store = outboxStore(dialects.PostgreSQL, 'outbox_messages', onPostgres(async (t, v) => (await pg.query(t, [...v])).rows))
let at = performance.now()
await pg.query(`insert into outbox_messages (message_id, kind, name, options, due_at) select n, 'job', 'm', '{}', now() + interval '1 hour' from generate_series(1,200000) n`)
await pg.query('analyze outbox_messages')
at = performance.now(); await store.claim({ kind: 'job', taken: [1, 2], room: 100, half: 50, claim: 60 }); console.log('CLAIM among 200,000 not due:', (performance.now() - at).toFixed(1), 'ms')
await pg.query(`update outbox_messages set due_at = now() - interval '1 hour'`); await pg.query('vacuum analyze outbox_messages')
at = performance.now(); const got = await store.claim({ kind: 'job', taken: [1, 2], room: 100, half: 50, claim: 60 }); console.log('CLAIM among 200,000 due:', (performance.now() - at).toFixed(1), 'ms', got.length)
void sql
await pg.query(dropTables)
await pg.end()
