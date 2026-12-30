import { spawn } from 'node:child_process'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Client as Pg } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { type App, createApp } from '../../src/index.js'
import { createEvent, EventBus, events } from '../../src/events/index.js'
import { Outbox, outbox, testOutbox } from '../../src/outbox/index.js'
import { Relay as OldRelay } from '../../src/outbox/old/relay.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { createTables, dropTables, memoryLog, outboxMessages, spyQueue } from '../outbox/fixture.js'
import { type Client, clients, url } from './clients.js'

const Mails = createQueue<any>('mails')
const Placed = createEvent<{ sku: string }>('placed')
const pg = new Pg({ connectionString: url })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const left = async () => (await pg.query('select * from outbox_messages order by id')).rows
const orders = async () => (await pg.query('select sku from orders order by id')).rows.map((r) => r.sku)
beforeAll(() => pg.connect())
afterAll(async () => {
  await pg.query(dropTables)
  await pg.end()
})
beforeEach(async () => {
  await pg.query(dropTables)
  await pg.query(createTables)
})
let open: { app: App; it: Client }[] = []
afterEach(async () => {
  for (const { app, it } of open.splice(0)) {
    await app.close()
    await it.close()
  }
})
async function start(name: string, o: { held?: boolean; max?: number; maxAttempts?: number; answer?: any } = {}) {
  const it = clients[name]!(o.max)
  const queue = spyQueue(o.answer)
  const log = memoryLog()
  const app = await createApp({
    logger: log.logger,
    providers: o.held ? [testOutbox()] : [],
    plugins: [
      queues({ adapter: queue.adapter }),
      events(),
      outbox({ client: it.client, ...(o.maxAttempts && { maxAttempts: o.maxAttempts }) }),
    ],
  })
  open.push({ app, it })
  await wait(30) // the first look is over
  const box = app.get(Outbox)
  return { app, it, queue, box, log, skus: () => queue.added.map(({ payload }) => payload.sku) }
}
type Started = Awaited<ReturnType<typeof start>>
const ways: Record<string, (s: Started, work: (tx: any) => Promise<any>, o?: any) => Promise<any>> = {
  'in(tx)': (s, work, o) => s.it.begin(work, o),
  'transaction()': (s, work, o) => s.box.transaction(work, o),
}

