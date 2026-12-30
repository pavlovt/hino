# Example: a database with Kysely

PostgreSQL through [Kysely](https://kysely.dev), with its own migrator. The guide is
[docs/orms.md](../../docs/orms.md).

A new user gets a job that is stored in the transaction of the user, with `kyselyOutbox()` and
`outbox.in(trx)`: see [docs/outbox.md](../../docs/outbox.md#kysely-and-prisma). Its table is the
second migration.

| File            | What it is                                                                |
| --------------- | ------------------------------------------------------------------------- |
| `schema.ts`     | the types of the tables, for the queries                                  |
| `migrations.ts` | the migrations, and the function that applies them                        |
| `migrate.ts`    | applies them to the database of `DATABASE_URL`                            |
| `database.ts`   | the `Database` provider: the connection, the health check, the shutdown   |
| `app.ts`        | a service and a controller that use it                                    |
| `app.test.ts`   | the same app on PGlite, PostgreSQL in memory, with the migrations applied |
| `main.ts`       | starts the app                                                            |

The tests need no database:

```powershell
pnpm exec vitest run examples/kysely
```

To run the app, give it a database and apply the migrations. Run this from this folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
npx tsx migrate.ts
npx tsx main.ts
```

The app needs two packages besides Hino and Hono: `kysely` and `pg`, and `@types/pg` to compile.
The test needs `@electric-sql/pglite`.
