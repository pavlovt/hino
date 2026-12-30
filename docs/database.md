# Database: Drizzle and Drizzle Kit

Hino has no database module, and it needs none: a database is one provider. This guide
shows where it goes, with [Drizzle](https://orm.drizzle.team) on PostgreSQL, and how
Drizzle Kit's migrations fit in. The [drizzle example](../examples/drizzle/README.md) is all of it as a tested app.

If you know Nest: there is no `TypeOrmModule.forRoot()`, no `forFeature()` and no
`@InjectRepository()`. Do not write a module for the database.

This guide is written for Drizzle 1.0, which is a release candidate at the time of
writing. [Drizzle 0.x](#drizzle-0x) says what differs in 0.45.

## Install

```powershell
pnpm add drizzle-orm@rc pg
pnpm add -D drizzle-kit@rc @types/pg @electric-sql/pglite
```

`pg` is the PostgreSQL driver. `@electric-sql/pglite` is PostgreSQL in memory, for tests.

## The schema file

```ts
// schema.ts
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})

export const notes = pgTable('notes', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  text: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const relations = defineRelations({ users, notes }, (r) => ({
  users: { notes: r.many.notes() },
  notes: { author: r.one.users({ from: r.notes.userId, to: r.users.id }) },
}))
```

**The schema file imports nothing from the application.** Drizzle Kit loads it by itself,
with its own loader and without your `tsconfig.json`. A schema file that imports `hinojs`, a
service or a path alias can fail there, with an error that does not name the cause. Tables
and relations only.

```ts
// drizzle.config.ts: read by Drizzle Kit, never by the application
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL! },
})
```

## The `Database` provider

```ts
// database.ts
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db = drizzle(inject(Env).DATABASE_URL, { relations })

  constructor() {
    // When the database restarts, the pool tells of each idle connection that it lost, and makes new
    // ones. Without a listener this event ends the process.
    const logger = inject(Logger)
    this.db.$client.on('error', ({ message }) => logger.warn('Database connection lost', { message }))
  }

  async checkHealth() {
    await this.db.execute(sql`select 1`)
  }

  async onApplicationShutdown() {
    await this.db.$client.end()
  }
}
```

- It is created at boot, from the checked [configuration](configuration.md). A missing
  `DATABASE_URL` stops the boot. The pool connects on the first query.
- The listener for `error` keeps the process alive when the database restarts or a connection is cut.
  The class of [`defineDatabase()`](repositories.md) has one already.
- `checkHealth()` makes the [health endpoint](lifecycle.md) ask the database.
- `onApplicationShutdown()` closes the pool on `app.close()`, after the requests in flight
  have finished.
- It is a class, and not a token with `useFactory`, because the two hooks are methods of a
  provider and a Drizzle object has none, and because a test replaces a class by name.

A service takes the Drizzle object from it. There is nothing to register for a table:

```ts
import { eq } from 'drizzle-orm'

@Injectable()
class UserService {
  private db = inject(Database).db

  byEmail(email: string) {
    return this.db.select().from(users).where(eq(users.email, email))
  }

  // the relation from schema.ts: a user with their notes, in one query
  find(id: number) {
    return this.db.query.users.findFirst({ where: { id }, with: { notes: true } })
  }
}
```

## Schemas from tables

`drizzle-orm/zod` turns a table into Zod schemas, and a route's schemas are Zod schemas.
So one table gives four things: the migration, the query types, the validation of a
request, and the shape of a response.

```ts
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod'
import { z } from 'zod'

const User = createSelectSchema(users).omit({ passwordHash: true })

const createUser = {
  body: createInsertSchema(users).pick({ email: true, name: true }).extend({ password: z.string().min(8) }),
  response: User,
}

@Controller('users')
class UserController {
  private users = inject(UserService)

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return this.users.create(body) // the row has passwordHash; the response schema removes it
  }
}
```

Leaving `passwordHash` out of the response schema is what keeps it on the server. The
[OpenAPI document](openapi.md) follows the same schemas. `createUpdateSchema(users)` makes
every column optional, for a `PATCH`.

## Drizzle Kit by task

| Task | Command |
|---|---|
| The schema changed: write a migration | `drizzle-kit generate --name=add_notes`, then commit `migrations/` |
| Apply the migrations | `drizzle-kit migrate` |
| Two branches each added a migration: is the history still consistent? | `drizzle-kit check`, in CI |
| Try a schema on a local database, with no migration file | `drizzle-kit push` |
| A data change, or SQL that Drizzle Kit cannot write | `drizzle-kit generate --custom --name=seed_users` |
| Start from a database that already exists | `drizzle-kit pull` |
| Look at the data | `drizzle-kit studio` |
| Print the schema as SQL | `drizzle-kit export` |
| Come from Drizzle 0.x | `drizzle-kit up`, once |

`generate` and `check` need no database, so CI can run both. If `generate` writes a file
in CI, someone changed `schema.ts` and did not commit the migration. Nest's
`synchronize: true` is `drizzle-kit push`, and like it belongs on a local database only.

Each migration is a folder in `migrations/`, named with a timestamp, that holds
`migration.sql` and a snapshot of the schema. Commit them, and do not edit one that has
been applied anywhere.

## Migrations at deploy

Apply them in one step that runs before the new version starts: `drizzle-kit migrate`.
Where development dependencies are not installed, a small script does the same with the
ORM alone:

```ts
// migrate.ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'

const db = drizzle(process.env.DATABASE_URL!)
await migrate(db, { migrationsFolder: './migrations' })
await db.$client.end()
```

Do not migrate in `onApplicationBootstrap`. Several instances that start together would
each try, and an app that cannot migrate would be an app that cannot start. A migration
also has to work with the version that is still running while it is applied: add a column
in one release and start to require it in the next.

## Transactions

A transaction belongs in the service method that needs one. A method that must be able to
take part in a caller's transaction accepts it as an argument:

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

type Db = NodePgDatabase<typeof relations> // or: Database['db']
/** The database, or a transaction of it. */
type Executor = Db | Parameters<Parameters<Db['transaction']>[0]>[0]

@Injectable()
class UserService {
  private db: Db = inject(Database).db

  create(input: { email: string; name: string; passwordHash: string }) {
    return this.db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values(input).returning()
      await this.addNote(user!.id, `Welcome, ${input.name}`, tx)
      return user
    })
  }

  async addNote(userId: number, text: string, db: Executor = this.db) {
    const [note] = await db.insert(notes).values({ userId, text }).returning()
    return note
  }
}
```

Hino has no transaction per request. One can be built from a
[middleware class](middleware.md#middleware-that-uses-a-service) and a request-scoped
provider, but it holds a connection for the whole request, also while the request waits
for something that is not the database. Prefer the method above.

A job that is added after the commit is lost when the process dies in between. With the
transactions of [`hinojs/drizzle`](#a-repository-layer) the [outbox](outbox.md) stores the job in the
transaction itself.

## Errors

A service should not catch the database's errors to turn them into HTTP errors. Say once
what they mean, in [`mapError`](errors.md#errors-of-your-own):

```ts
/** The PostgreSQL error code of a failed query. Drizzle wraps the driver's error as `cause`. */
function postgresCode(error: unknown): string | undefined {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ('code' in e && typeof e.code === 'string') return e.code
  }
}

