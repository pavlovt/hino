// paginate() by an expression, without rows, and with a count that waits. On PostgreSQL in memory here, and on
// SQLite in on-*.test.ts.
import { type SQL, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { InvalidCursorError, type OrderExpression } from '../../src/drizzle/index.js'
import { type App, createApp, Injectable } from '../../src/index.js'
import { connect, createTables, defineDatabase, exec, onSqlite, relations } from './database.js'

const statements: string[] = []
const { Database, Repository } = defineDatabase(relations, () =>
  connect({ logQuery: (query) => void statements.push(query) }),
)

@Injectable()
class Accounts extends Repository('accounts') {}
@Injectable()
class Users extends Repository('users') {}
@Injectable()
class Notes extends Repository('notes') {}

let app: App
let accounts: Accounts
const notes = [null, 'a', 'B', 'b', 'A', '', "it's", 'ä', null, 'a']
beforeAll(async () => {
  app = await createApp({ providers: [Database, Accounts, Users, Notes], logger: false })
  await exec(app.get(Database).root, createTables)
  accounts = app.get(Accounts)
  await accounts.insertMany(
    Array.from({ length: 30 }, (_, n) => ({
      owner: `owner ${n}`,
      balance: ((n * 7) % 11) - 4,
      note: notes[(n * 3) % notes.length] ?? null,
    })),
  )
}, 60_000)
afterAll(() => app.close())
beforeEach(() => {
  statements.length = 0
})

type Order = OrderExpression<typeof relations, 'accounts'>
type Table = Parameters<Order['expression']>[0]
const byNote: Order = { expression: (t) => sql`lower(${t.note})`, type: 'text' }

const thrown = async (work: () => Promise<unknown>): Promise<Error> => {
  try {
    await work()
  } catch (error) {
    return error as Error
  }
  throw new Error('nothing was thrown')
}

const real = onSqlite ? 'real' : 'double precision'
const orders: Array<[string, Order['type'], (t: Table) => SQL]> = [
  ['a text with ties and NULL', 'text', (t) => sql`lower(${t.note})`],
  [
    'a text that sorts by its own rule',
    'text',
    (t) => sql`${t.note} collate ${sql.raw(onSqlite ? 'nocase' : '"C"')}`,
  ],
  ['an integer with NULL', 'integer', (t) => sql`length(${t.note})`],
  ['a fraction', real, (t) => sql`${t.balance} / 7.0`],
  ['a large integer', onSqlite ? 'integer' : 'bigint', (t) => sql`${t.balance} * 1000000000000000001`],
  ['a value that is always NULL', 'integer', () => sql`null`],
  ['one with a parameter', 'integer', (t) => sql`abs(${t.balance} - ${2})`],
]

describe('orderBy with an expression', () => {
  test.each(orders)('%s: the pages are the sorted list, each row once', async (_, type, expression) => {
    for (const direction of ['asc', 'desc'] as const) {
      const way = sql.raw(direction)
      for (const where of [undefined, { balance: { gt: 0 } }]) {
        const plain = await app
          .get(Database)
          .db.select({ id: accounts.table.id })
          .from(accounts.table)
          .where(where && sql`${accounts.table.balance} > 0`)
          // The cast is what an untyped NULL needs on PostgreSQL.
          .orderBy(
            type === 'integer'
              ? sql`cast(${expression(accounts.table)} as integer) ${way}`
              : sql`${expression(accounts.table)} ${way}`,
            sql`${accounts.table.id} ${way}`,
          )
        for (const size of [1, 4, 100]) {
          const got: number[] = []
          for await (const rows of accounts.batches({
            orderBy: { expression, type },
            direction,
            size,
            where,
          })) {
            for (const row of rows)
              expect(Object.keys(row)).toEqual(['id', 'owner', 'balance', 'version', 'note'])
            got.push(...rows.map(({ id }) => id))
          }
          expect(got).toEqual(plain.map(({ id }) => id))
        }
      }
    }
  })

  test('a column that can be NULL is one too', async () => {
    const ids: number[] = []
    for await (const rows of accounts.batches({
      orderBy: { expression: (t) => t.note, type: 'text' },
      size: 7,
    })) {
      ids.push(...rows.map(({ id }) => id))
    }
    expect(new Set(ids).size).toBe(30)
    expect(ids).toHaveLength(30)
  })

  test('a value from the rows of another table', async () => {
    const users = app.get(Users)
    const [ada, bob, eve] = await users.insertMany(
      ['ada', 'bob', 'eve'].map((name) => ({ email: name, name, passwordHash: 'x' })),
    )
    await app.get(Notes).insertMany([eve!, eve!, ada!].map(({ id }) => ({ userId: id, text: 'x' })))
    const { table } = app.get(Notes)
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = await users.paginate({
        orderBy: {
          expression: (t) => sql`(select count(*) from ${table} where ${table.userId} = ${t.id})`,
          type: 'integer',
        },
        direction: 'desc',
        limit: 1,
        cursor,
      })
      seen.push(...page.items.map(({ name }) => name))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toEqual(['eve', 'ada', bob!.name])
  })

  test('a cursor of another order is refused, signed or not', async () => {
    for (const signing of [{}, { secret: 'a long secret' }]) {
      const page = { ...signing, limit: 3 }
      const cursor = (await accounts.paginate({ ...page, orderBy: byNote })).nextCursor!
      expect((await accounts.paginate({ ...page, orderBy: { ...byNote }, cursor })).items).toHaveLength(3)

      const minus = (n: number): Order => ({
        expression: (t) => sql`abs(${t.balance} - ${n})`,
        type: 'integer',
      })
      const ofTwo = (await accounts.paginate({ ...page, orderBy: minus(2) })).nextCursor!
      const byOwner = (await accounts.paginate({ ...page, orderBy: 'owner' })).nextCursor!
      const refused: Array<[Order | 'owner' | 'id', string]> = [
        [{ expression: (t) => sql`upper(${t.note})`, type: 'text' }, cursor],
        [{ ...byNote, type: 'integer' }, cursor],
        // The parameter is a part of the order.
        [minus(3), ofTwo],
        ['owner', cursor],
        ['id', cursor],
        [byNote, byOwner],
        [byNote, 'nonsense'],
      ]
      for (const [orderBy, other] of refused) {
        const error = await thrown(() => accounts.paginate({ ...page, orderBy, cursor: other }))
        expect(error).toBeInstanceOf(InvalidCursorError)
      }
    }
  })

  test('the signature covers the value and the order', async () => {
    const secret = 'a long secret'
    const page = { orderBy: byNote, limit: 3 }
    const [payload, mac] = (await accounts.paginate({ ...page, secret })).nextCursor!.split('.') as [
      string,
      string,
    ]
    const values = JSON.parse(Buffer.from(payload, 'base64url').toString()) as unknown[]
    const forged = Buffer.from(JSON.stringify([values[0], 'zzz', values[2]])).toString('base64url')
    for (const cursor of [payload, `${forged}.${mac}`, forged]) {
      expect(await thrown(() => accounts.paginate({ ...page, secret, cursor }))).toBeInstanceOf(
        InvalidCursorError,
      )
    }
    const other = (await accounts.paginate({ ...page, secret: 'another secret' })).nextCursor!
    expect(await thrown(() => accounts.paginate({ ...page, secret, cursor: other }))).toBeInstanceOf(
      InvalidCursorError,
    )
    expect((await thrown(() => accounts.paginate({ ...page, secret: '' }))).message).toMatch(
      /`secret` is empty/,
    )
  })

  test('the signature covers the direction, and is all that stands behind the value', async () => {
    const secret = 'a long secret'
    for (const orderBy of [byNote, 'balance', undefined] as const) {
      const page = { limit: 3, secret, ...(orderBy ? { orderBy } : {}) }
      for (const [direction, other] of [['asc', 'desc'] as const, ['desc', 'asc'] as const]) {
        const cursor = (await accounts.paginate({ ...page, direction })).nextCursor!
        expect((await accounts.paginate({ ...page, direction, cursor })).items).toHaveLength(3)
        expect(await thrown(() => accounts.paginate({ ...page, direction: other, cursor }))).toBeInstanceOf(
          InvalidCursorError,
        )
        for (const more of ['.', '.x', '=', '!', ' ']) {
          expect(
            await thrown(() => accounts.paginate({ ...page, direction, cursor: cursor + more })),
          ).toBeInstanceOf(InvalidCursorError)
        }
      }
      // Without a direction it is `asc`.
      const { nextCursor } = await accounts.paginate(page)
      await accounts.paginate({ ...page, direction: 'asc', cursor: nextCursor! })
    }
  })

  test.each(['toString', 'constructor', 'getSQL', '__proto__', '_', 'enableRLS', 'hasOwnProperty'])(
    '%s is no column',
    async (name) => {
      const orderBy = name as 'balance'
      const message = `accounts has no column ${name}.`
      expect((await thrown(() => accounts.paginate({ limit: 1, orderBy }))).message).toContain(message)
      expect((await thrown(() => accounts.paginateByOffset({ limit: 1, orderBy }))).message).toContain(
        message,
      )
      const target = name as 'id'
      expect((await thrown(() => accounts.upsert({ owner: 'x' }, { target }))).message).toContain(message)
      expect(() => Repository('accounts', { version: name as 'balance' })).toThrow('has no column')
    },
  )

  test.each(['asc; drop table accounts; --', 'ASC', ' asc', '', 0, null, false])(
    'a `direction` of %j is an error, and is not put into the SQL',
    async (given) => {
      const direction = given as 'asc'
      for (const work of [
        () => accounts.paginate({ limit: 100, orderBy: byNote, direction }),
        () => accounts.paginate({ limit: 100, orderBy: 'balance', direction }),
        () => accounts.paginate({ limit: 0, direction }),
        () => accounts.paginateByOffset({ limit: 100, direction }),
        () => accounts.batches({ direction }).next(),
      ]) {
        statements.length = 0
        expect((await thrown(work)).message).toMatch(/`direction` is 'asc' or 'desc', not /)
        expect(statements).toEqual([])
      }
      expect(
        (await accounts.paginate({ limit: 100, orderBy: byNote, direction: undefined })).items,
      ).toHaveLength(30)
    },
  )

  test('what it cannot do is an error', async () => {
    const wrong = async (orderBy: unknown) =>
      (await thrown(() => accounts.paginate({ limit: 1, orderBy: orderBy as Order }))).message
    expect(await wrong({ expression: byNote.expression })).toMatch(
      /`type` of `orderBy` is undefined.* one of text/,
    )
    expect(await wrong({ ...byNote, type: 'text); drop table accounts; --' })).toMatch(
      /it is one of text, integer/,
    )
    if (onSqlite) expect(await wrong({ ...byNote, type: 'uuid' })).toMatch(/On SQLite .* text, integer, real/)
    expect(await wrong(sql`lower(note)`)).toMatch(/`type` of `orderBy` is undefined/)
    expect(await wrong({ expression: sql`lower(note)`, type: 'text' })).toMatch(
      /is a function that gets the table/,
    )
    expect(await wrong({ expression: () => 'note', type: 'text' })).toMatch(/has to return a piece of SQL/)
    expect(await wrong({ expression: () => sql`1`.as('one'), type: 'text' })).toMatch(/without `\.as\(\)`/)
    expect(await wrong({ expression: () => sql`random()`, type: real })).toMatch(/another value at each call/)
    expect(statements).toEqual([])
  })
})

describe('limit: 0', () => {
  test('reads no rows, and counts with total', async () => {
    expect(await accounts.paginate({ limit: 0 })).toEqual({ items: [], nextCursor: null })
    expect(await accounts.paginate({ limit: 0, orderBy: byNote })).toEqual({ items: [], nextCursor: null })
    expect(statements).toEqual([])
    const where = { balance: { gt: 0 } }
    const total = await accounts.count(where)
    statements.length = 0
    expect(await accounts.paginate({ limit: 0, total: true, where })).toEqual({
      items: [],
      nextCursor: null,
      total,
    })
    expect(statements).toHaveLength(1)
  })

  test('still refuses a wrong cursor and a wrong order', async () => {
    expect(await thrown(() => accounts.paginate({ limit: 0, cursor: 'x' }))).toBeInstanceOf(
      InvalidCursorError,
    )
    expect((await thrown(() => accounts.paginate({ limit: 0, orderBy: 'note' }))).message).toMatch(
      /can be NULL/,
    )
  })
})

describe("total: 'lazy'", () => {
  test.each(['id', byNote] as const)('counts when it is called, and each time', async (orderBy) => {
    const page = await accounts.paginate({ limit: 2, orderBy, total: 'lazy', where: { balance: { gt: 0 } } })
    expect(page.items).toHaveLength(2)
    expect(page.nextCursor).toEqual(expect.any(String))
    expect(statements).toHaveLength(1)
    const before = await page.total()
    expect(before).toBe(await accounts.count({ balance: { gt: 0 } }))
    const added = await accounts.insert({ owner: 'late', balance: 5 })
    expect(await page.total()).toBe(before + 1)
    await accounts.delete(added.id)
  })

  test('false and true are what they were', async () => {
    expect(await accounts.paginate({ limit: 100, total: false })).not.toHaveProperty('total')
    expect((await accounts.paginate({ limit: 1, total: true })).total).toBe(30)
  })
})
