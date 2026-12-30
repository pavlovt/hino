// Way 1: the write over the interface, and the relay of today on Drizzle with a pool of its own.
import { drizzle } from 'drizzle-orm/node-postgres'
import { Client as Pg } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { onPostgres } from '../../src/outbox/sql.js'
import { dialects, outboxStore } from '../../src/outbox/store.js'
import { Relay } from '../../src/outbox/old/relay.js'
import { createTables, dropTables, memoryLog, outboxMessages } from '../outbox/fixture.js'
import { clients, url } from './clients.js'

const pg = new Pg({ connectionString: url })
beforeAll(() => pg.connect())
afterAll(() => pg.end())
beforeEach(async () => {
  await pg.query(dropTables)
  await pg.query(createTables)
})
describe.each(Object.keys(clients))('way 1 with %s', (name) => {
  test('a commit sends, a rollback does not', async () => {
    const it = clients[name]!()
    const { runIn } = it.client(undefined as never)
    const db = drizzle(url)
    const sent: string[] = []
    const relay = new Relay(db, outboxMessages, memoryLog().logger as never, {
      job: async (row) => void sent.push(row.messageId),
    })
    const store = outboxStore(dialects.PostgreSQL, 'outbox_messages', () => Promise.reject(new Error('unused')))
    const publish = async (tx: any, id: string) => {
      const run = onPostgres((text, values) => runIn(tx, text, values))
      const row = { messageId: id, kind: 'job', name: 'mails', payload: '{"a":1}', options: '{}' }
      return store.insertIn(run, await store.transactionId(run), row)
    }
    await it.begin(async (tx) => {
      await it.order(tx, 'tea')
      expect(await publish(tx, 'committed')).toBe(true)
      await relay.flush()
      expect(sent).toEqual([])
    })
    await it
      .begin(async (tx) => {
        await it.order(tx, 'coffee')
        await publish(tx, 'rolled back')
        throw new Error('no')
      })
      .catch(() => {})
    await relay.flush()
    expect(sent).toEqual(['committed'])
    expect((await pg.query('select sku from orders')).rows).toEqual([{ sku: 'tea' }])
    expect((await pg.query('select * from outbox_messages')).rows).toEqual([])
    const open = await pg.query("select count(*)::int as n from pg_stat_activity where datname = 'postgres' and backend_type = 'client backend'")
    console.log(name, 'connections with the second pool:', open.rows[0].n - 1)
    await relay.stop()
    await db.$client.end()
    await it.close()
  })
})
