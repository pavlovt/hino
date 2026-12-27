# Example: SQLite

`hinojs/drizzle/sqlite` on the `node:sqlite` of Node 22.16, 24 or Bun: repositories, a transaction
that gives the last seat once, a version against lost edits, pages by cursor, and a job in the outbox.
The guide is [docs/repositories.md](../../docs/repositories.md#sqlite).

| File                | What it is                                                                    |
| ------------------- | ----------------------------------------------------------------------------- |
| `schema.ts`         | the tables: two of the app, and the outbox's                                  |
| `drizzle.config.ts` | for Drizzle Kit only                                                          |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand            |
| `database.ts`       | `defineDatabase()` with `nodeSqlite()`: `Database` and the `Repository` class |
| `app.ts`            | workshops and bookings, and the consumer of the confirmation                  |
| `app.test.ts`       | two at once for one seat, a stale edit, a busy database, on SQLite in memory  |
| `main.ts`           | starts the app                                                                |

The tests need no server and no file:

```powershell
pnpm exec vitest run examples/sqlite
```

To run the app, build the package first in a clone of the repository (`pnpm build`), because
`schema.ts` imports `hinojs/outbox` and Drizzle Kit looks for the built package. Without
`DATABASE_FILE` the database is in memory:

```powershell
npx tsx main.ts
```

With a file, apply the migrations to it first. Drizzle Kit is run from this folder:

```powershell
$env:DATABASE_FILE = 'workshops.db'
pnpm exec drizzle-kit migrate
npx tsx main.ts
```
