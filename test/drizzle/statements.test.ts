// How many statements each operation sends, so that it cannot grow unnoticed: the times differ from machine to
// machine, these numbers do not. On PGlite, whose driver sends `begin` and `commit` past the logger, and with
// POSTGRES_URL on a server, where they are counted too.
import { PGlite } from '@electric-sql/pglite'
import { drizzle as onServer } from 'drizzle-orm/node-postgres'
import { drizzle } from 'drizzle-orm/pglite'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createEvent, events, OnEvent } from '../../src/events/index.js'
import { type App, Injectable, inject } from '../../src/index.js'
import { Outbox, outbox, testOutbox } from '../../src/outbox/index.js'
import { createQueue, queues } from '../../src/queue/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { createTables, orders, outboxMessages, relations, spyQueue } from '../outbox/fixture.js'

const Mails = createQueue<{ order: number }>('mails')
const Placed = createEvent<{ order: number }>('order.placed')
const url = process.env.POSTGRES_URL
/** Of its own: another file has the same tables on the same server at the same time. */
const SCHEMA = 'hino_statements'
const connection = { connectionString: url, options: `-c search_path=${SCHEMA}` }

describe.each([
  { name: 'PGlite', around: [] as string[], end: [] as string[] },
  ...(url ? [{ name: 'a server', around: ['begin'], end: ['commit'] }] : []),
])('statements on $name', ({ name, around, end }) => {
  let sent: string[] = []
  const logger = { logQuery: (query: string) => void sent.push(query) }
  let run: (query: string) => Promise<unknown>
  let connect: () => any
  let stop: () => Promise<unknown>
  let app: App
  let service: Orders

  const { Database, Repository } = defineDatabase(relations, () => connect())
  @Injectable()
  class Orders extends Repository('orders') {
    readonly outbox = inject(Outbox)
    @OnEvent(Placed)
    placed() {}
  }

  @Injectable()
  class Handled extends Repository('handled') {}

  beforeAll(async () => {
    if (name === 'PGlite') {
      const client = new PGlite()
      run = (query) => client.exec(query)
      connect = () => drizzle({ client, relations, logger })
      stop = async () => {}
    } else {
      const client = new Client(connection)
      await client.connect()
      await client.query(`drop schema if exists ${SCHEMA} cascade`)
      await client.query(`create schema ${SCHEMA}`)
      run = (query) => client.query(query)
      connect = () => onServer({ connection, relations, logger })
      stop = () => client.end()
    }
    await run(createTables)
    app = await createTestApp({
      logger: false,
      providers: [Database, Orders, Handled],
      plugins: [
        events(),
        queues({ adapter: spyQueue().adapter }),
        outbox({ database: Database, table: outboxMessages }),
      ],
      // Sent by `flush()` alone, so that no look of its own is counted.
      overrides: [testOutbox()],
    })
    service = app.get(Orders)
  }, 60_000)
  beforeEach(async () => {
    await run('truncate orders, outbox_messages restart identity')
    await run("insert into orders (sku) select 'sku-' || n from generate_series(1, 30) n")
  })
  afterAll(async () => {
    await app?.close()
    if (name !== 'PGlite') await run(`drop schema if exists ${SCHEMA} cascade`)
    await stop?.()
  })

  /** The first word of each statement that the work sends. */
  const during = async (work: () => PromiseLike<unknown>) => {
    sent = []
    await work()
    return sent.map((query) => query.trim().split(/\s/)[0]!.toLowerCase())
  }

  const operations: [string, number, () => PromiseLike<unknown>][] = [
    ['findById', 1, () => service.findById(1)],
    ['getById', 1, () => service.getById(1)],
    ['findMany', 1, () => service.findMany({ where: { sku: 'sku-1' } })],
    ['findFirst', 1, () => service.findFirst()],
    ['findOrThrow', 1, () => service.findOrThrow()],
    ['count', 1, () => service.count()],
    ['count with a filter', 1, () => service.count({ sku: 'sku-1' })],
    ['exists', 1, () => service.exists({ sku: 'sku-1' })],
    ['insert', 1, () => service.insert({ sku: 'a' })],
    ['insertMany', 1, () => service.insertMany([{ sku: 'a' }, { sku: 'b' }])],
    ['insertMany of nothing', 0, () => service.insertMany([])],
    ['update', 1, () => service.update(1, { sku: 'a' })],
    ['updateMany', 1, () => service.updateMany({ sku: 'sku-1' }, { sku: 'a' })],
    ['upsert', 1, () => app.get(Handled).upsert({ id: 'message-1' })],
    ['delete', 1, () => service.delete(1)],
    ['deleteMany', 1, () => service.deleteMany({ sku: 'sku-1' })],
    ['paginate', 1, () => service.paginate({ limit: 10, orderBy: 'sku' })],
    ['paginate with a total', 2, () => service.paginate({ limit: 10, orderBy: 'sku', total: true })],
    ['paginateByOffset', 2, () => service.paginateByOffset({ limit: 10, page: 2 })],
    [
      'batches: one for each batch',
      3,
      async () => {
        for await (const _ of service.batches({ size: 10 }));
      },
    ],
  ]
  test.each(operations)('%s: %i', async (_name, count, work) => {
    expect(await during(work)).toHaveLength(count)
  })

  test('a transaction adds begin and commit, and one inside it a savepoint', async () => {
    expect(
      await during(() =>
        service.transaction(async () => {
          await service.getById(1, { lock: 'update' })
          await service.update(1, { sku: 'a' })
        }),
      ),
    ).toEqual([...around, 'select', 'update', ...end])
    expect(
      await during(() => service.transaction(() => service.transaction(() => service.findById(1)))),
    ).toEqual([...around, 'savepoint', 'select', 'release', ...end])
  })

  test('the messages of a transaction are one insert, however many and of whatever kind', async () => {
    const place = (messages: number) =>
      service.transaction(async () => {
        const { id } = (await service.insert({ sku: 'a' }))!
        for (let at = 0; at < messages; at++) {
          await service.outbox.add(Mails, { order: id })
          await service.outbox.emit(Placed, { order: id })
        }
      })
    expect(await during(() => place(0))).toEqual([...around, 'insert', ...end])
    expect(await during(() => place(1))).toEqual([...around, 'insert', 'insert', ...end])
    expect(await during(() => place(50))).toEqual([...around, 'insert', 'insert', ...end])
  })

  test('the relay sends a batch with two statements, and looks with one for each kind', async () => {
    // Jobs, emits and broadcasts.
    expect(await during(() => service.outbox.flush())).toEqual(['with', 'with', 'with'])

    await service.transaction(async () => {
      for (let at = 0; at < 100; at++) await service.outbox.add(Mails, { order: at })
    })
    const statements = await during(() => service.outbox.flush())
    // The second look for jobs finds the end: the first one took as many as it may.
    expect(statements.filter((word) => word !== 'delete')).toEqual(['with', 'with', 'with', 'with'])
    // What has ended at the same time is deleted at once. On a slow machine it may be in two parts.
    expect(statements.length).toBeLessThanOrEqual(6)
    expect(await app.get(Database).db.$count(outboxMessages)).toBe(0)
    expect(await app.get(Database).db.$count(orders)).toBe(30)
  })
})
