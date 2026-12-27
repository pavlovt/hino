# Concurrency: two requests and one row

Two requests that read a row, change it and write it back can undo each other's work:
both read a balance of 100, both take 30 away, and the balance is 70, not 40. This guide
shows the three ways `hinojs/drizzle` has against that, and the limits that keep one slow
query from holding a connection.

It builds on [Repositories](repositories.md). It is written for PostgreSQL. On SQLite a
transaction has the database to itself, so there are no row locks or isolation levels to choose:
see [SQLite](repositories.md#sqlite). The version column is the same there.

| The problem | Use |
|---|---|
| One row is read, then written, and the request is short | a [row lock](#row-locks) |
| A person reads a row, thinks, and saves it later | a [version column](#a-version-column) |
| A rule over several rows must hold (a sum, "at most three", "no overlap") | a `serializable` transaction with [`retry`](#a-transaction-that-is-run-again) |

A change that needs no read needs none of them. `update(id, { name })` and an
`updateMany()` whose patch is SQL, such as `balance = balance - 30`, are one statement.

## Row locks

`{ lock: 'update' }` on `getById()` or `findById()` reads the row with `select ... for
update`. Until the transaction ends, another transaction that asks for the same lock
waits, and then reads what the first one wrote:

```ts
@Injectable()
class AccountService extends Repository('accounts') {
  withdraw(id: number, amount: number) {
    return this.transaction(async () => {
      const account = await this.getById(id, { lock: 'update' })
      if (account.balance < amount) throw new ConflictException('Not enough money')
      return this.update(id, { balance: account.balance - amount })
    })
  }
}
```

- `'update'` keeps out every other writer and every other lock. `'share'` lets others read
  the row with a `'share'` lock too, and keeps writers out.
- A lock outside a transaction is an error: it would be given back at once and protect
  nothing.
- A plain read does not wait for a lock. Only a read that also asks for one does.
- Lock rows in the same order everywhere, for example by id. Two transactions that each
  hold one row and wait for the other's are a deadlock, and PostgreSQL stops one of them
  after a second. [`retry`](#a-transaction-that-is-run-again) runs it again.
- Keep the transaction short. Do not call another service over the network while it holds
  a lock.

A lock on several rows is a query on `this.db`. `skipLocked` leaves out the rows that
someone else has locked, which is how a table is used as a queue: each worker takes rows
that no other worker is busy with.

```ts
import { eq } from 'drizzle-orm'

@Injectable()
class NoteService extends Repository('notes') {
  // Up to ten notes of a user that no other transaction is working on.
  take(userId: number) {
    return this.transaction(() =>
      this.db
        .select()
        .from(this.table)
        .where(eq(this.table.userId, userId))
        .limit(10)
        .for('update', { skipLocked: true }),
    )
  }
}
```

## A version column

A lock lasts as long as a transaction, and a transaction must not last as long as a
person looks at a form. For that, the row carries a number that every write adds one to,
and an edit says which number it read.

```ts
// schema.ts
export const accounts = pgTable('accounts', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  owner: text().notNull(),
  balance: integer().notNull().default(0),
  version: integer().notNull().default(0),
})
```

```ts
@Injectable()
class AccountService extends Repository('accounts', { version: 'version' }) {
  async rename(id: number, owner: string, version: number) {
    // Changes the row only while it still has this version.
    const account = await this.update(id, { owner }, { version })
    if (!account) throw new NotFoundException('No such account')
    return account
  }
}
```

- Every write through the repository adds one: `update()`, `updateMany()` and an
  `upsert()` that changes a row. A query on `this.db` does not, so add it there yourself
  when the change should count.
- `update(id, patch, { version })` throws a `StaleRowError` when the row exists with
  another version. [`databaseErrors()`](repositories.md#errors) turns it into a `409`.
  When there is no such row it returns `undefined`, as without a version.
- Without `{ version }`, `update()` changes the row whatever its version is.
- The client gets the version with the row and sends it back with its change. Put it in
  the contract: `body: z.object({ owner: z.string(), version: z.number().int() })`.
- The column must hold a whole number, be `NOT NULL` and have a default; `real` and
  `doublePrecision` do not. A wrong one fails when the class is defined.

The [repository example](../examples/repository/app.ts) has a note with a version and a `PATCH` route that uses it.

## A transaction that is run again

Some rules are about several rows: the balances of a customer's accounts must not add up
to less than zero. A lock on one row does not keep that rule, because each of two
transactions can change a different row. PostgreSQL keeps it at the isolation level
`serializable`: when two transactions could not have run one after the other with the
same result, it refuses one of them, with the error `40001`. That transaction did
nothing wrong, and it is right to run it again.

```ts
@Injectable()
class AccountService extends Repository('accounts') {
  withdraw(owner: string, id: number, amount: number) {
    return this.transaction(
      async () => {
        const all = await this.findMany({ where: { owner } })
        const total = all.reduce((sum, account) => sum + account.balance, 0)
        if (total < amount) throw new ConflictException('Not enough money')
        const account = await this.getById(id)
        return this.update(id, { balance: account.balance - amount })
      },
      { isolationLevel: 'serializable', retry: 3 },
    )
  }
}
```

- `retry: 3` runs the function up to three more times, for a serialization failure
  (`40001`) and for a deadlock (`40P01`). No other error is a reason to run again. The
  default is `0`.
- **The function runs more than once.** Everything it does outside the database belongs
  in [`afterCommit()`](repositories.md#events-after-a-commit): the callbacks of an attempt
  that failed are dropped, and those of the one that committed run once. A job or an event may go
  into the [outbox](outbox.md) instead, whose rows are rolled back with the attempt.
- There is a short random wait before each new attempt, so that two transactions that
  failed on each other do not meet again.
- When the last attempt fails too, the error goes on, and `databaseErrors()` turns it
  into a `409`.
- Inside another `transaction()`, `retry` does nothing. After one of these errors the
  whole transaction is lost, so only the outermost one can be run again, and its `retry`
  is the one that counts.
- `serializable` makes every transaction that uses it a little slower, and more of them
  fail when many run at once. Use it for the methods that need it, not for all of them.

## Limits

A query that never ends holds a connection, and a pool has few of them. Set the limits
where the connection is made. They are settings of PostgreSQL, in milliseconds, and
`node-postgres` takes them by name:

```ts
export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle({
    connection: {
      connectionString: inject(Env).DATABASE_URL,
      statement_timeout: 10_000, // one statement
      lock_timeout: 5_000, // waiting for a lock
      idle_in_transaction_session_timeout: 30_000, // a transaction that does nothing
    },
    relations,
  }),
)
```

- `databaseErrors()` turns a statement that a timeout stopped (`57014`) and a lock that
  was not given (`55P03`) into a `503`.
- One transaction can have a limit of its own:
  ``await this.db.execute(sql`set local statement_timeout = 2000`)`` as its first
  statement. `set local` ends with the transaction.
- PostgreSQL 17 also has `transaction_timeout`, for a whole transaction. Hino has no
  option for it: set it on the server or in the connection string.
- A long report or an export gets a connection of its own with other limits, so that the
  limits for requests can stay short.

## Testing

PGlite, which `memoryDatabase()` uses, has one connection. Two transactions never run at
the same time in it, so it cannot show a lock that waits or a serialization failure, and
it has no statement timeout. A version column and `retry` can be tested on it: throw an
error with the code yourself.

```ts
import { expect, test } from 'vitest'

test('the transfer is run again when PostgreSQL refuses it', async () => {
  let attempts = 0
  await accounts.transaction(
    async () => {
      if (++attempts === 1) throw Object.assign(new Error('refused'), { code: '40001' })
      await accounts.update(1, { balance: 70 })
    },
    { retry: 1 },
  )
  expect(attempts).toBe(2)
})
```

For what needs two connections, run the tests against a PostgreSQL server. Hino's own
are in `test/drizzle/server.test.ts`, and they are skipped without `POSTGRES_URL`.

## In Nest and in Hino

| In Nest with TypeORM | In Hino |
|---|---|
| `setLock('pessimistic_write')`, `lock: { mode: 'pessimistic_write' }` | `getById(id, { lock: 'update' })` |
| `@VersionColumn()` and `OptimisticLockVersionMismatchError` | `Repository('accounts', { version: 'version' })`, `update(id, patch, { version })` and a `StaleRowError` |
| a retry loop of your own around `dataSource.transaction()` | `transaction(fn, { retry: 3 })` |