const app = await createApp({
  controllers: [UserController],
  mapError(error) {
    const code = postgresCode(error)
    if (code === '23505') return new ConflictException('That email is already registered') // unique
    if (code === '23503') return new NotFoundException('No such user') // foreign key
  },
})
```

An error that `mapError` does not know stays a `500` without detail, so a constraint name
or a piece of SQL never reaches the client.

## Testing

A test replaces `Database` with one on PGlite and applies the committed migrations. So a
test runs the SQL that production runs, every test app starts with an empty database, and
neither a developer nor CI needs a PostgreSQL server.

```ts
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { createTestApp } from 'hinojs/testing'

class TestDatabase implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly client = new PGlite()
  readonly db = drizzle({ client: this.client, relations })

  async onApplicationBootstrap() {
    await migrate(this.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) })
  }

  async onApplicationShutdown() {
    await this.client.close()
  }
}

const app = await createTestApp({
  controllers: [UserController],
  overrides: [{ provide: Database, useClass: TestDatabase }],
})
```

This is why the provider is a class: `overrides` puts another class in its place, and
every service that injects `Database` gets the test one. See [Testing](testing.md).

## A repository layer

Everything above is Drizzle and one provider, and that is enough. When the same
`findById`, `insert` and `update` are written in service after service, `hinojs/drizzle`
has them as a base class: `class UserService extends Repository('users')`. It also gives
every service one transaction without the `tx` argument, a contract for pages and an
error mapper for the codes above. It is optional, for PostgreSQL and, with
`hinojs/drizzle/sqlite`, for [SQLite](repositories.md#sqlite), and described in
[Repositories](repositories.md). Row locks, a version column and a transaction that is run
again are in [Concurrency](concurrency.md).

## Other ORMs

Kysely, Prisma, Mongoose and the MongoDB driver are in [Kysely, Prisma and MongoDB](orms.md). For TypeORM
entities of an application that is moving, see [Coming from Nest](coming-from-nest.md#typeorm-while-both-apps-run).

## Other databases

On Cloudflare Workers, PostgreSQL goes through Hyperdrive and D1 is used with Drizzle itself: see
[Cloudflare Workers](cloudflare.md#database), and turn Hyperdrive's query cache off.

The parts stay the same; the imports change.

| Database | Tables from | `drizzle()` from | Driver package |
|---|---|---|---|
| PostgreSQL | `drizzle-orm/pg-core` | `drizzle-orm/node-postgres` | `pg` |
| MySQL | `drizzle-orm/mysql-core` | `drizzle-orm/mysql2` | `mysql2` |
| SQLite | `drizzle-orm/sqlite-core` | `drizzle-orm/node-sqlite` | none: Node's own `node:sqlite` |

Set `dialect` in `drizzle.config.ts` to `postgresql`, `mysql` or `sqlite`. The error codes
in `mapError` are the database's own, so they differ too.

The `transaction()` of Drizzle's `node-sqlite` commits before an `async` function has done
anything. For transactions that wait, use `nodeSqlite()` of
[`hinojs/drizzle/node-sqlite`](repositories.md#sqlite) or libSQL.

## Drizzle 0.x

In `drizzle-orm` 0.45 and `drizzle-kit` 0.31, three things differ from this guide:

- **Migrations folder.** Numbered `.sql` files and `meta/_journal.json`, not a folder for
  each migration. `drizzle-kit up` converts it when you move to 1.0.
- **Zod schemas.** They come from the package `drizzle-zod`, not from `drizzle-orm/zod`.
- **Relations.** They are declared with `relations()` for each table and passed to
  `drizzle()` as part of `schema`, not with `defineRelations()`.

## In Nest and in Hino

| In Nest | In Hino |
|---|---|
| `TypeOrmModule.forRoot()`, `forFeature()` | one `Database` provider; nothing to register for a table |
| `@InjectRepository(User)` | `inject(Database).db` and the table from `schema.ts` |
| entity classes with decorators | tables in `schema.ts`, with no decorators |
| a DTO class next to the entity | `createInsertSchema(users)` |
| `synchronize: true` | `drizzle-kit push`, on a local database only |
| TypeORM's migration commands | `drizzle-kit generate` and `drizzle-kit migrate` |
