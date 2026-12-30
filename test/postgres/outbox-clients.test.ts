// The outbox over a client, on a server of PostgreSQL: Kysely, Prisma and a connection written by hand, each
// with `in(tx)` in the client's own transaction and with `Outbox.transaction()`. Skipped without
// POSTGRES_URL, as the `postgres` job of CI runs it.
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { inspect } from 'node:util'
import { drizzle } from 'drizzle-orm/node-postgres'
import { CamelCasePlugin } from 'kysely'
import { Client as Pg } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createEvent, EventBus, events } from '../../src/events/index.js'
import { type App, createApp, type Plugin } from '../../src/index.js'
import { Outbox as DrizzleOutbox, outbox as drizzleOutbox } from '../../src/outbox/index.js'
import { Outbox, sqlOutbox, testOutbox } from '../../src/outbox/sql.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { memoryLog, outboxMessages, relations, spyQueue } from '../outbox/fixture.js'
import {
  CLIENTS,
  type Client,
  type ClientName,
  clientOf,
  kyselyClient,
  pgClient,
  prismaClient,
} from './outbox-clients.js'

const server = process.env.POSTGRES_URL
/** A database of its own: the other tests have tables of the same names. */
const DATABASE = 'hino_outbox_clients'
const url = server ? Object.assign(new URL(server), { pathname: `/${DATABASE}` }).toString() : ''

/** The SQL of the guide, for an application without Drizzle Kit: the tests make their table with it. */
const tableSql = () => {
  const guide = readFileSync(new URL('../../docs/outbox.md', import.meta.url), 'utf8')
  const found = /### Without Drizzle[\s\S]*?```sql\n([\s\S]*?)```/.exec(guide.replaceAll('\r\n', '\n'))
  if (!found) throw new Error('docs/outbox.md has no SQL under "Without Drizzle"')
  return found[1]!
}

