// Work that outlives its transaction, and savepoints that run at once, on PGlite and on SQLite. What a
// connection that was given back does to others needs a server with a pool: POSTGRES_URL.
import { type SQL, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { drizzle as pglite } from 'drizzle-orm/pglite'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { defineDatabase as onPostgres } from '../../src/drizzle/index.js'
import { defineDatabase as inSqlite } from '../../src/drizzle/sqlite.js'
import { type App, createApp, Injectable } from '../../src/index.js'
import { Consume, createQueue, memoryQueue, Queues, queues } from '../../src/queue/index.js'
import { gate } from '../outbox/fixture.js'
import * as postgresSchema from './schema.js'
import { drivers, newFile, open, removeFiles } from './sqlite.connect.js'
import * as sqliteSchema from './sqlite.schema.js'

const url = process.env.POSTGRES_URL
const over = 'the transaction is over'

const { relations } = postgresSchema
const kinds: [name: string, skip: boolean, connect: () => unknown, sqlite?: boolean][] = [
  ['PGlite', false, () => pglite({ relations })],
  // One connection, so that the next transaction gets the one that was given back.
  ['a PostgreSQL server', !url, () => drizzle({ connection: { connectionString: url!, max: 1 }, relations })],
  ...drivers.flatMap((driver): typeof kinds => [
    [`${driver} in memory`, false, () => open(driver), true],
    [`${driver} in a file`, false, () => open(driver, newFile()), true],
  ]),
]
afterAll(removeFiles)

describe.each(kinds)('a transaction that is over, on %s', (_name, skip, connect, sqlite) => {
  if (skip) {
    test.skip('needs POSTGRES_URL', () => {})
    return
  }
  // The types are PostgreSQL's in both.
  const defineDatabase = (sqlite ? inSqlite : onPostgres) as unknown as typeof onPostgres
  const schema = (sqlite ? sqliteSchema : postgresSchema) as typeof postgresSchema
  const { tags } = schema
  const { Database, Repository } = defineDatabase(
    schema.relations,
    connect as () => ReturnType<typeof pglite<typeof relations>>,
  )
  const execute = (query: SQL) =>
    sqlite
      ? (database.root as unknown as { run(query: SQL): unknown }).run(query)
      : database.root.execute(query)
  const Labels = createQueue<{ id: number }>('labels')

  @Injectable()
  class Tags extends Repository('tags') {
    readonly heard: string[] = []

    @Consume(Labels)
    async label({ id }: { id: number }) {
      this.heard.push(String(this.db === app.get(Database).root))
      await this.insert({ id, label: 'job' })
    }
  }

  let app: App
  let database: InstanceType<typeof Database>
  let store: Tags
  const queue = memoryQueue()
  const ids = async () => (await database.root.select().from(tags)).map(({ id }) => id).sort()

  beforeEach(async () => {
    app = await createApp({
      providers: [Database, Tags],
      plugins: [queues({ adapter: queue })],
      logger: false,
    })
    database = app.get(Database)
    store = app.get(Tags)
    await execute(sql`drop table if exists tags`)
    await execute(sql`create table tags (id integer primary key, label text)`)
  }, 60_000)
  afterEach(async () => {
    await execute(sql`drop table tags`)
    await app.close()
  })

  test('refuses what was started in it and not awaited, with what to do', async () => {
    const go = gate()
    const hooks: string[] = []
    const late: Promise<unknown>[] = []
    await store.transaction(async () => {
      late.push(
        go.opened.then(() => store.insert({ id: 1 })),
        go.opened.then(() => store.transaction(() => store.insert({ id: 2 }))),
        go.opened.then(() => store.afterCommit(() => hooks.push('late'))),
        go.opened.then(async () => [database.inTransaction]),
      )
      store.afterCommit(() => hooks.push('hook'))
    })
    go.open()
    const results = await Promise.allSettled(late)
    expect(results.map((result) => String((result as PromiseRejectedResult).reason ?? 'fine'))).toEqual([
      expect.stringContaining(over),
      expect.stringContaining(over),
      expect.stringContaining(over),
      'fine',
    ])
    expect(await late[3]).toEqual([false])
    expect(hooks).toEqual(['hook'])
    expect(await ids()).toEqual([])
  })

  test('of an inner one that has committed, it goes on in the outer one', async () => {
    const hooks: string[] = []
    const work = (fail: boolean) =>
      store.transaction(async () => {
        const go = gate()
        let late: Promise<unknown> = Promise.resolve()
        await store.transaction(() =>
          store.transaction(async () => {
            late = go.opened.then(async () => {
              expect(database.inTransaction).toBe(true)
              await store.insert({ id: 1 })
              await store.transaction(() => store.insert({ id: 2 }))
              store.afterCommit(() => hooks.push('late'))
            })
          }),
        )
        go.open()
        await late
        expect(hooks).toEqual([])
        if (fail) throw new Error('no')
      })
    await expect(work(true)).rejects.toThrow('no')
    expect([await ids(), hooks]).toEqual([[], []])
    await work(false)
    expect([await ids(), hooks]).toEqual([[1, 2], ['late']])
  })

  test('a write that an inner one takes along when it is rolled back fails the outer one', async () => {
    // One is left by an inner one that has committed, the other is of the outer one itself.
    for (const left of [true, false]) {
      for (const fail of [true, false]) {
        const go = gate()
        const opened = gate()
        const wrote = gate()
        const work = store.transaction(async () => {
          let late: Promise<unknown> = Promise.resolve()
          const write = async () => {
            await go.opened
            await store.insert({ id: 1 })
            wrote.open()
          }
          if (left) {
            await store.transaction(async () => {
              late = write()
            })
          } else late = write()
          const beside = store.transaction(async () => {
            await store.insert({ id: 2 })
            opened.open()
            await wrote.opened
            if (fail) throw new Error('no')
          })
          await opened.opened
          go.open()
          await Promise.allSettled([late, beside])
          await store.insert({ id: 3 })
        })
        if (fail) {
          await expect(work).rejects.toThrow(
            `${sqlite ? 'SQLite' : 'PostgreSQL'} may have undone that work too`,
          )
          expect(await ids()).toEqual([])
        } else {
          await work
          expect(await ids()).toEqual([1, 2, 3])
          await database.root.delete(tags)
        }
      }
    }
  })

  test.each([0, 1])('of an inner one that was rolled back, %i levels up, it is refused', async (levels) => {
    const go = gate()
    let late: Promise<unknown> = Promise.resolve()
    const start = async () => {
      late = go.opened.then(async () => [database.inTransaction, await store.insert({ id: 1 })])
      late.catch(() => {})
    }
    await store.transaction(async () => {
      const undone = store.transaction(async () => {
        await (levels === 0 ? start() : store.transaction(start))
        throw new Error('no')
      })
      await undone.catch(() => {})
      go.open()
      await expect(late).rejects.toThrow('that this code was started in was rolled back')
      await store.insert({ id: 2 })
    })
    expect(await ids()).toEqual([2])
  })

  test('is not that of a callback of afterCommit(), nor of a job of the queue in memory', async () => {
    await store.transaction(async () => {
      store.afterCommit(() => store.transaction(() => store.insert({ id: 1 })))
      await app.get(Queues).add(Labels, { id: 2 })
      await app.get(Queues).add(Labels, { id: 3 }, { delay: 5 })
    })
    await queue.idle()
    expect(store.heard).toEqual(['true', 'true'])
    expect(await ids()).toEqual([1, 2, 3])
  })

  test('two savepoints at once, one of them rolled back: the outer one fails, for a write may be gone', async () => {
    const hooks: string[] = []
    const first = gate()
    const second = gate()
    const failed = store.transaction(async () => {
      store.afterCommit(() => hooks.push('sent'))
      const kept = store.transaction(async () => {
        first.open()
        await second.opened
        await store.insert({ id: 1 })
      })
      await first.opened
      const undone = store.transaction(async () => {
        second.open()
        await kept
        throw new Error('no')
      })
      await undone.catch(() => {})
    })
    await expect(failed).rejects.toThrow('another one, or a query of this one, ran')
    expect(hooks).toEqual([])
    expect(await ids()).toEqual([])
  })

  test('a savepoint that is left running does not touch the transaction after it', async () => {
    const go = gate()
    let left: Promise<unknown> = Promise.resolve()
    const failed = store.transaction(async () => {
      left = store.transaction(async () => {
        await store.insert({ id: 1 })
        await go.opened
      })
      left.catch(() => {})
      await store.transaction(async () => {
        throw new Error('the other one')
      })
    })
    await expect(failed).rejects.toThrow('the other one')
    // On a server this has the connection that the first one gave back.
    await store.transaction(async () => {
      await store.insert({ id: 2 })
      await store
        .transaction(async () => {
          await store.insert({ id: 3 })
          go.open()
          await expect(left).rejects.toThrow(over)
          await store.insert({ id: 4 })
          throw new Error('undo 3 and 4')
        })
        .catch((error: Error) => expect(error.message).toBe('undo 3 and 4'))
    })
    expect(await ids()).toEqual([2])
  })
})
