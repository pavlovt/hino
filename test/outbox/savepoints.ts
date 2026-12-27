// What becomes of the messages when a transaction has others inside it. PGlite and a PostgreSQL
// server both run these: outbox.test.ts and ../drizzle/outbox.test.ts.
import { expect, test } from 'vitest'
import { z } from 'zod'
import type { DatabaseService } from '../../src/drizzle/index.js'
import type { Outbox } from '../../src/outbox/index.js'
import { createQueue } from '../../src/queue/index.js'
import { orders, type relations } from './database.js'
import { gate } from './fixture.js'

const Mails = createQueue('mails', z.object({ sku: z.string() }))
const bad = { sku: 7 as never }

/** `start` gives an app that keeps its messages: `testOutbox()`. */
export function savepointTests(
  start: () => Promise<{ database: DatabaseService<typeof relations>; box: Outbox }>,
): void {
  const setUp = async () => {
    const { database, box } = await start()
    return {
      database,
      box,
      add: (sku: string) => box.add(Mails, { sku }),
      order: (sku: string) => database.db.insert(orders).values({ sku }),
      fail: () =>
        database.transaction(async () => {
          await database.db.insert(orders).values({ sku: 'undone' })
          throw new Error('no')
        }),
      sent: async () => (await box.messages()).map(({ payload }) => (payload as { sku: string }).sku),
      stored: async () => (await database.root.select().from(orders)).map(({ sku }) => sku).sort(),
    }
  }

  test('a savepoint that is rolled back beside an add() does not take that message', async () => {
    const { database, box, add, sent } = await setUp()
    const [job] = await database.transaction(() =>
      Promise.all([add('kept'), database.transaction(() => box.add(Mails, bad)).catch(() => {})]),
    )
    expect(await box.messages()).toMatchObject([{ id: job.id }])
    expect(await sent()).toEqual(['kept'])
  })

  test('nor does one that is opened and rolled back before that add() was awaited', async () => {
    const { database, add, fail, sent, stored } = await setUp()
    await database.transaction(async () => {
      const written = add('kept')
      await fail().catch(() => {})
      await written
    })
    expect([await sent(), await stored()]).toEqual([['kept'], []])
  })

  test('a savepoint can wait for an add() of the transaction it is in', async () => {
    const { database, box, add, sent } = await setUp()
    const checked = gate()
    const Slow = createQueue(
      'slow',
      z.object({ sku: z.string() }).refine(() => checked.opened.then(() => true)),
    )
    await database.transaction(async () => {
      const outer = box.add(Slow, { sku: 'outer' })
      await database.transaction(async () => {
        await add('inner')
        checked.open()
        await outer
      })
    })
    expect((await sent()).sort()).toEqual(['inner', 'outer'])
  })

  test('savepoints inside savepoints: each takes its own with it, and those in it', async () => {
    const { database, add, order, fail, sent, stored } = await setUp()
    await database.transaction(async () => {
      await add('a')
      await database.transaction(async () => {
        await order('b')
        await add('b')
        await fail().catch(() => {})
        await database.transaction(() => add('c'))
      })
      await database
        .transaction(async () => {
          await order('d')
          await database.transaction(() => add('d'))
          throw new Error('no')
        })
        .catch(() => {})
    })
    expect([await sent(), await stored()]).toEqual([['a', 'b', 'c'], ['b']])
  })

  test("a savepoint of Drizzle's own takes its messages and callbacks with it", async () => {
    const { database, add, sent, stored } = await setUp()
    const ran: string[] = []
    await database.transaction(async (tx) => {
      await add('kept')
      for (const own of [tx, database.db]) {
        await own
          .transaction(async (inner) => {
            await inner.insert(orders).values({ sku: 'undone' })
            await add('undone')
            await inner.transaction(() => add('undone too'))
            database.afterCommit(() => ran.push('undone'))
            throw new Error('no')
          })
          .catch(() => {})
      }
      await tx.transaction(async (inner) => {
        // The savepoint is what the repositories use in it.
        expect(database.db).toBe(inner)
        await add('inner')
        database.afterCommit(() => ran.push('inner'))
      })
    })
    expect([await sent(), await stored(), ran]).toEqual([['kept', 'inner'], [], ['inner']])
  })

  test('several savepoints at once keep their messages when all succeed', async () => {
    const { database, add, order, sent, stored } = await setUp()
    const skus = ['a', 'b', 'c']
    await database.transaction(() =>
      Promise.all(
        skus.map((sku) =>
          database.transaction(async () => {
            await order(sku)
            await add(sku)
          }),
        ),
      ),
    )
    expect([(await sent()).sort(), await stored()]).toEqual([skus, skus])
  })

  test('after several at once, one that is rolled back alone is no problem', async () => {
    const { database, add, fail, sent } = await setUp()
    await database.transaction(async () => {
      await Promise.all(['a', 'b'].map((sku) => database.transaction(() => add(sku))))
      await fail().catch(() => {})
    })
    expect((await sent()).sort()).toEqual(['a', 'b'])
  })

  test('several at once, one of them rolled back: an error, for the database has mixed them up', async () => {
    const { database, add, order, fail, sent, stored } = await setUp()
    const one = (sku: string) =>
      database.transaction(async () => {
        await order(sku)
        await add(sku)
      })
    await expect(database.transaction(() => Promise.all([one('a'), fail().catch(() => {})]))).rejects.toThrow(
      'ran beside it',
    )
    // The one that is rolled back is a level deeper.
    const done = gate()
    const failed = database.transaction(() =>
      Promise.all([
        database.transaction(async () => {
          await add('a')
          await done.opened
        }),
        database.transaction(() => fail().catch(() => {})).then(done.open),
      ]),
    )
    await expect(failed).rejects.toThrow('ran beside it')
    // The message comes afterwards, a level higher.
    const after = database.transaction(async () => {
      await database.transaction(() =>
        Promise.all([database.transaction(() => order('a')), fail().catch(() => {})]),
      )
      await add('a')
    })
    await expect(after).rejects.toThrow('ran beside it')
    expect([await sent(), await stored()]).toEqual([[], []])
    // One after the other is fine, and after it the transaction goes on.
    await database.transaction(async () => {
      await one('a')
      await fail().catch(() => {})
      await one('b')
    })
    expect(await sent()).toEqual(['a', 'b'])
  })

  test('a savepoint that nobody awaits fails the transaction when there are messages', async () => {
    const { database, add, order, sent, stored } = await setUp()
    const go = gate()
    let inner: Promise<unknown> = Promise.resolve()
    const failed = database.transaction(async () => {
      await order('a')
      await add('a')
      inner = database.transaction(() => go.opened).catch(() => {})
    })
    await expect(failed).rejects.toThrow('a transaction() inside this one still runs')
    go.open()
    await inner
    expect([await sent(), await stored()]).toEqual([[], []])
  })

  test('an add() that comes after its savepoint has ended is one of the outer transaction', async () => {
    const { database, add, sent } = await setUp()
    const over = gate()
    let late: Promise<unknown> = Promise.resolve()
    await database.transaction(async () => {
      await database.transaction(async () => {
        late = over.opened.then(() => add('late'))
        late.catch(() => {})
        await add('a')
      })
      over.open()
      await late
    })
    expect(await sent()).toEqual(['a', 'late'])
  })

  test('and is refused when that savepoint was rolled back', async () => {
    const { database, add, sent } = await setUp()
    const over = gate()
    let late: Promise<unknown> = Promise.resolve()
    await database.transaction(async () => {
      const undone = database.transaction(async () => {
        late = over.opened.then(() => add('late'))
        late.catch(() => {})
        throw new Error('no')
      })
      await undone.catch(() => {})
      over.open()
      await expect(late).rejects.toThrow(
        'the inner transaction() that this code was started in was rolled back',
      )
      await add('a')
    })
    expect(await sent()).toEqual(['a'])
  })

  test('nor is one lost in silence that comes later and that nobody awaits', async () => {
    const { database, add, sent } = await setUp()
    const over = gate()
    await database.transaction(async () => {
      void over.opened.then(() => void add('late'))
    })
    const others = process.listeners('unhandledRejection')
    process.removeAllListeners('unhandledRejection')
    try {
      const unhandled = new Promise((resolve) => process.once('unhandledRejection', resolve))
      over.open()
      expect(String(await unhandled)).toContain('the transaction is over')
    } finally {
      for (const other of others) process.on('unhandledRejection', other)
    }
    expect(await sent()).toEqual([])
  })
}
