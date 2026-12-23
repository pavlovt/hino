// Compile-time checks of hino/drizzle. This file is type-checked by `pnpm typecheck` and never run.
import { PGlite } from '@electric-sql/pglite'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import { type Db, defineDatabase, type Page, testDatabase } from '../../src/drizzle/index.js'
import { pageOf, pageQuery } from '../../src/drizzle/zod.js'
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
export const providers: Array<Promise<Provider>> = [testDatabase(Database), testDatabase(onPglite.Database)]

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

  // @ts-expect-error no such column to order by
  await users.paginate({ limit: 1, orderBy: 'nope' })
  // @ts-expect-error `limit` is required
  await users.paginate({})

  return {} as [
    Expect<Equal<typeof query, { limit: number; cursor?: string | undefined }>>,
    Expect<Equal<typeof page, Page<User>>>,
    Expect<Equal<(typeof parsed)['nextCursor'], string | null>>,
  ]
}
