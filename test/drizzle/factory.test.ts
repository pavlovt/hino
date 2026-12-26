import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as onServer } from 'drizzle-orm/node-postgres'
import { integer, json, jsonb, pgEnum, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from 'vitest'
import { assertNoRow, assertRow, factory } from '../../src/drizzle/factory.js'

// Tables of this file's own: the other files of a shared server run at the same time.
const role = pgEnum('factory_role', ['admin', 'member'])
const users = pgTable('factory_users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})
const members = pgTable('factory_members', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  role: role().notNull(),
  kind: text({ enum: ['a', 'b'] }).notNull(),
  plain: json().$type<Record<string, unknown>>(),
  parsed: jsonb().$type<Record<string, unknown>>(),
})

// On PostgreSQL itself when there is one (POSTGRES_URL), and in memory when not.
const url = process.env.POSTGRES_URL
const memory = url ? undefined : new PGlite()
const db = memory ? drizzle({ client: memory }) : (onServer(url!) as unknown as ReturnType<typeof drizzle>)
const userFactory = factory(users, (n) => ({
  email: `user${n}@example.com`,
  name: `User ${n}`,
  passwordHash: 'x',
}))

const drop = async () => {
  await db.execute(sql`drop table if exists factory_users, factory_members`)
  await db.execute(sql`drop type if exists factory_role`)
}

beforeAll(async () => {
  await drop()
  await db.execute(sql`create table factory_users (
    id integer primary key generated always as identity,
    email text not null unique, name text not null, password_hash text not null)`)
  await db.execute(sql`create type factory_role as enum ('admin', 'member')`)
  await db.execute(sql`create table factory_members (
    id integer primary key generated always as identity,
    role factory_role not null, kind text not null, plain json, parsed jsonb)`)
})
afterAll(async () => {
  await drop()
  if (memory) await memory.close()
  else await (db as unknown as { $client: { end(): Promise<void> } }).$client.end()
})

describe('factory', () => {
  test('make gives new values each time, and overrides win', () => {
    const own = factory(users, (n) => ({ email: `m${n}`, name: 'm', passwordHash: 'x' }))
    expect(own.make()).toEqual({ email: 'm1', name: 'm', passwordHash: 'x' })
    expect(own.make({ name: 'Ana' })).toEqual({ email: 'm2', name: 'Ana', passwordHash: 'x' })
  })

  test('create inserts and returns the row of the database', async () => {
    const first = await userFactory.create(db)
    const second = await userFactory.create(db, { name: 'Ana' })
    expectTypeOf(second.id).toEqualTypeOf<number>()
    expect(second).toMatchObject({ name: 'Ana', email: 'user2@example.com' })
    expect(second.id).toBeGreaterThan(first.id)
  })

  test('assertions on rows', async () => {
    expect(await assertRow(db, users, { name: 'Ana' })).toMatchObject({ email: 'user2@example.com' })
    await assertNoRow(db, users, { name: 'Bob' })
    await expect(assertRow(db, users, { name: 'Bob' })).rejects.toThrow('found none')
    await expect(assertRow(db, users, { passwordHash: 'x' })).rejects.toThrow('found more than one')
    await expect(assertNoRow(db, users, { name: 'Ana' })).rejects.toThrow('Expected no row')
    await expect(assertNoRow(db, users, {})).rejects.toThrow('Expected no row')
    // A value is a value, whatever it looks like.
    await assertNoRow(db, users, { name: "Ana' or '1'='1" })
  })

  test('refuses a match that would be left out', async () => {
    for (const match of [{ nmae: 'Ana' }, { __proto__x: 1 }, { toString: 'x' }]) {
      await expect(assertNoRow(db, users, match as never)).rejects.toThrow('has no column')
    }
    await expect(assertRow(db, users, { name: undefined as never })).rejects.toThrow('is undefined')
  })

  test('enum columns', async () => {
    const memberFactory = factory(members, (n) => ({ role: n > 1 ? 'admin' : 'member', kind: 'a' }))
    const made = await memberFactory.create(db, { kind: 'b' })
    expectTypeOf(made.role).toEqualTypeOf<'admin' | 'member'>()
    await assertRow(db, members, { role: 'member', kind: 'b' })
  })

  test('json and jsonb columns are compared by what they hold', async () => {
    const document = { a: 1, b: ['x'] }
    const held = factory(members, () => ({ role: 'admin', kind: 'a', plain: document, parsed: document }))
    await held.create(db)
    for (const column of ['plain', 'parsed'] as const) {
      await assertRow(db, members, { [column]: { b: ['x'], a: 1 } })
      await assertNoRow(db, members, { [column]: { a: 2 } })
    }
  })

  test('types come from the table', () => {
    // Never run: what has to fail to compile.
    const _types = () => {
      // @ts-expect-error a column that must be given
      factory(users, () => ({ name: 'x' }))
      // @ts-expect-error not a column, in the defaults
      factory(users, () => ({ email: 'e', name: 'x', passwordHash: 'x', nmae: 'x' }))
      // @ts-expect-error not a column, in defaults that read n
      factory(users, (n) => ({ email: `${n}`, name: 'x', passwordHash: 'x', nmae: 'x' }))
      // @ts-expect-error not a value of the enum
      factory(members, () => ({ role: 'root', kind: 'a' }))
      // @ts-expect-error not a value of the text enum
      factory(members, () => ({ role: 'admin', kind: 'z' }))
      // @ts-expect-error an enum column that must be given
      factory(members, () => ({ kind: 'a' }))
      // @ts-expect-error not a value of the enum, as an override
      factory(members, () => ({ role: 'admin', kind: 'a' })).make({ role: 'root' })
      // @ts-expect-error not a column
      userFactory.make({ nmae: 'x' })
      // @ts-expect-error the wrong type
      void assertRow(db, users, { id: 'one' })
    }
  })
})
