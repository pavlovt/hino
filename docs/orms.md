# Database: Kysely, Prisma and MongoDB

Hino has no database module, and it needs none: a database is one provider. So an application
on any ORM works. This guide shows where [Kysely](https://kysely.dev) and
[Prisma](https://www.prisma.io/orm) go, on PostgreSQL. Each has a tested app:
[kysely](../examples/kysely/README.md) and [prisma](../examples/prisma/README.md). For Drizzle
see [Database](database.md). For MongoDB see [Mongoose and the MongoDB driver](#mongoose-and-the-mongodb-driver).

## What is not there

`hinojs/drizzle` is the one repository layer that Hino has. Without Drizzle there is:

- no `Repository` base class, and no transaction that services find without an argument,
- no `paginate`: write the cursor or the page in your query,
- no factory for test rows, and no `memoryDatabase`.

The [outbox](outbox.md#kysely-and-prisma), which stores a job or an event with the data it is about,
is there for both: `kyselyOutbox()` of `hinojs/outbox/kysely` and `prismaOutbox()` of
`hinojs/outbox/prisma`.

The rest of Hino does not know which ORM you use. The [cache](cache.md), the
[locks](locks.md), the [rate limits](rate-limiting.md) and the [idempotency keys](idempotency.md)
keep their data in stores of their own.

## Kysely

```powershell
pnpm add kysely pg
pnpm add -D @types/pg @electric-sql/pglite
```

### The tables

Kysely reads nothing from the database. You write the types of the tables, and keep them like
the migrations.

```ts
// schema.ts
import type { Generated } from 'kysely'

export interface Tables {
  users: { id: Generated<number>; email: string; name: string; password_hash: string }
  notes: { id: Generated<number>; user_id: number; text: string }
}
```

### The `Database` provider with Kysely

```ts
// database.ts
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { Pool } from 'pg'
import { z } from 'zod'
import type { Tables } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db: Kysely<Tables>

  constructor() {
    const pool = new Pool({ connectionString: inject(Env).DATABASE_URL })
    const logger = inject(Logger)
    pool.on('error', ({ message }) => logger.warn('Database connection lost', { message }))
    this.db = new Kysely<Tables>({ dialect: new PostgresDialect({ pool }) })
  }

  async checkHealth() {
    await sql`select 1`.execute(this.db)
  }

  async onApplicationShutdown() {
    await this.db.destroy()
  }
}
```

- It is created at boot, from the checked [configuration](configuration.md). A missing
  `DATABASE_URL` stops the boot. The pool connects on the first query.
- The listener for `error` keeps the process alive when the database restarts or a connection is
  cut.
- `checkHealth()` makes the [health endpoint](lifecycle.md) ask the database.
- `onApplicationShutdown()` ends the pool on `app.close()`, after the requests in flight have
  finished.

### Transactions with Kysely

A method that must be able to take part in a caller's transaction takes the database as an
argument. A `Transaction` of Kysely is a `Kysely`, so one type is enough.

```ts
import type { Kysely } from 'kysely'

@Injectable()
class UserService {
  private db: Kysely<Tables> = inject(Database).db

  create(input: { email: string; name: string; password_hash: string }) {
    return this.db.transaction().execute(async (trx) => {
      const user = await trx.insertInto('users').values(input).returningAll().executeTakeFirstOrThrow()
      await this.addNote(user.id, `Welcome, ${user.name}`, trx)
      return user
    })
  }

  addNote(userId: number, text: string, db: Kysely<Tables> = this.db) {
    return db.insertInto('notes').values({ user_id: userId, text }).returningAll().executeTakeFirstOrThrow()
  }
}
```

The tables give no schemas for the routes. Write them with zod, and leave `password_hash` out of
the response schema.

### Errors with Kysely

Kysely passes the errors of `pg` on, with PostgreSQL's codes. `databaseErrors()` of
`hinojs/postgres` reads them. It imports no ORM and no driver.

```ts
import { databaseErrors } from 'hinojs/postgres'

const app = await createApp({
  controllers: [UserController],
  mapError: databaseErrors({ users_email_unique: 'That email is already registered' }),
})
```

| PostgreSQL | The answer |
|---|---|
| a unique, foreign-key or exclusion violation | `409`, with the detail that you gave the constraint, or one that names nothing |
| a check violation | `409` for a constraint that you named here, else `500` |
| a serialization failure or a deadlock | `409` |
| a statement timeout or a lock that was not free | `503` |
| a parameter that is not a value of its type | `400`, with a warning in the log |

Name your constraints in the migration, so that you can give them a text here. For your own
errors, write a [mapper](errors.md#errors-of-your-own) that calls this one for the rest. It is for
PostgreSQL only.

### Migrations

Kysely has a migrator of its own, in `kysely/migration`. The example keeps the
[migrations](../examples/kysely/migrations.ts) in one file and applies them with
[`migrate.ts`](../examples/kysely/migrate.ts), in a step that runs before the new version starts.
Do not migrate in `onApplicationBootstrap` of the real provider: several instances that start
together would each try.

### Testing with Kysely

A test replaces `Database` with one on PGlite, PostgreSQL in memory, and applies the same
migrations. No server is needed, also not in CI.

```ts
import { PGlite } from '@electric-sql/pglite'
import { createTestApp } from 'hinojs/testing'
import { Kysely, PGliteDialect, sql } from 'kysely'

class TestDatabase implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly client = new PGlite()
  readonly db = new Kysely<Tables>({ dialect: new PGliteDialect({ pglite: this.client }) })

  async onApplicationBootstrap() {
    await migrate(this.db)
  }

  async checkHealth() {
    await sql`select 1`.execute(this.db)
  }

  async onApplicationShutdown() {
    await this.db.destroy()
  }
}

const app = await createTestApp({
  controllers: [UserController],
  overrides: [{ provide: Database, useClass: TestDatabase }],
})
```

See [Testing](testing.md).

## Prisma

This part is written for Prisma 7, with `@prisma/client`. Prisma 8 has other packages and is not
covered here, so ask for version 7 by name.

```powershell
pnpm add @prisma/client@7 @prisma/adapter-pg@7
pnpm add -D prisma@7 @electric-sql/pglite @electric-sql/pglite-socket
```

pnpm may ask whether the install scripts of `prisma` and `@prisma/engines` may run. You can say
no: `prisma generate` and `prisma migrate deploy` work without them. The first `migrate deploy`
then downloads the schema engine, so the step that runs it needs the network. To have the engine
there after the install, allow the scripts with `pnpm approve-builds`.

### The schema and the client

```prisma
// schema.prisma
generator client {
  provider            = "prisma-client"
  output              = "./generated"
  runtime             = "nodejs"
  moduleFormat        = "esm"
  importFileExtension = "js"
}

datasource db {
  provider = "postgresql"
}

model User {
  id           Int    @id @default(autoincrement())
  email        String @unique
  name         String
  passwordHash String @map("password_hash")
  notes        Note[]

  @@map("users")
}

model Note {
  id     Int    @id @default(autoincrement())
  userId Int    @map("user_id")
  text   String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@map("notes")
}
```

```ts
// prisma.config.ts: read by the Prisma CLI, never by the application
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
})
```

`prisma generate` writes the client into `generated/`. Do not commit that folder. Run the command
before the type check, the tests and the build, in CI and in the image:

```json
{
  "scripts": {
    "typecheck": "prisma generate && tsc --noEmit",
    "test": "prisma generate && vitest run",
    "build": "prisma generate && tsc"
  }
}
```

`prisma migrate dev --name add_notes` writes a migration, and `prisma migrate deploy` applies
the committed ones, in a step that runs before the new version starts.

### The `Database` provider with Prisma

```ts
// database.ts
import { PrismaPg } from '@prisma/adapter-pg'
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { z } from 'zod'
import { PrismaClient } from './generated/client.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db: PrismaClient

  constructor() {
    const logger = inject(Logger)
    const adapter = new PrismaPg(
      { connectionString: inject(Env).DATABASE_URL },
      { onPoolError: ({ message }) => logger.warn('Database connection lost', { message }) },
    )
    this.db = new PrismaClient({ adapter })
  }

  async checkHealth() {
    await this.db.$queryRaw`SELECT 1`
  }

  async onApplicationShutdown() {
    await this.db.$disconnect()
  }
}
```

It is created at boot and connects on the first query. `$disconnect()` ends the pool on
`app.close()`. It is a class for the two hooks, and so that a test can replace it.

### Transactions with Prisma

A method that must be able to take part in a caller's transaction takes a
`Prisma.TransactionClient`. The client itself is one too.

```ts
import type { Prisma, PrismaClient } from './generated/client.js'

@Injectable()
class UserService {
  private db: PrismaClient = inject(Database).db

  create(data: { email: string; name: string; passwordHash: string }) {
    return this.db.$transaction(async (tx: Prisma.TransactionClient) => {
      const user = await tx.user.create({ data })
      await this.addNote(user.id, `Welcome, ${user.name}`, tx)
      return user
    })
  }

  addNote(userId: number, text: string, db: Prisma.TransactionClient = this.db) {
    return db.note.create({ data: { userId, text } })
  }
}
```

### Errors with Prisma

Prisma has error codes of its own, so `databaseErrors()` does not answer them. Write the mapper.
With `@prisma/adapter-pg`, the name of the constraint and PostgreSQL's code are in
`meta.driverAdapterError.cause`.

The error of `$queryRaw` and `$executeRaw` has the code `P2010`, whatever happened. PostgreSQL's
code is in the same place, so the mapper reads it there.

```ts
import { BadRequestException, ConflictException, type ErrorMapper, NotFoundException } from 'hinojs'
import { Prisma } from './generated/client.js'

interface DriverCause {
  originalCode?: string
  constraint?: { index?: string }
}

const taken: Record<string, string> = { users_email_key: 'That email is already registered' }

/** PostgreSQL's codes, as the codes that Prisma's model queries have for them. */
const raw: Record<string, string> = {
  '23505': 'P2002',
  '23503': 'P2003',
  '40001': 'P2034',
  '40P01': 'P2034',
  '22003': 'P2020',
}

const prismaErrors: ErrorMapper = (error) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined
  const cause = (error.meta?.driverAdapterError as { cause?: DriverCause } | undefined)?.cause
  // A raw query's error is `P2010`, whatever happened. PostgreSQL's code says what did.
  const code = error.code === 'P2010' ? raw[cause?.originalCode ?? ''] : error.code
  switch (code) {
    case 'P2002': // unique
      return new ConflictException(
        taken[cause?.constraint?.index ?? ''] ?? 'A row with these values already exists',
      )
    case 'P2003': // foreign key
      return new ConflictException('The row refers to a row that does not exist, or other rows still refer to it')
    case 'P2025': // an update or a delete found no row
      return new NotFoundException('No such record')
    case 'P2034': // a write conflict or a deadlock
      return new ConflictException('Another request changed the same data at the same time. Try again.')
    // A number that is too large for its column. It is also the code of a number that the server
    // computed, such as `{ increment: 1 }` on a full column, where the client is not at fault.
    case 'P2020':
      return new BadRequestException('A value is too large, or not of the form that is needed')
    default:
      // What Prisma has no code for keeps PostgreSQL's: 22021 is the character NUL in a text.
      if (cause?.originalCode === '22021') return new BadRequestException('A text has the character NUL')
      return undefined
  }
}

const app = await createApp({ controllers: [UserController], mapError: prismaErrors })
```

`users_email_key` is the name that Prisma gives the unique index of `User.email`. An error that
the mapper does not know stays a `500` without detail. The example has the mapper in
[errors.ts](../examples/prisma/errors.ts).

`P2020` is a `400` here, but it also comes for a number that the server computed, such as
`{ increment: 1 }` on a full integer column, where the client is not at fault. The mapper does not
tell the two apart, as `databaseErrors()` does.

### Testing with Prisma

`@prisma/adapter-pg` connects only to a server. PGlite is PostgreSQL in memory, and `PGLiteSocketServer` gives
it a port. So a test runs the real `Database` with another `DATABASE_URL`, and needs no
PostgreSQL, also not in CI.

```ts
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createTestApp } from 'hinojs/testing'

const client = new PGlite()
// one `exec` for each committed migration, in the order of their names
await client.exec(readFileSync('migrations/20261230000000_users_and_notes/migration.sql', 'utf8'))

const server = new PGLiteSocketServer({ db: client, host: '127.0.0.1', port: 0, maxConnections: 20 })
await server.start()

const app = await createTestApp({
  controllers: [UserController],
  overrides: [
    { provide: Env, useValue: { DATABASE_URL: `postgres://postgres@${server.getServerConn()}/postgres` } },
  ],
})

// after the test
await app.close()
await server.stop()
await client.close()
```

PGlite has one connection, and the server runs the queries of all others through it in turn. A
test of locks or of transactions that run at once needs a PostgreSQL server.

## Mongoose and the MongoDB driver

A connection to MongoDB is a provider too. This part is written for [Mongoose](https://mongoosejs.com) 9 and
the [MongoDB driver](https://www.mongodb.com/docs/drivers/node/current/). Hino has no example app and no tests
of its own for them. `Repository`, `paginate` and the [outbox](outbox.md) are for SQL databases.

```powershell
pnpm add mongoose
```

### The `Database` provider with Mongoose

```ts no-check
// database.ts
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from 'hinojs'
import { createConnection, type InferSchemaType, Schema } from 'mongoose'
import { z } from 'zod'

export const Env = createConfig(z.object({ MONGODB_URL: z.url() }), { name: 'environment' })

const userSchema = new Schema({
  email: { type: String, required: true, unique: true },
  name: { type: String, required: true },
})

@Injectable()
export class Database implements HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown {
  private url = inject(Env).MONGODB_URL
  private logger = inject(Logger)
  readonly connection = createConnection()
  readonly users = this.connection.model<InferSchemaType<typeof userSchema>>('User', userSchema)

  async onApplicationBootstrap() {
    this.connection.on('disconnected', () => this.logger.warn('Database connection lost'))
    await this.connection.openUri(this.url, { serverSelectionTimeoutMS: 5000 })
  }

  async checkHealth() {
    await this.connection.getClient().db().command({ ping: 1 })
  }

  async onApplicationShutdown() {
    await this.connection.close()
  }
}
```

- The connection is opened at boot, so a database that cannot be reached stops the boot. Without this,
  Mongoose holds back the queries of a model until there is a connection.
- A connection of its own, and models made on it, keep a test apart from the global `mongoose.connect()`.
- `onApplicationShutdown()` closes the connection on `app.close()`, after the requests in flight have finished.
- `@Schema()` and `@Prop()` of `@nestjs/mongoose` are decorators for Nest's settings. Write the schema with
  `new Schema()`.

### The MongoDB driver

Without Mongoose the provider holds a `MongoClient`. Mongoose 9 brings version 7 of the driver. Version 8,
installed by itself, needs Node 22.24 or later.

```ts no-check
import { MongoClient } from 'mongodb'

@Injectable()
export class Database implements HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown {
  readonly client = new MongoClient(inject(Env).MONGODB_URL, { serverSelectionTimeoutMS: 5000 })
  readonly db = this.client.db() // the database that the URL names

  async onApplicationBootstrap() {
    await this.client.connect()
  }

  async checkHealth() {
    await this.db.command({ ping: 1 })
  }

  async onApplicationShutdown() {
    await this.client.close()
  }
}
```

### Errors with MongoDB

`databaseErrors()` reads PostgreSQL's codes, not MongoDB's. A duplicate of a unique index is the code `11000`,
and a [mapper](errors.md#errors-of-your-own) of your own answers it:

```ts no-check
import { ConflictException, type ErrorMapper } from 'hinojs'
import { mongo } from 'mongoose' // with the driver alone: MongoServerError from 'mongodb'

const mongoErrors: ErrorMapper = (error) =>
  error instanceof mongo.MongoServerError && error.code === 11000
    ? new ConflictException('That email is already registered')
    : undefined

const app = await createApp({ controllers: [UserController], mapError: mongoErrors })
```

An id that is not an `ObjectId` makes a query of Mongoose throw, which is a `500`. Check it in the route's
schema: `z.string().regex(/^[0-9a-f]{24}$/)`.

### Testing with MongoDB

[`mongodb-memory-server`](https://github.com/typegoose/mongodb-memory-server) starts a real `mongod` for a
test. It downloads the program the first time. The test runs the real `Database` with another URL:

```ts no-check
import { createTestApp } from 'hinojs/testing'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongo = await MongoMemoryServer.create()
const app = await createTestApp({
  controllers: [UserController],
  overrides: [{ provide: Env, useValue: { MONGODB_URL: mongo.getUri('app') } }],
})

// after the test
await app.close()
await mongo.stop()
```

A transaction needs a replica set: `MongoMemoryReplSet` of the same package.
