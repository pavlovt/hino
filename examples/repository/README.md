# Example: repositories over Drizzle

`hinojs/drizzle`: a base class for the services that read and write one table, transactions
without a `tx` argument, and a contract for pages and for the database's errors. The guide
is [docs/repositories.md](../../docs/repositories.md). The same app without the layer is
[examples/drizzle](../drizzle/README.md), and Drizzle Kit is explained there.

| File                | What it is                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `schema.ts`         | the tables. The unique constraint has a name, and a note has a version                                             |
| `drizzle.config.ts` | for Drizzle Kit only                                                                                               |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand                                                 |
| `database.ts`       | `defineDatabase()`: the `Database` provider and the `Repository` base class                                        |
| `app.ts`            | two services that extend `Repository`, sign-in, notes of their owner only, an event after commit, a versioned edit |
| `app.test.ts`       | the same app on PGlite through `testDatabase()`, with the migrations                                               |
| `main.ts`           | starts the app                                                                                                     |

The tests need no database:

```powershell
pnpm exec vitest run examples/repository
```

To run the app, give it a database and apply the migrations. Drizzle Kit is run from this
folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
# Signs the tokens of the sign-in. At least 32 characters, and your own.
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
pnpm exec drizzle-kit migrate
npx tsx main.ts
```

`hinojs/drizzle` is experimental while Drizzle 1.0 is a release candidate (`drizzle-orm@rc`,
`drizzle-kit@rc`). It is for PostgreSQL.