const Mails = createQueue<any>('mails')
const Placed = createEvent<{ sku: string }>('placed')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.skipIf(!server)('the outbox over a client, on a server of PostgreSQL', () => {
  const pg = new Pg({ connectionString: url })
  const left = async () => (await pg.query('select * from outbox_messages order by id')).rows
  const orders = async () => (await pg.query('select sku from orders order by id')).rows.map((r) => r.sku)
  const messages = async () => (await left()).map((row) => JSON.parse(row.payload).sku as string)

  beforeAll(async () => {
    const admin = new Pg({ connectionString: server })
    await admin.connect()
    await admin.query(`drop database if exists ${DATABASE} with (force)`)
    await admin.query(`create database ${DATABASE}`)
    await admin.end()
    await pg.connect()
  })
  afterAll(async () => {
    await pg.end()
    const admin = new Pg({ connectionString: server })
    await admin.connect()
    await admin.query(`drop database if exists ${DATABASE} with (force)`)
    await admin.end()
  })
  beforeEach(async () => {
    await pg.query('drop table if exists orders, outbox_messages')
    await pg.query(
      'create table orders (id integer primary key generated always as identity, sku text not null)',
    )
    await pg.query(tableSql())
  })
  const open: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    // The app first, for its relay uses the client.
    for (const close of open.splice(0)) await close()
  })

  interface Options {
    held?: boolean
    max?: number
    maxAttempts?: number
    answer?: Parameters<typeof spyQueue>[0]
    plugins?: Plugin[]
    client?: Client
  }
  async function start(name: ClientName, options: Options = {}) {
    const client = options.client ?? clientOf(name, url, options.max)
    open.push(() => client.close())
    const queue = spyQueue(options.answer)
    const log = memoryLog()
    const app = await createApp({
      logger: log.logger,
      providers: options.held ? [testOutbox()] : [],
      plugins: [
        queues({ adapter: queue.adapter }),
        events(),
        client.plugin({ ...(options.maxAttempts && { maxAttempts: options.maxAttempts }) }),
        ...(options.plugins ?? []),
      ],
    })
    open.unshift(() => app.close())
    await wait(30) // the first look is over
    const box = app.get(Outbox)
    const skus = () => queue.added.map(({ payload }) => payload.sku as string)
    return { app, client, queue, box, log, skus }
  }
  type Started = Awaited<ReturnType<typeof start>>

  const WAYS = {
    'in(tx)': (s: Started, work: (tx: any) => Promise<any>, options?: unknown) =>
      s.client.begin(work, options),
    // Prisma waits 2 seconds for a connection when it is not told more, and the others do not read this.
    'transaction()': (s: Started, work: (tx: any) => Promise<any>, options?: unknown) =>
      s.box.transaction(work, options ?? { maxWait: 30_000, timeout: 30_000 }),
  }
  const matrix = CLIENTS.flatMap((client) =>
    (Object.keys(WAYS) as (keyof typeof WAYS)[]).map((way) => [client, way] as const),
  )

  describe.each(matrix)('%s, %s', (name, way) => {
    const begin = WAYS[way]
    const add = (s: Started, tx: unknown, sku: string) => s.box.in(tx as object).add(Mails, { sku })

    test('a commit sends soon, and only after it', async () => {
      const s = await start(name)
      for (const hold of [0, 100]) {
        const had = s.queue.added.length
        await begin(s, async (tx) => {
          await s.client.order(tx, 'tea')
          await add(s, tx, 'tea')
          await wait(hold)
          expect(s.queue.added.length).toBe(had)
        })
        // Far below the 5 seconds of the looks that need no commit of this process.
        await expect.poll(() => s.queue.added.length, { timeout: 2_000 }).toBe(had + 1)
      }
      await expect.poll(left).toEqual([])
    })

    test('a rollback by a throw, or by a statement that fails later, sends nothing', async () => {
      const s = await start(name)
      await expect(
        begin(s, async (tx) => {
          await s.client.order(tx, 'tea')
          await add(s, tx, 'tea')
          throw new Error('no')
        }),
      ).rejects.toThrow('no')
      await expect(
        begin(s, async (tx) => {
          await add(s, tx, 'coffee')
          await s.client.raw(tx, 'select 1/0')
        }),
      ).rejects.toThrow()
      // The application swallows the error: PostgreSQL rolls back at the commit all the same.
      await begin(s, async (tx) => {
        await s.client.order(tx, 'milk')
        await add(s, tx, 'milk')
        await s.client.raw(tx, 'select 1/0').catch(() => {})
      }).catch(() => {})
      // A constraint that is checked at the commit.
      await pg.query('alter table orders add constraint one unique (sku) deferrable initially deferred')
      await expect(
        begin(s, async (tx) => {
          await s.client.order(tx, 'x')
          await s.client.order(tx, 'x')
          await add(s, tx, 'x')
        }),
      ).rejects.toThrow()
      await s.box.flush()
      expect([await orders(), await left(), s.skus()]).toEqual([[], [], []])
    })

    test('after the transaction ended nothing is written, also while another one runs', async () => {
      const s = await start(name, { max: 1 })
      let kept: unknown
      await begin(s, async (tx) => {
        kept = tx
        await add(s, tx, 'in')
      })
      const late = () => add(s, kept, 'late')
      await expect(late()).rejects.toThrow('hino: outbox.in(tx)')
      // The only connection is in another transaction: the late call must not join it.
      await begin(s, async (tx) => {
        await s.client.order(tx, 'other')
        await expect(late()).rejects.toThrow('hino: outbox.in(tx)')
      })
      // One that was rolled back.
      await begin(s, async (tx) => {
        kept = tx
        throw new Error('no')
      }).catch(() => {})
      await expect(late()).rejects.toThrow('hino: outbox.in(tx)')
      await s.box.flush()
      expect([s.skus(), await left()]).toEqual([['in'], []])
    })

    test('outside of a transaction nothing is written', async () => {
      const s = await start(name, { held: true })
      await expect(add(s, s.client.root, 'x')).rejects.toThrow('hino: outbox.in(tx)')
      await expect(s.box.add(Mails, { sku: 'x' })).rejects.toThrow('use outbox.in(tx)')
      await expect(s.box.in(s.client.root as object).emit(Placed, { sku: 'x' })).resolves.toBeUndefined()
      s.app.get(EventBus).on(Placed, () => {})
      await expect(s.box.in(s.client.root as object).emit(Placed, { sku: 'x' })).rejects.toThrow(
        'hino: outbox.in(tx)',
      )
      expect(await left()).toEqual([])
    })

    test('a write that nobody awaits, in a transaction that fails: never a message without its data', async () => {
      const s = await start(name, { held: true })
      const refused: unknown[] = []
      for (let steps = 0; steps < 60; steps++) {
        await expect(
          begin(s, async (tx) => {
            add(s, tx, 'orphan').catch((error) => refused.push(error))
            for (let n = 0; n < steps; n++) await undefined
            if (steps > 40) await wait((steps - 40) / 4)
            throw new Error('no')
          }),
        ).rejects.toThrow('no')
      }
      await wait(100)
      expect(await left()).toEqual([])
    }, 60_000)

    test('many at once on few connections: the messages of those that committed, and no other', async () => {
      const s = await start(name, { held: true, max: 3 })
      await Promise.all(
        Array.from({ length: 150 }, (_, n) =>
          begin(s, async (tx) => {
            await s.client.order(tx, String(n))
            await add(s, tx, String(n))
            for (let k = 0; k < n % 30; k++) await undefined
            if (n % 3 === 0) throw new Error('no')
          }).catch(() => {}),
        ),
      )
      const stored = (await orders()).sort()
      expect(stored).toHaveLength(100)
      expect((await messages()).sort()).toEqual(stored)
    }, 60_000)

    test('two at once: each has its own messages, and one can roll back', async () => {
      const s = await start(name, { held: true })
      let secondAdded!: () => void
      let firstDone!: () => void
      const added = new Promise<void>((resolve) => (secondAdded = resolve))
      const done = new Promise<void>((resolve) => (firstDone = resolve))
      const first = begin(s, async (tx) => {
        await add(s, tx, 'a1')
        await added
        await add(s, tx, 'a2')
      }).finally(firstDone)
      const second = begin(s, async (tx) => {
        await add(s, tx, 'b1')
        secondAdded()
        await done
        throw new Error('no')
      })
      await first
      await expect(second).rejects.toThrow('no')
      expect(await messages()).toEqual(['a1', 'a2'])
    })

    test('a savepoint that is rolled back takes its messages with it', async () => {
      const s = await start(name)
      await begin(s, async (tx) => {
        await add(s, tx, 'outer')
        await s.client.raw(tx, 'savepoint a')
        await add(s, tx, 'inner')
        await s.client.raw(tx, 'rollback to savepoint a')
        await add(s, tx, 'after')
      })
      await s.box.flush()
      expect(s.skus()).toEqual(['outer', 'after'])
    })

    test('events, and what JSON has of the values', async () => {
      const s = await start(name)
      const heard: unknown[] = []
      s.app.get(EventBus).on(Placed, (event, message) => void heard.push([event, message?.id]))
      const odd = { sku: 'é \' " $1 ? \\ 日本 😀', n: 1.5 }
      await begin(s, async (tx) => {
        await s.box.in(tx).emit(Placed, { sku: 'a' })
        await s.box.in(tx).add(Mails, odd)
        await s.box.in(tx).add(Mails, undefined)
        await s.box.in(tx).broadcast('other', { sku: 'b' })
      })
      await s.box.flush()
      expect(heard).toEqual([[{ sku: 'a' }, expect.any(String)]])
      expect(s.queue.added.map(({ payload }) => payload)).toEqual([odd, undefined])
      expect(await left()).toEqual([])
    })
  })

  describe.each(CLIENTS)('%s', (name) => {
    test('transaction() waits for what was not awaited, and fails with it', async () => {
      const s = await start(name, { held: true, max: 1 })
      await s.box.transaction(async (tx) => {
        await s.client.order(tx, 'tea')
        s.box.in(tx).add(Mails, { sku: 'one' })
        s.box.in(tx).add(Mails, { sku: 'two' })
      })
      expect(await messages()).toEqual(['one', 'two'])
      await pg.query(`alter table outbox_messages add constraint no check (name <> 'mails') not valid`)
      // Also when the call is caught: the message could not be written.
      for (const awaited of [true, false]) {
        await expect(
          s.box.transaction(async (tx) => {
            await s.client.order(tx, 'lost')
            const call = s.box.in(tx).add(Mails, { sku: 'lost' })
            if (awaited) await call.catch(() => {})
          }),
        ).rejects.toThrow()
      }
      expect(await orders()).toEqual(['tea'])
      expect(await messages()).toEqual(['one', 'two'])
    })

    test('an error of the table does not quote the payload', async () => {
      const s = await start(name)
      await pg.query(`alter table outbox_messages add constraint no check (name <> 'mails')`)
      const error = await s.box
        .transaction((tx) => s.box.in(tx).add(Mails, { sku: 'SECRET' }))
        .catch((error: unknown) => error)
      expect(String((error as Error).message)).toContain('hino: outbox.in(tx)')
      expect(inspect(error, { depth: 9 })).not.toContain('SECRET')
      expect(inspect(s.log.lines, { depth: 9 })).not.toContain('SECRET')
    })

    test('two relays and one of Drizzle share the table: each message once, never twice at a time', async () => {
      const busy = new Set<string>()
      const sent: string[] = []
      let overlapped = 0
      const send = async (id: string) => {
        if (busy.has(id)) overlapped++
        busy.add(id)
        await wait(Math.random() * 5)
        busy.delete(id)
        sent.push(id)
      }
      const answer = ({ options }: { options: { id?: string } }) => send(options.id!)
      const [a, b] = [await start(name, { answer }), await start(name, { answer })]
      // The same table by the outbox of hinojs/drizzle, in an app of its own.
      const { Database } = defineDatabase(relations, () => drizzle(url, { relations }))
      const third = spyQueue(answer)
      const old = await createApp({
        logger: false,
        providers: [Database],
        plugins: [
          queues({ adapter: third.adapter }),
          drizzleOutbox({ database: Database, table: outboxMessages }),
        ],
      })
      open.unshift(() => old.close())
      await Promise.all(
        [a, b].flatMap((s) =>
          Object.values(WAYS).flatMap((begin) =>
            Array.from({ length: 50 }, () =>
              begin(s, async (tx) => {
                for (const sku of ['1', '2', '3']) await s.box.in(tx).add(Mails, { sku })
              }),
            ),
          ),
        ),
      )
      for (let round = 0; (await left()).length > 0 && round < 100; round++) {
        await Promise.all([a.box.flush(), b.box.flush(), old.get(DrizzleOutbox).flush()])
      }
      expect(overlapped).toBe(0)
      expect(sent).toHaveLength(600)
      expect(new Set(sent).size).toBe(600)
      expect(a.queue.added.length).toBeGreaterThan(0)
      expect(third.added.length).toBeGreaterThan(0)
    }, 60_000)

    test('a message that fails is tried again, given up after maxAttempts, and sent again by retry()', async () => {
      let down = true
      const s = await start(name, {
        maxAttempts: 2,
        answer: () => {
          if (down) throw new Error('down')
        },
      })
      await s.box.transaction((tx) => s.box.in(tx).add(Mails, { sku: 'x' }))
      // Taken once, and then noted as failed: due again within a second, not when the claim of 60 ends.
      const dueIn = async () => {
        const found = await pg.query(
          'select attempts, extract(epoch from due_at - now())::float8 as s from outbox_messages',
        )
        return found.rows[0]?.attempts === 1 && found.rows[0].s < 1.1
      }
      await expect.poll(dueIn).toBe(true)
      await pg.query('update outbox_messages set due_at = now()')
      await s.box.flush()
      expect(await s.box.messages({ failed: true })).toMatchObject([
        { attempts: 2, failed: { error: 'Error: down' } },
      ])
      expect(await s.box.messages({ failed: false })).toEqual([])
      down = false
      expect(await s.box.retry()).toBe(1)
      await expect.poll(left).toEqual([])
    })

    test.each(['committed', 'taken'] as const)(
      'a process that is killed: %s',
      async (moment) => {
        const id = await new Promise<string>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ['--import', 'tsx', 'test/postgres/outbox-crash.ts', name, moment],
            { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HINO_OUTBOX_URL: url } },
          )
          let out = ''
          child.stdout.on('data', (data) => (out += data))
          child.on('error', reject)
          child.on('close', () => resolve(out))
        })
        expect(id).toMatch(/^[0-9a-f-]{36}$/)
        expect(await orders()).toEqual(['tea'])
        expect(await left()).toMatchObject([{ message_id: id }])
        // As if the claim of the dead process had run out.
        await pg.query(`update outbox_messages set due_at = now() - interval '1 second'`)
        const s = await start(name)
        await expect
          .poll(() => s.queue.added.map(({ options }) => options.id), { timeout: 7_000 })
          .toEqual([id])
        await expect.poll(left).toEqual([])
      },
      60_000,
    )
  })

  describe('what is one client’s own', () => {
    test('kysely: a controlled transaction with its savepoints', async () => {
      const client = kyselyClient(url)
      const s = await start('kysely', { client })
      const trx = await client.db.startTransaction().execute()
      await s.box.in(trx).add(Mails, { sku: 'outer' })
      const inner = await trx.savepoint('a').execute()
      await s.box.in(inner).add(Mails, { sku: 'inner' })
      await inner.rollbackToSavepoint('a').execute()
      await s.box.in(trx).add(Mails, { sku: 'after' })
      await trx.commit().execute()
      await expect(s.box.in(trx).add(Mails, { sku: 'late' })).rejects.toThrow('hino: outbox.in(tx)')
      await expect.poll(s.skus, { timeout: 7_000 }).toEqual(['outer', 'after'])
    })

    test('kysely: the plugins of the application do not rename the columns, and the isolation level is kept', async () => {
      const client = kyselyClient(url, 10, [new CamelCasePlugin()])
      const s = await start('kysely', { client })
      let level: unknown
      await s.box.transaction(
        async (tx) => {
          level = (await client.raw(tx, 'show transaction_isolation')) as unknown
          await s.box.in(tx).add(Mails, { sku: 'camel' })
        },
        { isolationLevel: 'serializable' },
      )
      expect(level).toMatchObject({ rows: [{ transactionIsolation: 'serializable' }] })
      await expect.poll(s.skus).toEqual(['camel'])
      await expect.poll(left).toEqual([])
    })

    test('prisma: a transaction that times out, both ways', async () => {
      const s = await start('prisma')
      for (const begin of Object.values(WAYS)) {
        const late: unknown[] = []
        await expect(
          begin(
            s,
            async (tx) => {
              await s.client.order(tx, 'slow')
              await s.box.in(tx).add(Mails, { sku: 'before' })
              await wait(500)
              await s.box
                .in(tx)
                .add(Mails, { sku: 'late' })
                .catch((error) => late.push(error))
            },
            { timeout: 150 },
          ),
        ).rejects.toThrow()
        await wait(600)
        expect(late).toHaveLength(1)
      }
      await s.box.flush()
      expect([await orders(), await left(), s.skus()]).toEqual([[], [], []])
    })

    test('prisma: a $transaction inside of one, as this version of Prisma has it', async () => {
      const client = prismaClient(url)
      const s = await start('prisma', { client })
      let nested = false
      await client.db.$transaction(async (tx) => {
        await s.box.in(tx).add(Mails, { sku: 'outer' })
        const inside = (tx as any).$transaction
        if (typeof inside !== 'function') return
        nested = true
        await inside
          .call(tx, async (inner: object) => {
            await s.box.in(inner).add(Mails, { sku: 'inner' })
            throw new Error('no')
          })
          .catch(() => {})
      })
      await s.box.flush()
      // A nested one is a savepoint: its message goes with its rollback.
      expect(s.skus()).toEqual(['outer'])
      expect(typeof nested).toBe('boolean')
    })

    test('a connection written by hand: a nested transaction() with the same object', async () => {
      const inner = pgClient(url)
      let nest = false
      let current: any
      const client: Client = {
        ...inner,
        plugin: (options) =>
          sqlOutbox({
            connect: () => ({
              run: async (text, values) => (await pg.query(text, [...values])).rows,
              runIn: async (tx: any, text, values) => (await tx.connection.query(text, [...values])).rows,
              transaction: async (work) => {
                if (!nest) return inner.begin(work)
                // As a savepoint of the same connection.
                return work(current)
              },
            }),
            ...options,
          }),
      }
      const s = await start('pg', { client, held: true })
      await s.box.transaction(async (tx: any) => {
        current = tx
        nest = true
        await s.box.transaction((same: any) => s.box.in(same).add(Mails, { sku: 'inner' }))
        nest = false
        await s.box.in(tx).add(Mails, { sku: 'outer' })
      })
      expect(await messages()).toEqual(['inner', 'outer'])
    })
  })

  describe('what stops the boot', () => {
    const boot = (...plugins: Plugin[]) =>
      createApp({ logger: false, plugins: [queues({ adapter: spyQueue().adapter }), ...plugins] })
    const usable = () => {
      const client = kyselyClient(url)
      open.push(() => client.close())
      return client
    }

    test.each(CLIENTS)('%s: no table, or one that lacks a column', async (name) => {
      const client = clientOf(name, url)
      open.push(() => client.close())
      await expect(boot(client.plugin({ table: 'nothing_here' }))).rejects.toThrow(
        /hino: \w+Outbox\(\): there is no table nothing_here/,
      )
      await pg.query('alter table outbox_messages drop column tried')
      await expect(boot(client.plugin())).rejects.toThrow(/the table outbox_messages has no column tried/)
    })

    test('a connection to another database than PostgreSQL', async () => {
      const sqlite = new DatabaseSync(':memory:')
      await expect(
        boot(
          sqlOutbox({
            connect: () => ({
              run: async (text) => sqlite.prepare(text).all() as Record<string, unknown>[],
              runIn: async () => [],
              transaction: async (work) => work({}),
            }),
          }),
        ),
      ).rejects.toThrow('hino: sqlOutbox(): the outbox over a client is for PostgreSQL')
      sqlite.close()
    })

    test('what is no connection, and what is missing', async () => {
      expect(() => sqlOutbox({} as never)).toThrow('`connect` is a function')
      await expect(boot(sqlOutbox({ connect: () => ({}) as never }))).rejects.toThrow('has no function `run`')
      const { kyselyOutbox } = await import('../../src/outbox/kysely.js')
      const { prismaOutbox } = await import('../../src/outbox/prisma.js')
      expect(() => kyselyOutbox({} as never)).toThrow('`db` is a function')
      expect(() => prismaOutbox({} as never)).toThrow('`db` is a function')
      await expect(boot(kyselyOutbox({ db: () => undefined as never }))).rejects.toThrow(
        'did not give a Kysely instance',
      )
      await expect(boot(prismaOutbox({ db: () => ({}) as never }))).rejects.toThrow(
        'did not give a PrismaClient',
      )
      const client = usable()
      expect(() => client.plugin({ maxAttempts: 0.5 })).toThrow('hino: kyselyOutbox(): `maxAttempts`')
      expect(() => client.plugin({ table: '' })).toThrow('hino: kyselyOutbox(): `table`')
      await expect(boot(client.plugin(), pgClient(url).plugin())).rejects.toThrow(
        'the plugins "kyselyOutbox" and "sqlOutbox" both provide Outbox',
      )
    })

    test('in(tx) with a database of hinojs/drizzle', async () => {
      const { Database } = defineDatabase(relations, () => drizzle(url, { relations }))
      const app: App = await createApp({
        logger: false,
        providers: [Database],
        plugins: [
          queues({ adapter: spyQueue().adapter }),
          drizzleOutbox({ database: Database, table: outboxMessages }),
        ],
      })
      open.unshift(() => app.close())
      const box = app.get(DrizzleOutbox)
      await expect(box.in({}).add(Mails, {})).rejects.toThrow('without in()')
      await expect(box.transaction(async () => {})).rejects.toThrow('use transaction() of the database')
    })
  })

  test('the SQL of the guide makes the table of outboxTable()', async () => {
    const describeTable = async () => ({
      columns: (
        await pg.query(`select column_name, data_type, is_nullable, column_default, identity_generation
          from information_schema.columns where table_name = 'outbox_messages' order by ordinal_position`)
      ).rows,
      indexes: (
        await pg.query(
          `select indexdef from pg_indexes where tablename = 'outbox_messages' order by indexname`,
        )
      ).rows,
    })
    const documented = await describeTable()
    // What Drizzle Kit wrote for outboxTable() in the example of the outbox.
    const folder = new URL('../../examples/outbox/migrations/', import.meta.url)
    const [migration] = readdirSync(folder)
    const statements = readFileSync(new URL(`${migration}/migration.sql`, folder), 'utf8')
      .split('--> statement-breakpoint')
      .filter((statement) => statement.includes('outbox_messages'))
    await pg.query('drop table outbox_messages')
    for (const statement of statements) await pg.query(statement)
    expect(documented).toEqual(await describeTable())
  })
})
