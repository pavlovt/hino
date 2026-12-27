// Compile-time checks of hinojs/drizzle/sqlite. This file is type-checked by `pnpm typecheck` and never run.
import { createClient } from '@libsql/client'
import { drizzle as d1Drizzle } from 'drizzle-orm/d1'
import { drizzle as libsqlDrizzle } from 'drizzle-orm/libsql'
import { drizzle as webDrizzle } from 'drizzle-orm/libsql/web'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { drizzle as synchronous } from 'drizzle-orm/node-sqlite'
import { memoryDatabase, nodeSqlite } from '../../src/drizzle/node-sqlite.js'
import { type Db, databaseErrors, defineDatabase, type Page } from '../../src/drizzle/sqlite.js'
import { Injectable } from '../../src/index.js'
import { relations } from '../drizzle/sqlite.schema.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

type R = typeof relations
type User = { id: number; email: string; name: string; passwordHash: string }
type Note = { id: number; userId: number; text: string; createdAt: Date }
type UserWithNotes = User & { notes: Note[] }

// One `Db` type fits each driver and a transaction of either, with no cast.
export const { Database, Repository } = defineDatabase(
  relations,
  () => nodeSqlite({ path: 'app.db', relations }),
  {
    wait: 5_000,
    close: (db) => db.$count(relations.users.table),
  },
)
export const others = [
  defineDatabase(relations, () => libsqlDrizzle({ client: createClient({ url: ':memory:' }), relations })),
  defineDatabase(relations, () => webDrizzle({ connection: { url: 'https://db' }, relations })),
  // The types of D1 are those of libSQL. It is refused when it connects.
  defineDatabase(relations, () => d1Drizzle({} as never, { relations })),
]
// @ts-expect-error a synchronous driver
defineDatabase(relations, () => synchronous({ relations }))
// @ts-expect-error PostgreSQL
defineDatabase(relations, () => pgDrizzle('postgres://localhost/app', { relations }))

export async function driver() {
  const db = nodeSqlite({ relations })
  const { changes, lastInsertRowid } = await db.insert(relations.tags.table).values({ id: 1 })
  db.$client.exec('vacuum')
  return {} as [Expect<Equal<typeof changes, number>>, Expect<Equal<typeof lastInsertRowid, number | bigint>>]
}

@Injectable()
export class UserService extends Repository('users') {
  async inTransaction() {
    const count = await this.transaction(async () => {
      const tx: Db<R> = this.db
      return tx.$count(this.table)
    })
    await new Database().transaction(async (tx) => tx satisfies Db<R>)
    return {} as Expect<Equal<typeof count, number>>
  }
}
@Injectable()
export class AccountService extends Repository('accounts', { version: 'version' }) {}
@Injectable()
export class MembershipService extends Repository('memberships', { key: ['userId', 'orgSlug'] }) {}

export async function methods(users: UserService, accounts: AccountService, memberships: MembershipService) {
  const all = await users.findMany()
  const withNotes = await users.findMany({ with: { notes: true } })
  const some = await users.findFirst({ columns: { id: true, email: true } })
  const inserted = await users.insert({ email: 'a@b.c', name: 'Ada', passwordHash: 'x' })
  const page = await users.paginate({ limit: 1, orderBy: 'email' })
  const member = await memberships.getById({ userId: 1, orgSlug: 'x' }, { lock: 'update' })
  await accounts.update(1, { balance: 1 }, { version: 0 })
  await users.transaction(async () => {}, { retry: 2 })

  // @ts-expect-error a `where` of the wrong type
  await users.findFirst({ where: { id: 'one' } })
  // @ts-expect-error no such relation
  await users.findMany({ with: { nope: true } })
  // @ts-expect-error there is no way to begin that is not `immediate`
  await users.transaction(async () => {}, { behavior: 'deferred' })
  // @ts-expect-error PostgreSQL's
  await users.transaction(async () => {}, { isolationLevel: 'serializable' })
  // @ts-expect-error a lock of PostgreSQL's that means nothing here
  await users.getById(1, { lock: 'key share' })
  // @ts-expect-error no version column
  await users.update(1, { name: 'x' }, { version: 0 })
  // @ts-expect-error not a column
  Repository('orgs', { key: 'nope' })

  return {} as [
    Expect<Equal<typeof all, User[]>>,
    Expect<Equal<(typeof withNotes)[number]['notes'], Note[]>>,
    Expect<(typeof withNotes)[number] extends UserWithNotes ? true : false>,
    Expect<Equal<typeof some, { id: number; email: string } | undefined>>,
    Expect<Equal<typeof inserted, User>>,
    Expect<Equal<typeof page, Page<User>>>,
    Expect<Equal<typeof member, { userId: number; orgSlug: string; role: string }>>,
  ]
}

// The names of constraints, and no foreign key: SQLite does not say which one failed.
declare const messages: Record<string, string>
export const mappers = [
  databaseErrors(),
  databaseErrors(messages),
  databaseErrors({ users_email_unique: 'Taken', memberships_pk: () => new Response() }),
  // @ts-expect-error a foreign key cannot be named
  databaseErrors({ notes_user_id_users_id_fk: 'No such user' }),
  // @ts-expect-error nor by the name that PostgreSQL gives it
  databaseErrors({ users_email_unique: 'Taken', notes_user_id_users_id_fkey: 'No such user' }),
]
export const inMemory = () => memoryDatabase(Database, { migrations: 'migrations' })
