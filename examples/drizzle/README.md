# Example: a database with Drizzle

PostgreSQL through [Drizzle](https://orm.drizzle.team), with migrations by Drizzle Kit.
The guide is [docs/database.md](../../docs/database.md).

| File                | What it is                                                                       |
| ------------------- | -------------------------------------------------------------------------------- |
| `schema.ts`         | the tables. Drizzle Kit reads it; the app reads it for queries and route schemas |
| `drizzle.config.ts` | for Drizzle Kit only                                                             |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand               |
| `database.ts`       | the `Database` provider: the connection, the health check, the shutdown          |
| `app.ts`            | a service and a controller that use it                                           |
| `app.test.ts`       | the same app on PGlite, PostgreSQL in memory, with the migrations applied        |
| `main.ts`           | starts the app                                                                   |

The tests need no database:

```powershell
pnpm exec vitest run examples/drizzle
```

To run the app, give it a database and apply the migrations. Drizzle Kit is run from this
folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
pnpm exec drizzle-kit migrate
npx tsx main.ts
```

## Scripts for your own `package.json`

```json
{
  "scripts": {
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate",
    "db:check": "drizzle-kit check",
    "db:studio": "drizzle-kit studio"
  }
}
```

After a change to `schema.ts`: `pnpm db:generate --name=what_changed`, read the SQL it
wrote, and commit `migrations/` with the change.

This example uses the release candidate of Drizzle 1.0 (`drizzle-orm@rc`, `drizzle-kit@rc`).
