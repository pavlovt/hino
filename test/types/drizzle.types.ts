// Compile-time checks of hinojs/drizzle. This file is type-checked by `pnpm typecheck` and never run.
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { withReplicas } from 'drizzle-orm/pg-core'
import { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import {
  type Db,
  defineDatabase,
  type LazyPage,
  memoryDatabase,
  type NumberedPage,
  type Page,
  queryLogger,
} from '../../src/drizzle/index.js'
import { pageNumberQuery, pageOf, pageQuery, pagesOf } from '../../src/drizzle/zod.js'
import { Injectable, type Provider } from '../../src/index.js'
import { relations } from '../drizzle/schema.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

type R = typeof relations
type User = { id: number; email: string; name: string; passwordHash: string }
type Note = { id: number; userId: number; text: string; createdAt: Date }
type UserWithNotes = { id: number; email: string; name: string; passwordHash: string; notes: Note[] }

// One `Db` type fits node-postgres, PGlite and a transaction of either, with no cast.
const onPg = defineDatabase(relations, () => pgDrizzle('postgres://localhost/app', { relations }))
const onPglite = defineDatabase(relations, () => pgliteDrizzle({ client: new PGlite(), relations }))

export async function oneDbType() {
  const pg = pgDrizzle('postgres://localhost/app', { relations })
  const lite = pgliteDrizzle({ relations })
  const a: Db<R> = pg
  const b: Db<R> = lite
  await pg.transaction(async (tx) => {
    const c: Db<R> = tx
    return c
  })
  await lite.transaction(async (tx) => {
    const c: Db<R> = tx
    return c
  })
  // What the common type still knows: the rows of a query and of a write.
  const rows = await a.select().from(relations.users.table)
  const written = await b.insert(relations.notes.table).values({ userId: 1, text: 'x' }).returning()
  return {} as [Expect<Equal<typeof rows, User[]>>, Expect<Equal<typeof written, Note[]>>]
}

const { Database, Repository } = onPg
export const providers: Array<Promise<Provider>> = [
  memoryDatabase(Database),
  memoryDatabase(onPglite.Database),
]

@Injectable()
export class UserService extends Repository('users') {
  // Inside the class, through `this`.
  async byEmail(email: string) {
    const user = await this.findFirst({ where: { email } })
    return user satisfies User | undefined
  }

  async inTransaction() {
    const count = await this.transaction(async () => {
      const tx: Db<R> = this.db
      return tx.$count(this.table)
    })
    return {} as Expect<Equal<typeof count, number>>
  }
}

// Reads keep Drizzle's inference: a result follows `with` and `columns`.
export async function reads(users: UserService) {
  const all = await users.findMany()
  const withNotes = await users.findMany({ with: { notes: true } })
  const some = await users.findFirst({ columns: { id: true, email: true } })
  const nested = await users.findMany({
    columns: { id: true },
    with: { notes: { columns: { text: true } } },
  })
  const orThrow = await users.findOrThrow({ with: { notes: true } })
  const plainOrThrow = await users.findOrThrow()
  const viaQuery = await users.query.findMany({ with: { notes: true } })
  const count = await users.count({ notes: { text: 'x' } })

  // @ts-expect-error no such column
  await users.findMany({ where: { nope: 1 } })
  // @ts-expect-error no such relation
  await users.findMany({ with: { nope: true } })
  // @ts-expect-error a column of the wrong type
  await users.findFirst({ where: { id: 'one' } })
  // @ts-expect-error no such column in orderBy
  await users.findMany({ orderBy: { nope: 'asc' } })
  // @ts-expect-error no such column
  await users.count({ nope: 1 })
  // @ts-expect-error no such column
  await users.exists({ nope: 1 })

  return {} as [
    Expect<Equal<typeof all, User[]>>,
    Expect<Equal<typeof withNotes, UserWithNotes[]>>,
    Expect<Equal<typeof some, { id: number; email: string } | undefined>>,
    Expect<Equal<typeof nested, Array<{ id: number; notes: { text: string }[] }>>>,
    Expect<Equal<typeof orThrow, UserWithNotes>>,
    Expect<Equal<typeof plainOrThrow, User>>,
    Expect<Equal<typeof viaQuery, UserWithNotes[]>>,
    Expect<Equal<typeof count, number>>,
  ]
}

export async function writes(users: UserService) {
  const user = await users.insert({ email: 'a@b.c', name: 'Ada', passwordHash: 'x' })
  const many = await users.insertMany([{ email: 'a@b.c', name: 'Ada', passwordHash: 'x' }])
  const changed = await users.update(1, { name: 'Ada L.' })
  const upserted = await users.upsert(
    { email: 'a@b.c', name: 'Ada', passwordHash: 'x' },
    { target: 'email', set: { name: 'Ada' } },
  )
  const deleted = await users.delete(1)

  // @ts-expect-error a required column is missing
  await users.insert({ email: 'a@b.c' })
  // @ts-expect-error the identity column cannot be written
  await users.insert({ id: 1, email: 'a@b.c', name: 'Ada', passwordHash: 'x' })
  // @ts-expect-error no such column
  await users.update(1, { nope: 1 })
  // @ts-expect-error no such column to decide the conflict
  await users.upsert({ email: 'a@b.c', name: 'Ada', passwordHash: 'x' }, { target: 'nope' })

  return {} as [
    Expect<Equal<typeof user, User>>,
    Expect<Equal<typeof many, User[]>>,
    Expect<Equal<typeof changed, User | undefined>>,
    Expect<Equal<typeof upserted, User>>,
    Expect<Equal<typeof deleted, User | undefined>>,
  ]
}

// The primary key: `id` by default, a named column, or several.
export class OrgService extends Repository('orgs', { key: 'slug' }) {}
export class OrgServiceWithoutKey extends Repository('orgs') {}
export class MembershipService extends Repository('memberships', { key: ['userId', 'orgSlug'] }) {}

export async function keys(
  users: UserService,
  orgs: OrgService,
  orgsWithoutKey: OrgServiceWithoutKey,
  memberships: MembershipService,
) {
  await users.findById(1)
  await orgs.getById('acme')
  await memberships.delete({ userId: 1, orgSlug: 'acme' })

  // @ts-expect-error the id is a number
  await users.findById('1')
  // @ts-expect-error both columns are needed
  await memberships.findById({ userId: 1 })
  // @ts-expect-error orgs has no column `id`, so without `key` there is nothing to pass
  await orgsWithoutKey.findById('acme')
  // @ts-expect-error not a table of the relations
  Repository('nope')
  // @ts-expect-error not a column of the table
  Repository('orgs', { key: 'nope' })

  return {} as [
    Expect<Equal<Parameters<UserService['findById']>[0], number>>,
    Expect<Equal<Parameters<OrgService['findById']>[0], string>>,
    Expect<Equal<Parameters<MembershipService['findById']>[0], { userId: number; orgSlug: string }>>,
    Expect<Equal<Parameters<OrgServiceWithoutKey['findById']>[0], never>>,
  ]
}

// A page: what pageQuery() parses is what paginate() takes, and its result fits pageOf().
export async function pages(users: UserService) {
  const query = pageQuery().parse({})
  const page = await users.paginate({ ...query, orderBy: 'email', where: { name: 'Ada' }, total: true })
  const schema = pageOf(pageQuery())
  const parsed = schema.parse(page)

  const lazy = await users.paginate({ ...query, total: 'lazy' })
  const counted: number = await lazy.total()
  const byName = await users.paginate({
    limit: 0,
    orderBy: { expression: (t) => sql`lower(${t.name})`, type: 'text' },
  })
  for await (const rows of users.batches({ orderBy: { expression: (t) => t.name, type: 'text' } })) {
    rows.map(({ email }) => email)
  }
  // @ts-expect-error no such column in the table that the expression gets
  await users.paginate({ limit: 1, orderBy: { expression: (t) => t.nope, type: 'text' } })
  // @ts-expect-error the type is needed
  await users.paginate({ limit: 1, orderBy: { expression: (t) => t.name } })
  // @ts-expect-error no such column to order by
  await users.paginate({ limit: 1, orderBy: 'nope' })
  // @ts-expect-error `limit` is required
  await users.paginate({})

  return {} as [
    Expect<Equal<typeof query, { limit: number; cursor?: string | undefined }>>,
    Expect<Equal<typeof page, Page<User>>>,
    Expect<Equal<typeof lazy, LazyPage<User>>>,
    Expect<Equal<typeof byName, Page<User>>>,
    Expect<Equal<typeof counted, number>>,
    Expect<Equal<(typeof parsed)['nextCursor'], string | null>>,
  ]
}

// A version column, a lock, writes by filter, batches, pages by number, and `retry`.
type Account = { id: number; owner: string; balance: number; version: number; note: string | null }
export class AccountService extends Repository('accounts', { version: 'version' }) {}

export async function additions(
  users: UserService,
  accounts: AccountService,
  memberships: MembershipService,
) {
  const locked = await users.getById(1, { lock: 'update' })
  const shared = await users.findById(1, { lock: 'share' })
  const versioned = await accounts.update(1, { balance: 2 }, { version: 3 })
  const computed = await accounts.update(1, { balance: sql`${accounts.table.balance} + 1` })
  const updated = await users.updateMany({ notes: { text: 'x' } }, { name: 'Ada' })
  const deleted = await memberships.deleteMany({ userId: 1 })
  const query = pageNumberQuery().parse({})
  const numbered = await users.paginateByOffset({ ...query, orderBy: 'email', where: { name: 'Ada' } })
  const parsed = pagesOf(pageQuery()).parse(numbered)
  for await (const rows of users.batches({ size: 10, where: { name: 'Ada' }, orderBy: 'email' })) {
    rows satisfies User[]
  }
  const retried = await users.transaction(async () => 1, { isolationLevel: 'serializable', retry: 3 })

  // @ts-expect-error users has no version column
  await users.update(1, { name: 'x' }, { version: 1 })
  // @ts-expect-error the filter is required
  await users.deleteMany()
  // @ts-expect-error the filter is required
  await users.updateMany(undefined, { name: 'x' })
  // @ts-expect-error no such column in the filter
  await users.updateMany({ nope: 1 }, { name: 'x' })
  // @ts-expect-error no such column in the patch
  await users.updateMany({ id: 1 }, { nope: 1 })
  // @ts-expect-error not a lock of PostgreSQL
  await users.findById(1, { lock: 'exclusive' })
  // @ts-expect-error a version column holds a number
  Repository('accounts', { version: 'owner' })
  // @ts-expect-error `limit` is required
  await users.paginateByOffset({ page: 1 })
  // @ts-expect-error no such column to order by
  users.batches({ orderBy: 'nope' })
  // @ts-expect-error `retry` is a number
  await users.transaction(async () => 1, { retry: true })

  return {} as [
    Expect<Equal<typeof locked, User>>,
    Expect<Equal<typeof shared, User | undefined>>,
    Expect<Equal<typeof versioned, Account | undefined>>,
    Expect<Equal<typeof computed, Account | undefined>>,
    Expect<Equal<typeof updated, number>>,
    Expect<Equal<typeof deleted, number>>,
    Expect<Equal<typeof query, { page: number; limit: number }>>,
    Expect<Equal<typeof numbered, NumberedPage<User>>>,
    Expect<Equal<(typeof parsed)['pages'], number>>,
    Expect<Equal<typeof retried, number>>,
  ]
}

// What Drizzle's `withReplicas()` returns is a database that `defineDatabase` takes, and
// `queryLogger()` is a value for Drizzle's `logger` option.
export const replicated = defineDatabase(relations, () =>
  withReplicas(pgDrizzle('postgres://primary/app', { relations, logger: queryLogger() }), [
    pgDrizzle('postgres://replica/app', { relations }),
  ]),
)
