# Example: a database with Prisma

PostgreSQL through [Prisma](https://www.prisma.io/orm) 7, with migrations by Prisma Migrate. The
guide is [docs/orms.md](../../docs/orms.md).

A new user gets a job that is stored in the transaction of the user, with `prismaOutbox()` and
`outbox.transaction()`: see [docs/outbox.md](../../docs/outbox.md#kysely-and-prisma). Its table is
the model `OutboxMessage` and the second migration, so that Prisma Migrate knows it.

| File               | What it is                                                                       |
| ------------------ | -------------------------------------------------------------------------------- |
| `schema.prisma`    | the tables                                                                       |
| `prisma.config.ts` | for the Prisma CLI only                                                          |
| `migrations/`      | written by `prisma migrate dev`, committed, never edited once applied            |
| `generated/`       | the client that `prisma generate` writes; not committed                          |
| `database.ts`      | the `Database` provider: the client, the health check, the shutdown              |
| `errors.ts`        | Prisma's error codes as HTTP errors                                              |
| `app.ts`           | a service and a controller that use it                                           |
| `app.test.ts`      | the same app on PGlite, PostgreSQL in memory, behind a port, with the migrations |
| `main.ts`          | starts the app                                                                   |

The tests need no database. In this repository `pnpm test` generates the client first; for this
example alone:

```powershell
pnpm generate
pnpm exec vitest run examples/prisma
```

To run the app, generate the client, give it a database and apply the migrations. Run this from
this folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
npx prisma generate
npx prisma migrate deploy
npx tsx main.ts
```

The app needs two packages besides Hino and Hono, `@prisma/client` and `@prisma/adapter-pg`, and
`prisma` to generate and migrate. The test needs `@electric-sql/pglite` and
`@electric-sql/pglite-socket`.
