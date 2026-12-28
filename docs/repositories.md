# Repositories: a layer over Drizzle

`hinojs/drizzle` gives a service the reads and writes of one table, and gives every service
the same transaction without a `tx` argument. It also has a contract for pages and an error
mapper for what the database refuses. The [repository example](../examples/repository/README.md) is all of it as a tested app.

It builds on [Database](database.md): the tables, Drizzle Kit and migrations are explained
there and stay the same. The layer is optional. Without it, a service uses
`inject(Database).db` as that guide shows.

It is for PostgreSQL, and for SQLite with `hinojs/drizzle/sqlite`. It is experimental while
Drizzle 1.0 is a release candidate. The sections are written for PostgreSQL, and
[SQLite](#sqlite) says what differs there.

If you know Nest: there is still no `forFeature()` and no `@InjectRepository()`. A
repository is a base class, and nothing is registered for a table.

## Install

```powershell
pnpm add drizzle-orm@rc pg zod
pnpm add -D drizzle-kit@rc @types/pg @electric-sql/pglite
```

## `defineDatabase`

One call makes the `Database` provider and the `Repository` base class. The types of your
schema are bound here, once, so no service writes a generic.

```ts
// database.ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { createConfig, inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(Env).DATABASE_URL, { relations }),
)
```

- The function runs at boot, in an injection context, so it reads the checked
  [configuration](configuration.md). A missing `DATABASE_URL` stops the boot.
- `relations` is what `defineRelations()` returns in `schema.ts`. A table that has no
  relations is still listed there: `defineRelations({ users, notes, logs }, ...)`.
- `Database` has `db`, `checkHealth()` for the [health endpoint](lifecycle.md), and
  `onApplicationShutdown()`, which calls the client's `end()` or `close()`. Give
  `{ close: (db) => ... }` as a third argument when the driver needs something else.
- Every PostgreSQL driver of Drizzle has the type it takes. `node-postgres` and `pglite`
  are the two it is tested with.

## A repository

```ts
// user.service.ts: `Repository` is the one that database.ts exports
@Injectable()
export class UserService extends Repository('users') {
  byEmail(email: string) {
    return this.findFirst({ where: { email } })
  }
}
```

`'users'` is the table's key in `defineRelations()`. A name that is not there does not
compile, and fails when the class is defined, with the list of the names that are.

| Method | What it does |
|---|---|
| `findMany(config)`, `findFirst(config)` | Drizzle's own: `where`, `with`, `columns`, `orderBy`, `limit`. The result's type follows `with` and `columns` |
| `findOrThrow(config)` | `findFirst`, and a `NotFoundException` when there is no row |
| `findById(id)` | the row, or `undefined` |
| `getById(id)` | the row, or a `NotFoundException`: a `404` with no code in the handler. `{ lock: 'update' }` on either locks the row: see [Concurrency](concurrency.md) |
| `count(where)`, `exists(where)` | with the filter that `findMany` takes; counted in the database |
| `insert(values)`, `insertMany(values)` | return the rows |
| `update(id, patch)`, `delete(id)` | return the row, or `undefined` when there is none |
| `updateMany(where, patch)`, `deleteMany(where)` | every row that matches; return how many. See [Writes by filter](#writes-by-filter) |
| `upsert(values, { target, set })` | inserts, or changes the row that is in the way. `target` defaults to the primary key, `set` to `values` |
| `paginate(options)` | one page by key: see [Pages](#pages) |
| `paginateByOffset(options)` | one page by its number: see [Pages by number](#pages-by-number) |
| `batches(options)` | the whole table, a batch at a time: see [Rows in batches](#rows-in-batches) |
| `transaction(fn)`, `afterCommit(fn)` | see [Transactions](#transactions) |

The names are Drizzle's verbs, so `create`, `register` and `remove` stay free for the
service's own methods. The names in the table are taken, also for a `private` method: a `private count()` in your class
does not compile.

Everything else is a query on `this.db`, with `this.table`:

```ts
import { eq } from 'drizzle-orm'

@Injectable()
class UserService extends Repository('users') {
  rename(from: string, to: string) {
    return this.db.update(this.table).set({ name: to }).where(eq(this.table.name, from))
  }
}
```

`this.db` is the transaction when there is one, so such a query takes part too.
`this.query` is `db.query.users`, for `prepare()` and `toSQL()`.

The repository does not prepare its own queries. PostgreSQL plans each one anew, which costs it a
fraction of a millisecond, and in return they work behind a pooler that gives each transaction another
connection. For a query that runs very often, `prepare('name')` once and `execute()` saves
that. A prepared query stays on the connection it was made from: one made outside `transaction()`
is not part of a transaction.

A service that should not show `insert` and `delete` to its callers holds a repository in
a field instead of extending it:

```ts
@Injectable()
class NoteRepository extends Repository('notes') {}

@Injectable()
class NoteService {
  private notes = inject(NoteRepository)

  forUser(userId: number) {
    return this.notes.findMany({ where: { userId } })
  }
}
```

## The primary key

The methods that take an id use the column `id`. Name the key when it is another column,
or several:

```ts
@Injectable()
class OrgService extends Repository('orgs', { key: 'slug' }) {}

@Injectable()
class MembershipService extends Repository('memberships', { key: ['userId', 'orgSlug'] }) {}

// orgs.getById('acme')
// memberships.findById({ userId: 1, orgSlug: 'acme' })
```

Drizzle's types do not say which column is the primary key, so the name gives the id its
type, and the real key is checked when the class is defined. A wrong `key` fails there
and says what to write. A table without a primary key has no methods by id and no
`paginate()`.

## Transactions

`transaction(fn)` runs `fn` in a transaction. While it runs, `this.db` is that transaction
in every repository, so the other services it calls take part without being handed
anything:

```ts
@Injectable()
class NoteService extends Repository('notes') {}

@Injectable()
class UserService extends Repository('users') {
  private notes = inject(NoteService)

  register(input: { email: string; name: string; passwordHash: string }) {
    return this.transaction(async () => {
      const user = await this.insert(input)
      await this.notes.insert({ userId: user.id, text: `Welcome, ${user.name}` })
      return user // both rows are stored, or neither
    })
  }
}
```

- A `transaction()` inside one is a savepoint: if it fails and the error is caught, only
  its own writes are undone.
- Requests do not share one: the transaction is kept in an `AsyncLocalStorage`, and two
  that run at once stay apart.
- **Await everything you start inside.** In work that is still running when `fn` has ended,
  `this.db`, `transaction()` and `afterCommit()` throw `the transaction is over`: its connection may
  already serve another request. That is so for a listener too, after `void this.bus.emit(...)` inside a
  transaction. What should run after the commit goes into [`afterCommit()`](#events-after-a-commit). A `tx` that
  you keep in a variable is Drizzle's own, and nothing checks it.
- **After an inner `transaction()`**, what it left running goes on in the outer one while that is open. When
  the inner one was rolled back it throws instead.
- **Run inner transactions one after the other.** They share one connection. When two run at once and
  one is rolled back, PostgreSQL may undo the work of the other, so the outer one fails. The same goes for
  a query of the outer one that is sent while an inner one is open. The outer one also fails when it ends
  while an inner one still runs.
- `inject(Database).transaction(fn)` is the same thing, for a service that is not a
  repository. Its `fn` also receives the transaction as an argument.
- A second argument takes Drizzle's options, such as `{ isolationLevel: 'serializable' }`,
  and `retry`, which runs the transaction again when PostgreSQL refuses it for a
  concurrent one. [Concurrency](concurrency.md) has that, row locks and a version column.
- `inject(Database).inTransaction` says whether the code runs inside one.

Hino's core keeps no current request in a global. This is narrower than that: the store
exists only inside `transaction()`, and a query outside one pays a single lookup.

## Writes by filter

`updateMany()` and `deleteMany()` take the filter that `findMany()` takes, also over a
relation, and return how many rows they wrote:

```ts
import { sql } from 'drizzle-orm'

@Injectable()
class NoteService extends Repository('notes') {
  archive(userId: number) {
    return this.updateMany({ userId }, { text: sql`'[archived] ' || ${this.table.text}` })
  }

  removeOf(email: string) {
    return this.deleteMany({ author: { email } }) // 2
  }
}
```

- A value of the patch is a value of the column or a piece of SQL. `update()` takes the
  same.
- **The filter is required.** `deleteMany({})` and `deleteMany()` throw. A write to every
  row is a query on `this.db`, where it reads as what it is.
- **A filter with `undefined` in it throws.** `deleteMany({ userId })` with a `userId` that is
  missing must not delete every note. Leave the property out. For "has no value" write
  `{ isNull: true }`.
- **So does a condition that Drizzle would leave out**, anywhere in the filter: `{ isNull: false }`
  (write `{ isNotNull: true }`), an empty object, `EmptyFilter`, a `RAW` function that returns
  nothing, and a `Date`, a list or an object without an operator (write `{ eq: date }`). The types
  refuse most of them; a filter from a request or an `any` is not checked by the types.
- **Reads are Drizzle's own** and leave such a condition out: `findMany()`, `findFirst()`,
  `findOrThrow()`, `count()`, `exists()` and the pages then find more rows. `undefined` throws
  there too. Do not pass a filter from a request on as it came: a condition such as the owner of a
  row belongs in your code, as a plain value or with `eq`.
- The rows themselves are not returned. For them, write the query on `this.db` with
  `.returning()`.
- The table needs a primary key.

## Events after a commit

A listener must not hear of a row that is rolled back a moment later. `afterCommit(fn)`
runs `fn` once the outermost transaction has committed, and never after a rollback. Outside
a transaction it runs at once.

```ts
import { createEvent, EventBus } from 'hinojs/events'

const UserRegistered = createEvent<{ id: number }>('user.registered')

@Injectable()
class UserService extends Repository('users') {
  private bus = inject(EventBus)

  register(input: { email: string; name: string; passwordHash: string }) {
    return this.transaction(async () => {
      const user = await this.insert(input)
      this.afterCommit(() => this.bus.emit(UserRegistered, { id: user.id }))
      return user
    })
  }
}
```

The same goes for adding a job to a [queue](queues.md) and for sending mail. A callback
that throws is logged, and the transaction still counts as done, because the data is
committed. `transaction()` returns after the callbacks have finished.

A callback is lost when the process dies between the commit and its end, or when the queue it talks to
is down. For a job or an event that must not get lost, `outbox.add()` and `outbox.emit()` write it as a
row in the transaction: see [Outbox](outbox.md).

There is no automatic event for every write. A query through `this.db` would emit nothing,
and "a row changed" is rarely what a listener wants to know: emit what happened.

## Pages

`paginate()` returns one page and a cursor for the next. It pages by key, not by offset:
a row that is added in between moves nothing, and page 500 is as fast as page 1. For that the
table needs an index that has the columns that `where` compares with one value first, then `orderBy`, then
the primary key, the last two in the same direction. It serves `asc` and `desc`. With a range or a list in
`where`, such as `{ in: [...] }`, PostgreSQL still sorts all rows that match, for each page:

```ts
import { index, integer, pgTable, timestamp } from 'drizzle-orm/pg-core'

const orders = pgTable(
  'orders',
  {
    id: integer().primaryKey(),
    customerId: integer('customer_id').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  // For paginate({ where: { customerId }, orderBy: 'createdAt', limit: 20 }).
  (t) => [index('orders_customer').on(t.customerId, t.createdAt, t.id)],
)
```

Without it PostgreSQL reads and sorts every row that matches, for each page.

`hinojs/drizzle/zod` has the two schemas that make a page a [contract](validation.md), so
validation, the response filter, the [OpenAPI document](openapi.md) and the
[typed client](client.md) follow:

```ts
import { createSelectSchema } from 'drizzle-orm/zod'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'

const User = createSelectSchema(users).omit({ passwordHash: true })
const listUsers = { query: pageQuery(), response: pageOf(User) }

@Controller('users')
class UserController {
  private users = inject(UserService)

  // GET /users?limit=20&cursor=...  ->  { items: [...], nextCursor: '...' }
  @Get('', listUsers)
  list({ query }: Input<typeof listUsers>) {
    return this.users.paginate({ ...query, orderBy: 'email' })
  }
}
```

| Option | Meaning |
|---|---|
| `limit` | the size of the page. `0` reads no rows, for `total` alone. `pageQuery({ default: 20, max: 100 })` sets what a request may ask for |
| `cursor` | `nextCursor` of the page before. Without it, the first page |
| `orderBy` | one column that is `NOT NULL`, or [an expression](#order-by-an-expression). The primary key breaks ties. Default: the primary key |
| `direction` | `'asc'` (default) or `'desc'` |
| `where` | the filter that `findMany` takes |
| `total` | `true` also counts every row that matches. It is a second query, so it is off by default. `'lazy'` [counts later](#count-later) |
| `secret` | signs the cursors: see below |

`nextCursor` is `null` on the last page. A cursor is opaque to the client, and belongs to
one `orderBy`. The direction is not part of it, also with a `secret`: a client that turns the order around starts again
without a cursor. One that cannot be read, or whose values are not of the columns' types,
throws an `InvalidCursorError`, which `databaseErrors()` turns into a `400`. A cursor is
not signed: one that a client made by hand with values of the right types is a place to go
on from like any other, and it shows no row that `where` leaves out.

With `secret` a cursor is signed (HMAC-SHA256), and only one that this secret made for this table,
`orderBy` and `direction` is taken: any other is an `InvalidCursorError`. Give every instance of the app the same
secret, a long random one, and pass it after the request's query:
`this.paginate({ ...query, orderBy: 'email', secret: this.config.cursorSecret })`. The option without
a value throws, so that a missing variable does not leave the cursors unsigned. A signature does not
hide what a cursor holds.

A cursor is not secret either. It holds the `orderBy` value and the key of the last row of
the page, as base64 that anyone can read, and a client can make cursors to learn by trial
where rows lie. So do not order by, or page on behalf of a client by, a column that the
client may not see, whether or not the response schema leaves it out. The table needs a primary key of one column. A column
that can be `NULL` cannot order a page by its name: `paginate()` throws for it, because its rows without
a value would be on no page. As an expression it can.

### Count later

With `total: 'lazy'` the `total` of the page is a function. It counts when it is called, once for each call. In
[GraphQL](graphql.md) it is a resolver, so the rows are counted only when somebody asks for the field:

```ts
@Injectable()
class NoteService extends Repository('notes') {
  // { items: [...], nextCursor: '...', total: () => Promise<number> }
  page(limit: number, cursor?: string) {
    return this.paginate({ limit, cursor, total: 'lazy' })
  }
}
```

`limit: 0` with a `total` reads no rows and only counts. Its `nextCursor` is `null`.

### Order by an expression

`orderBy` also takes a piece of SQL, with the type of its value:

```ts
import { sql } from 'drizzle-orm'

@Injectable()
class UserService extends Repository('users') {
  byName(limit: number, cursor?: string) {
    return this.paginate({
      orderBy: { expression: (t) => sql`lower(${t.name})`, type: 'text' },
      limit,
      cursor,
    })
  }
}
```

- **Take the columns from `t`**, and not from `this.table`: the query gives the table another name. A subquery on
  another table works: ``sql`(select count(*) from ${notes} where ${notes.userId} = ${t.id})` ``.
- **`type`** is `text`, `integer`, `bigint`, `numeric`, `real`, `double precision`, `boolean`, `date`, `timestamp`,
  `timestamptz` or `uuid`. SQLite has `text`, `integer` and `real`. The value is converted to it, and the rows are
  sorted by the result, so `integer` for a fraction sorts by the whole number.
- **`NULL` is allowed.** Those rows are where the database sorts them: PostgreSQL has them last with `asc` and first
  with `desc`, SQLite the other way round.
- **A cursor belongs to one expression, with its parameters.** One of another order is an `InvalidCursorError`, also
  without a `secret`. So is one from before a change of the expression.
- **For speed it needs an index** on the expression and the primary key, such as
  ``index().on(sql`lower(${t.name})`, t.id)``. On SQLite the index is on `cast(lower(name) as text)`. The index
  saves the sorting. PostgreSQL goes straight to the page only with `desc`: with `asc`, and on SQLite, it still reads the
  rows before the page.

A row must have the same value on each page. `paginate()` refuses `random()`. It cannot see that `now()` is in the
expression in a way that moves the rows: sort by `created_at`, and not by `now() - created_at`. An aggregate or a window
function of the query itself is refused by the database, for it cannot be in a `where`. Put it into a subquery.

### A page as a query of your own

For a page that is not the rows of one table, such as one with a join, write a query of your own. The condition compares the value and the key of the last row as a pair, so that rows with the same value
are not lost:

```ts
import { sql } from 'drizzle-orm'

@Injectable()
class NoteService extends Repository('notes') {
  async longestLast(limit: number, after?: { length: number; id: number }) {
    const length = sql<number>`length(${this.table.text})`
    const rows = await this.db
      .select({ id: this.table.id, text: this.table.text, length })
      .from(this.table)
      .where(after && sql`(${length}, ${this.table.id}) > (${after.length}, ${after.id})`)
      .orderBy(length, this.table.id)
      .limit(limit + 1)
    const items = rows.slice(0, limit)
    const last = rows.length > limit ? items.at(-1) : undefined
    return { items, next: last ? { length: last.length, id: last.id } : null }
  }
}
```

The client gets `next` as it likes, for example as base64 text. Check what comes back before it goes into the query. When
the value is a time, note that PostgreSQL keeps microseconds and a `Date` milliseconds: a cursor made from a `Date` points
beside its row. Give the column `precision: 3`, or keep the time in the cursor as the database's own text.

## Pages by number

A screen with page numbers needs the count of all rows and a jump to page 7.
`paginateByOffset()` does that:

```ts
import { pageNumberQuery, pagesOf } from 'hinojs/drizzle/zod'

const User = createSelectSchema(users).omit({ passwordHash: true })
const listUsers = { query: pageNumberQuery(), response: pagesOf(User) }

@Controller('admin/users')
class AdminUserController {
  private users = inject(UserService)

  // GET /admin/users?page=2&limit=20  ->  { items: [...], total: 57, page: 2, pages: 3 }
  @Get('', listUsers)
  list({ query }: Input<typeof listUsers>) {
    return this.users.paginateByOffset({ ...query, orderBy: 'email' })
  }
}
```

It takes `page` (from 1), `limit`, `where`, `orderBy` and `direction`. The primary key
breaks ties, and here the column to order by may be `NULL`.

Use `paginate()` for everything else. To show page 500, the database reads the 499 pages
before it and throws them away; the count is a second query on every request; and a row
that is added while someone turns the pages moves every row after it, so one is shown
twice or not at all.

## Rows in batches

`batches()` goes through a table without holding it in memory, for a job that touches
every row:

```ts
@Injectable()
class UserService extends Repository('users') {
  async mailEveryone(send: (email: string) => Promise<void>) {
    for await (const users of this.batches({ size: 500 })) {
      for (const user of users) await send(user.email)
    }
  }
}
```

It takes `where`, `orderBy`, `direction` and `size` (default 500). Each batch is a query
of its own, by key as `paginate()` does it, so a batch is as fast at the end of the table
as at its start. The batches are not one snapshot: a row that is added behind the place
the loop has reached is not seen. The table needs a primary key of one column.

`insertMany()` is one statement, and PostgreSQL takes at most 65,535 values in one: 6,000 rows of ten
columns are fine, 7,000 are refused. Give it parts of 500 or 1,000 rows, inside `transaction()` when all or none
have to be there. Larger ones are not faster.
## Errors

`databaseErrors()` is an [error mapper](errors.md#errors-of-your-own):

```ts
import { databaseErrors } from 'hinojs/drizzle'

const app = await createApp({
  controllers: [UserController],
  mapError: databaseErrors({
    users_email_unique: 'That email is already registered',
    notes_user_id_users_id_fkey: () => new NotFoundException('No such user'),
  }),
})
```

- A unique violation, a foreign-key violation and an exclusion violation (`23P01`) become a `409`
  whose detail names no constraint and no SQL.
- A constraint gets its own error by its name in the database: a string is the detail of
  the `409`, a function returns the error. The names are in the migration that Drizzle Kit
  wrote. Give a unique constraint a name you choose with `.unique('users_email_unique')`.
- An `InvalidCursorError` becomes a `400`.
- A `StaleRowError` becomes a `409`, and so does a transaction that PostgreSQL refused for
  a concurrent one (`40001`, `40P01`) after the retries that were asked for.
- A statement that a timeout stopped (`57014`) and a lock that was not given (`55P03`)
  become a `503`. [Concurrency](concurrency.md) has all four.
- A parameter that PostgreSQL cannot read as its type becomes a `400` that names no value and no
  column: a number that is too large for the column (`22003`), a text that is not a number, a UUID
  or a value of the enum (`22P02`), a date that there is not (`22007`, `22008`), and the character
  NUL (`22021`, `22P05`). The database cannot know whether the client or your code made the value, so
  the log gets a **warning** with the error. A schema on the route is still better: it answers
  before the query and says which field is wrong.
- A check constraint (`23514`) becomes a `409` when you name it here, and stays a `500` when you do not.
- Every other error of the database stays a `500` without detail. These stay one on purpose, because
  the value was read and the table or the SQL refused it: a sum that overflows and a cast in the SQL
  (`22003`, `22P02` without a parameter), a `numeric` with too many digits (`22003`), a text that is
  too long for `varchar(n)` (`22001`) and a missing value (`23502`). Say those limits in the schema.

`mapError` also takes an array, so it stands beside mappers of your own:
`mapError: [myErrors, databaseErrors()]`.

## Testing

`memoryDatabase()` puts PostgreSQL in memory ([PGlite](https://pglite.dev)) in the place of
the real connection and applies the committed migrations. It is your own `Database` class
with another connection, so transactions and repositories behave as in production.

```ts
import { fileURLToPath } from 'node:url'
import { memoryDatabase } from 'hinojs/drizzle'
import { createTestApp } from 'hinojs/testing'

const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

const app = await createTestApp({
  controllers: [UserController],
  overrides: [await memoryDatabase(Database, { migrations })],
})
```

It is useful outside a test too, for a demo or to run the application without a server. List it in
`providers` then, and install PGlite as a dependency and not as a development one:

```ts
const app = await createApp({
  controllers: [UserController],
  // The last provider of a class wins: without a DATABASE_URL, PostgreSQL in this process.
  providers: process.env.DATABASE_URL ? [] : [await memoryDatabase(Database, { migrations })],
})
```

Its data is gone when the process ends. `testDatabase()` is its old name, which still works and is
deprecated.

Every app built with it starts with an empty database, and `connect` is never called, so
a test needs no `DATABASE_URL` and no server. Without `migrations` the database is empty
and the test creates what it needs. See [Testing](testing.md).

A test usually starts by putting rows in. Write one plain function for each table, with
a default for every column, and no library is needed:

```ts
let n = 0
const aUser = (users: UserService, values: Partial<Parameters<UserService['insert']>[0]> = {}) =>
  users.insert({ email: `user${++n}@example.com`, name: 'Ada', passwordHash: 'x', ...values })

const ada = await aUser(app.get(UserService), { name: 'Ada' })
```

## Seeds

Rows that production needs, such as the list of countries, belong in a migration:
`drizzle-kit generate --custom --name=seed_countries`, as [Database](database.md) shows.

Rows for a developer's own database are a script that is run by hand. It boots the
application without a port, so it uses the services with their rules, and closes it:

```ts
// seed.ts: npx tsx seed.ts
const app = await createApp({ providers: [UserService] })
const users = app.get(UserService)

await users.transaction(async () => {
  await users.upsert({ email: 'ada@example.com', name: 'Ada', passwordHash: 'x' }, { target: 'email' })
  await users.upsert({ email: 'bob@example.com', name: 'Bob', passwordHash: 'x' }, { target: 'email' })
})
await app.close()
```

`upsert()` makes the script safe to run twice. For thousands of made-up rows, Drizzle has
a package of its own, `drizzle-seed`; check that it supports the version of Drizzle you
use.

## Seeing the queries

`queryLogger()` is a value for Drizzle's own `logger` option. It writes every query to
Hino's [logger](lifecycle.md), at debug level:

```ts
import { defineDatabase, queryLogger } from 'hinojs/drizzle'

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(Env).DATABASE_URL, { relations, logger: queryLogger() }),
)
```

- The line has the SQL and not the parameters, which hold what users typed: an email, a
  password hash, a token. `queryLogger({ params: true })` writes them too, for a
  developer's own machine.
- Drizzle calls a logger before the query runs, so the line has no duration. To find slow
  queries, let PostgreSQL log them: `log_min_duration_statement = 200` writes every
  statement that took more than 200 ms to the server's log.
- The request's id is not on the line. Hino keeps no current request in a global.
- `memoryDatabase()` makes its own connection, so it has a `logger` of its own. With it a test can
  [count the queries](batching.md#count-the-queries-in-a-test):
  `memoryDatabase(Database, { migrations, logger: { logQuery: (query) => queries.push(query) } })`. The migrations are
  not in it.

## One database for several tenants

When every row belongs to a customer, a filter in each query is easy to forget once, and
one forgotten filter shows a customer another's data. `hinojs/drizzle` has no tenant option
for that reason: let PostgreSQL keep the rule, with row-level security. The policy is in
a custom migration:

```sql
alter table notes enable row level security;
alter table notes force row level security;
create policy tenant on notes
  using (tenant_id = current_setting('app.tenant', true)::integer);
```

The tenant is set at the start of a transaction, and every repository that takes part in
it sees only that tenant's rows, also through `with`:

```ts
import { sql } from 'drizzle-orm'

@Injectable()
class Tenancy {
  private database = inject(Database)

  /** Runs `fn` as one tenant. */
  as<T>(tenantId: number, fn: () => Promise<T>) {
    return this.database.transaction(async () => {
      await this.database.db.execute(sql`select set_config('app.tenant', ${String(tenantId)}, true)`)
      return fn()
    })
  }
}
```

- `true` as the third argument makes the setting last for this transaction only. Without a
  transaction the setting would stay on a connection that the pool gives to the next
  request.
- Outside `as()` there is no tenant. `current_setting('app.tenant', true)` is then `NULL`,
  the policy matches no row, and a forgotten call shows nothing instead of everything.
- The policy also checks rows that are written: an insert for another tenant is refused.
- **The role that owns the table is not held by a policy** unless the table has `force row
  level security`, and a superuser never is. Let the application connect as a role that
  is neither, and run the migrations as another one.
- This is a transaction for each piece of work on such a table, which holds a connection
  while it runs. That is the price. Keep slow work that is not the database outside
  `as()`.
- Test it against a PostgreSQL server with the application's role. PGlite connects as a
  superuser, which no policy holds.

## Soft delete

A row that is marked as deleted and kept is a column and a filter, written in the
service's own methods:

```ts no-check
// schema.ts: deletedAt: timestamp('deleted_at', { withTimezone: true })
@Injectable()
class NoteService extends Repository('notes') {
  active(userId: number) {
    return this.findMany({ where: { userId, deletedAt: { isNull: true } } })
  }

  remove(id: number) {
    return this.update(id, { deletedAt: new Date() })
  }
}
```

The base methods do not know the column: `findById()` and a `with: { notes: true }` of
another repository still return the row, so filter there too. A unique column needs a
partial index, or a deleted row keeps its value taken:
``uniqueIndex().on(t.email).where(sql`deleted_at is null`)``.

## Returning a query from a handler

`findMany()` returns Drizzle's query, which is awaited like a promise but is not one. A
handler may return it as it is:

```ts
@Controller('notes')
class NoteController {
  private notes = inject(NoteService)

  @Get('')
  list() {
    return this.notes.findMany({ orderBy: { createdAt: 'desc' }, limit: 50 })
  }
}
```

## SQLite

`hinojs/drizzle/sqlite` is the same layer on SQLite: the same `defineDatabase()`, `Repository`,
`transaction()`, `afterCommit()`, pages, writes by filter and version column, and the
[outbox](outbox.md) works with it. The [SQLite example](../examples/sqlite/README.md) is an app
on it. What differs is here. The section on [tenants](#one-database-for-several-tenants) uses
row-level security, which SQLite does not have.

### Install and connect

```powershell
pnpm add drizzle-orm@rc zod
pnpm add -D drizzle-kit@rc
```

The tables are those of `sqliteTable()`, and the `dialect` of Drizzle Kit is `sqlite`:

```ts
// schema.ts
import { defineRelations, sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: integer().primaryKey({ autoIncrement: true }),
  email: text().notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`),
})

export const relations = defineRelations({ users })
```

With the `node:sqlite` of Node 22.16, 24 or later, or of Bun, no other package is needed:

```ts
// database.ts
import { createConfig, inject } from 'hinojs'
import { nodeSqlite } from 'hinojs/drizzle/node-sqlite'
import { defineDatabase } from 'hinojs/drizzle/sqlite'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_FILE: z.string() }), { name: 'environment' })

export const { Database, Repository } = defineDatabase(relations, () =>
  nodeSqlite({ path: inject(Env).DATABASE_FILE, relations }),
)
```

- `nodeSqlite` opens the file, or makes it, sets it to WAL with `synchronous` `full`, and turns
  foreign keys on. Without `path` the database is in memory. `logger` takes `queryLogger()` of
  `hinojs/drizzle/sqlite`, and `wal: false` is for a file system that cannot do WAL, such as one
  of a network.
- It is a function of Hino and not Drizzle's `drizzle-orm/node-sqlite`: that driver is
  synchronous, and its `transaction()` commits before an `async` function has done anything.
  Drizzle's synchronous drivers, `bun:sqlite` too, are refused by the types and when they
  connect. On Bun use `nodeSqlite`.

libSQL is the other driver, with Drizzle's own `drizzle-orm/libsql`: `pnpm add @libsql/client`,
0.18 or later, which also runs on Node 22.12. Its `url` is a file (`file:app.db`), `:memory:` or
a server (`libsql://...`):

```ts
import { drizzle } from 'drizzle-orm/libsql'
import { defineDatabase } from 'hinojs/drizzle/sqlite'

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle({ connection: { url: 'file:app.db' }, relations }),
)
```

For a file, take `nodeSqlite` when you can. libSQL is for a server, for
[Cloudflare Workers](cloudflare.md#database) and for an older Node.

### One writer, one queue

SQLite takes one writer at a time, and `nodeSqlite`, or a libSQL client on a file or in memory,
has one connection. So Hino puts every statement and every transaction into one queue, first
come, first served:

- **A transaction has the database to itself** until it ends. Every query outside of it waits,
  reads too. So no query sees half of it, none slips into it, and two transactions cannot both
  read a balance and both take from it.
- **Keep what is slow and is not the database outside of `transaction()`**, such as a call to
  another server or a mail. While it waits, every request that reads the database waits too.
- A query waits for `wait` milliseconds, 10000 by default:
  `defineDatabase(relations, connect, { wait: 5000 })`. Then it is refused with a
  `DatabaseBusyError`, which `databaseErrors()` turns into a `503`, and nothing was done. The
  error of a query is Drizzle's own, with the `DatabaseBusyError` as its `cause`. A transaction
  that has the database for half as long is a warning in the log.
- Another process on the same file is waited for in the same way. The process is not blocked
  meanwhile: the driver does not wait, and Hino asks again after a few milliseconds.
- Every transaction begins `immediate`, with no option for it, and there are no isolation
  levels. `{ lock: 'update' }` is a plain read inside a transaction, and still throws outside
  one, so a service moves over unchanged.
- `retry` runs a transaction again when SQLite refused it for another one. It is rarely needed,
  and a `DatabaseBusyError` has waited already and is not run again.
- `root` inside `transaction()` throws, for it would wait for the transaction that it is in. Use
  `db`. Code that lost the context of the transaction, such as a callback that was registered
  outside of it, is not recognised: its query on `root` waits for `wait`, and fails.
- At shutdown, those who wait are refused at once.
- The health check never waits for a transaction. It asks the database when it is free, says
  that it is up while a transaction is within `wait`, and down once one is over it, for then
  every query is refused.

### libSQL

For a file and for memory the queue is in front of the client, and a file is set to WAL.

- `execute()`, `batch()` and `migrate()` of the client take their turn. `transaction()` of the
  client is refused, for it would be beside the queue: use that of the `Database`.
- **It can crash the process.** `libsql` 0.5.29, the native package under `@libsql/client` 0.18, can
  close a connection twice ([libsql-js#247](https://github.com/tursodatabase/libsql-js/issues/247)): an
  access violation or a segmentation fault, mostly when the application stops and in tests that open many
  databases. Hino cannot prevent it. For a file use `nodeSqlite`, which does not use this code.
- **`executeMultiple()` and `sync()` are not run again when the database is busy.** A script
  stores each statement by itself, so a second run would store the first ones again, and what
  half a sync leaves is not known. It is a `DatabaseBusyError` that says a part may be stored.

Over HTTP there is no queue, and `wait` means nothing: the server decides.

- Reads go on beside a transaction and see the state before it. Writes wait on the server.
- The server ends a transaction in which nothing was sent for about 10 seconds, and one that
  others wait for after about 5. Nothing of it is stored, and it is a `503`. So keep
  transactions short.
- It is not for many writers: 30 transactions at once all came through, and took 4 seconds in
  one run and 46 in another. The disk of the server decides: with its data in memory they took
  0.2 seconds.
- With too many transactions at once the server answers `429`, and nothing of those is stored.
- It has `synchronous` at `normal` and refuses to change it, so a power cut can undo the last
  commits. That matters for the [outbox](outbox.md#on-sqlite), which works over HTTP.
- An error has only SQLite's primary code and its message, which `databaseErrors()` reads.

### What differs from PostgreSQL

- **SQLite sorts `NULL` first, PostgreSQL last.** It matters for `orderBy` and
  `paginateByOffset()`.
- SQLite refuses hardly any parameter. An id of 2^40 is a `404` and no `400`, and a text is as long
  as it is: say the limits in the schema of the route.
- An integer above 2^53 in a column of numbers is a `RangeError`, and `sql` on `nodeSqlite` gives
  a `bigint`, which `JSON.stringify` refuses. **Inside `with` such a number is rounded, without
  an error**, on both drivers, for Drizzle reads those rows as JSON. Keep such a number in a
  `text` column.
- libSQL's client cuts a text at the character NUL when it reads it.
- For a date, `integer({ mode: 'timestamp_ms' })` with the default
  ``sql`(unixepoch('subsec') * 1000)` `` holds whole milliseconds, which a cursor keeps.

### SQLite's errors

```ts
import { databaseErrors } from 'hinojs/drizzle/sqlite'

const app = await createApp({
  controllers: [UserController],
  mapError: databaseErrors({ users_email_unique: 'That email is already registered' }),
})
```

- A unique and a foreign-key violation are a `409`, also `on delete restrict`. A check constraint
  is one when you name it here. Not null, a trigger of your own and a value of the wrong type
  stay a `500`. A database that was not free in time is a `503`, an `InvalidCursorError` a `400`
  and a `StaleRowError` a `409`.
- The keys are Drizzle's names, as on PostgreSQL: a unique column (`users_email_unique`),
  `unique()`, a unique index and the primary key (`memberships_pk`). A check and an index on an
  expression are named by their own names. SQLite says which columns failed and Hino reads the
  name from the table, so the table has to be in the relations of a `defineDatabase()`. A
  constraint of another table, or an index with `desc()`, has no name here: it is the plain `409`.
- **A foreign key cannot be named**, for SQLite does not say which one failed. The types refuse a
  key that ends in `_fk` or `_fkey` in an object that is written in the call. In a map that is
  typed loosely, such as `Record<string, string>`, **such an entry is dropped without a word**.

### Testing on SQLite

`memoryDatabase()` of `hinojs/drizzle/node-sqlite` puts SQLite in memory in the place of the
connection, also when the application uses libSQL, and applies the committed migrations. It
needs `node:sqlite`.

```ts
import { fileURLToPath } from 'node:url'
import { memoryDatabase } from 'hinojs/drizzle/node-sqlite'
import { createTestApp } from 'hinojs/testing'

const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

const app = await createTestApp({
  controllers: [UserController],
  overrides: [await memoryDatabase(Database, { migrations })],
})
```

A raw write without `returning()` resolves here with `changes`, as `node:sqlite` says it, and
libSQL has `rowsAffected`. Code that reads one of them does not work with the other. Use
`returning()`, or `updateMany()` and `deleteMany()`, which count on both.

### Why not D1

D1 has `batch()` and no transaction that stays open across `await`: it refuses `begin` and
`savepoint`. So `transaction()`, `afterCommit()` and the outbox could not keep what they promise.
The other methods worked in a trial, but a repository that works or fails by its database is not
built: `defineDatabase()` refuses a D1 database when it connects. Use Drizzle itself with D1 and
its `batch()`, or libSQL over HTTP. SQLite in a Durable Object is not supported.

## What it does not do

- **MySQL.** It has no `returning`, so each write would need a second query.
- **Soft delete and a tenant filter as options.** A filter that must also reach nested
  `with` relations is easy to get wrong. [Soft delete](#soft-delete) and
  [tenants](#one-database-for-several-tenants) say what to do instead.
- **Callbacks on writes, and rows that know what changed in them.** A service method is
  the place for what happens with a write.
- **A warning for slow queries.** Drizzle has no hook that knows how long a query took.
- **A filter language of its own.** `where` is Drizzle's.
- **Controllers generated from a table.** A route is written, with its contract.
- **A transaction per request, and migrations at boot.** [Database](database.md) gives
  the reasons.

## In Nest and in Hino

| In Nest | In Hino |
|---|---|
| `TypeOrmModule.forRoot()` | `defineDatabase(relations, connect)` |
| `TypeOrmModule.forFeature([User])` | nothing: no table is registered |
| `@InjectRepository(User) private users: Repository<User>` | `class UserService extends Repository('users')` |
| `repository.find()`, `findOneBy()`, `save()` | `findMany()`, `findFirst()`, `insert()`, `update()`, `upsert()` |
| `findOneOrFail()` and an exception filter | `getById()`, `findOrThrow()`: a `NotFoundException` |
| `dataSource.transaction((manager) => ...)` and passing `manager` on | `this.transaction(() => ...)`; nothing is passed on |
| `@Transactional()` from a community package | `this.transaction()` |
| a `QueryFailedError` filter | `mapError: databaseErrors()` |
| `nestjs-typeorm-paginate` | `paginate()` with `pageQuery()` and `pageOf()`; by number, `paginateByOffset()` |
| `repository.update({ where }, patch)`, `delete({ where })` | `updateMany(where, patch)`, `deleteMany(where)` |
| `@VersionColumn()`, `setLock('pessimistic_write')` | a `version` column and `{ lock: 'update' }`: see [Concurrency](concurrency.md) |
| `logging: true` | `logger: queryLogger()` |