describe.each(Object.keys(clients).flatMap((c) => Object.keys(ways).map((w) => [c, w] as const)))('%s, %s', (c, w) => {
  const begin = ways[w]!
  test('commit sends, soon; rollback sends nothing', async () => {
    const s = await start(c)
    for (const hold of [0, 50, 400]) {
      const late: number[] = []
      for (let n = 0; n < (hold ? 5 : 30); n++) {
        const had = s.queue.added.length
        await begin(s, async (tx) => {
          await s.it.order(tx, 'tea')
          await s.box.in(tx).add(Mails, { sku: 'tea' })
          await wait(hold)
          expect(s.queue.added.length).toBe(had)
        })
        const at = performance.now()
        while (s.queue.added.length === had) await new Promise((r) => setImmediate(r))
        late.push(performance.now() - at)
      }
      late.sort((a, b) => a - b)
      console.log(`LATENCY ${c} ${w} open ${hold} ms: median ${late[late.length >> 1]!.toFixed(1)} max ${late.at(-1)!.toFixed(1)} ms`)
    }
    const had = s.queue.added.length
    await expect(begin(s, async (tx) => {
      await s.box.in(tx).add(Mails, { sku: 'no' })
      throw new Error('no')
    })).rejects.toThrow('no')
    await s.box.flush()
    expect(s.queue.added.length).toBe(had)
    expect(await left()).toEqual([])
  }, 60_000)

  test('events, values and undefined', async () => {
    const s = await start(c)
    const heard: unknown[] = []
    s.app.get(EventBus).on(Placed, (e, m) => void heard.push([e, m?.id]))
    const odd = { sku: "é ' \" $1 ? \\ 日本 \u0000 😀", n: 1.5 }
    await begin(s, async (tx) => {
      await s.box.in(tx).emit(Placed, { sku: 'a' })
      await s.box.in(tx).add(Mails, odd)
      await s.box.in(tx).add(Mails, undefined)
    })
    await s.box.flush()
    expect(heard).toEqual([[{ sku: 'a' }, expect.any(String)]])
    expect(s.queue.added.map(({ payload }) => payload)).toEqual([odd, undefined])
  })

  test('not awaited, and the transaction fails a little later each time', async () => {
    const s = await start(c, { held: true })
    const refused: string[] = []
    for (let steps = 0; steps < 80; steps++) {
      const failed = begin(s, async (tx) => {
        s.box.in(tx).add(Mails, { sku: 'orphan' }).catch((e) => refused.push(String(e.message).trim().slice(-90)))
        for (let n = 0; n < steps; n++) await undefined
        if (steps > 60) await wait((steps - 60) / 4)
        throw new Error('no')
      })
      await expect(failed).rejects.toThrow('no')
    }
    await wait(100)
    console.log(`ORPHANS ${c} ${w}:`, (await left()).length, 'refused', refused.length, [...new Set(refused)])
    expect(await left()).toEqual([])
  }, 60_000)

  test('not awaited, one connection that others take next, half of them roll back', async () => {
    const s = await start(c, { held: true, max: 1 })
    let refused = 0
    await Promise.all(Array.from({ length: 200 }, (_, n) =>
      begin(s, async (tx) => {
        await s.it.order(tx, String(n))
        s.box.in(tx).add(Mails, { sku: String(n) }).catch(() => refused++)
        for (let k = 0; k < n % 40; k++) await undefined
        if (n % 2) throw new Error('no')
      }, { maxWait: 30_000, timeout: 30_000 }).catch(() => {}),
    ))
    await wait(100)
    const stored = new Set(await orders())
    const messages = (await left()).map((r) => JSON.parse(r.payload).sku)
    const wrong = messages.filter((sku) => !stored.has(sku))
    console.log(`SHARED ${c} ${w}: orders ${stored.size} messages ${messages.length} refused ${refused} of a rolled back one ${wrong.length}`)
    expect(wrong).toEqual([])
    if (w === 'transaction()') expect(messages.length).toBe(stored.size)
  }, 60_000)

  test('savepoints in SQL', async () => {
    const s = await start(c)
    await begin(s, async (tx) => {
      await s.box.in(tx).add(Mails, { sku: 'outer' })
      await s.it.raw(tx, 'savepoint a')
      await s.box.in(tx).add(Mails, { sku: 'inner' })
      await s.it.raw(tx, 'rollback to savepoint a')
      await s.box.in(tx).add(Mails, { sku: 'after' })
    })
    await s.box.flush()
    expect(s.skus()).toEqual(['outer', 'after'])
  })

  test('a commit that the database refuses', async () => {
    const s = await start(c)
    await pg.query('alter table orders add constraint one unique (sku) deferrable initially deferred')
    await expect(begin(s, async (tx) => {
      await s.it.order(tx, 'x')
      await s.it.order(tx, 'x')
      await s.box.in(tx).add(Mails, { sku: 'x' })
    })).rejects.toThrow()
    await s.box.flush()
    expect(s.skus()).toEqual([])
    // An error that is caught: the transaction is lost, whatever the client says of the commit.
    const said = await begin(s, async (tx) => {
      await s.box.in(tx).add(Mails, { sku: 'y' })
      await s.it.raw(tx, 'select 1/0').catch(() => {})
      return 'resolved'
    }).catch((e) => `rejected: ${String(e.message).slice(0, 80)}`)
    console.log(`CAUGHT ${c} ${w}:`, said)
    await s.box.flush()
    expect(s.skus()).toEqual([])
    expect(await left()).toEqual([])
  })
})

describe.each(Object.keys(clients))('%s', (c) => {
  test('outside of a transaction, and after it', async () => {
    const s = await start(c)
    await expect(s.box.in(s.it.root).add(Mails, { sku: 'x' })).rejects.toThrow('no open transaction')
    await expect(s.box.add(Mails, { sku: 'x' })).rejects.toThrow('does not know the transaction')
    for (const w of Object.values(ways)) {
      let kept: any
      await w(s, async (tx) => {
        kept = tx
        await s.box.in(tx).add(Mails, { sku: 'in' })
      })
      const error = await s.box.in(kept).add(Mails, { sku: 'late' }).then(() => 'WRITTEN', (e) => String(e.message).trim().slice(0, 140))
      console.log(`LATE ${c}:`, error)
    }
    await s.box.flush()
    expect(s.skus()).toEqual(['in', 'in'])
  })

  test('two apps and a relay of today share the table, each message once', async () => {
    const [a, b] = [await start(c), await start(c)]
    const seen: string[] = []
    const db = drizzle(url)
    const old = new OldRelay(db, outboxMessages, memoryLog().logger as never, { job: async (r) => void seen.push(r.messageId) })
    await Promise.all([a, b].flatMap((s) => Object.values(ways).flatMap((begin) => Array.from({ length: 75 }, () =>
      begin(s, async (tx) => {
        for (const n of [1, 2]) await s.box.in(tx).add(Mails, { sku: String(n) })
      }, { maxWait: 30_000, timeout: 30_000 }),
    ))))
    while ((await left()).length) await Promise.all([a.box.flush(), b.box.flush(), old.flush()])
    const ids = [...a.queue.added, ...b.queue.added].map(({ options }) => options.id).concat(seen)
    console.log(`SHARE ${c}: ${a.queue.added.length} ${b.queue.added.length} ${seen.length}`)
    expect(ids).toHaveLength(600)
    expect(new Set(ids).size).toBe(600)
    await old.stop()
    await db.$client.end()
  }, 60_000)

  test('retries, gives up, retry()', async () => {
    let down = true
    const s = await start(c, { maxAttempts: 2, answer: () => { if (down) throw new Error('down') } })
    await s.box.transaction((tx) => s.box.in(tx).add(Mails, { sku: 'x' }))
    await expect.poll(async () => (await left())[0]?.attempts).toBe(1)
    await wait(50)
    const due = await pg.query('select extract(epoch from due_at - now())::float8 as s from outbox_messages')
    expect(due.rows[0].s).toBeLessThan(1.1)
    await pg.query('update outbox_messages set due_at = now()')
    await s.box.flush()
    expect(await s.box.messages({ failed: true })).toMatchObject([{ attempts: 2, failed: { error: 'Error: down' } }])
    down = false
    expect(await s.box.retry()).toBe(1)
    await expect.poll(left).toEqual([])
  })

  test.each(['committed', 'taken'])('killed: %s', async (moment) => {
    const id = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'test/m48/crash.ts', c, moment], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env })
      let out = ''
      child.stdout.on('data', (d) => (out += d))
      child.on('error', reject)
      child.on('close', () => resolve(out))
    })
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await orders()).toEqual(['tea'])
    expect(await left()).toMatchObject([{ message_id: id, attempts: moment === 'taken' ? 1 : 0 }])
    if (moment === 'taken') await pg.query(`update outbox_messages set due_at = due_at - interval '60 seconds'`)
    const s = await start(c)
    await expect.poll(() => s.queue.added.map(({ options }) => options.id), { timeout: 7000 }).toEqual([id])
    await expect.poll(left).toEqual([])
  }, 60_000)

  test('what an error of the table says of the payload', async () => {
    const s = await start(c)
    await pg.query(`alter table outbox_messages add constraint no check (name <> 'mails')`)
    const error = await s.box.transaction((tx) => s.box.in(tx).add(Mails, { sku: 'SECRET' })).catch((e) => e)
    const { inspect } = await import('node:util')
    console.log(`LEAK ${c}:`, inspect(error, { depth: 9 }).includes('SECRET'), String(error.message).trim().slice(0, 200))
  })
})

test('kysely: a savepoint of its own, in a controlled transaction', async () => {
  const s = await start('kysely')
  const trx = await s.it.root.startTransaction().execute()
  await s.box.in(trx).add(Mails, { sku: 'outer' })
  const sp = await trx.savepoint('a').execute()
  await s.box.in(sp).add(Mails, { sku: 'inner' })
  await sp.rollbackToSavepoint('a').execute()
  await s.box.in(trx).add(Mails, { sku: 'after' })
  await trx.commit().execute()
  await expect.poll(s.skus).toEqual(['outer', 'after'])
})

test.each(Object.keys(ways))('prisma: a transaction that times out, %s', async (w) => {
  const s = await start('prisma')
  const said = await ways[w]!(s, async (tx) => {
    await s.it.order(tx, 'slow')
    await s.box.in(tx).add(Mails, { sku: 'before' })
    await wait(400)
    const late = await s.box.in(tx).add(Mails, { sku: 'late' }).then(() => 'WRITTEN', (e) => String(e.message).trim().slice(-160))
    console.log('TIMEOUT publish after it:', late)
  }, { timeout: 150 }).then(() => 'resolved', (e) => `${e.code} ${String(e.message).trim().slice(-160)}`)
  console.log('TIMEOUT', w, said)
  await wait(200)
  await s.box.flush()
  expect(s.skus()).toEqual([])
  expect([await orders(), await left()]).toEqual([[], []])
})
test('prisma: nested $transaction', async () => {
  const s = await start('prisma')
  const said = await s.it.root.$transaction(async (tx: any) => {
    await s.box.in(tx).add(Mails, { sku: 'outer' })
    if (typeof tx.$transaction !== 'function') return 'there is none'
    await tx.$transaction(async (inner: any) => {
      await s.box.in(inner).add(Mails, { sku: 'inner' })
      throw new Error('no')
    }).catch(() => {})
    return 'savepoint'
  }).catch((e: any) => `rejected ${e.message}`)
  await s.box.flush()
  console.log('NESTED prisma:', said, s.skus())
})
