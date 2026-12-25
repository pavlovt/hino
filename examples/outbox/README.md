# Example: the outbox

`hinojs/outbox`: a job and an event that are stored in the transaction of the data, and sent after
the commit. The guide is [docs/outbox.md](../../docs/outbox.md).

| File                | What it is                                                                      |
| ------------------- | ------------------------------------------------------------------------------- |
| `schema.ts`         | the tables: two of the app, the outbox's, and one of the messages that are done |
| `drizzle.config.ts` | for Drizzle Kit only                                                            |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand              |
| `database.ts`       | `defineDatabase()`: the `Database` provider and the `Repository` base class     |
| `app.ts`            | an order with its job and its event, and a consumer that does a message once    |
| `app.test.ts`       | what would be sent, a rollback, and a message that comes twice, on PGlite       |
| `main.ts`           | starts the app                                                                  |

The tests need no database and no Redis:

```powershell
pnpm exec vitest run examples/outbox
```

To run the app, give it a database and apply the migrations. Drizzle Kit is run from this
folder. In a clone of the repository run `pnpm build` first, because `schema.ts` imports
`hinojs/outbox` and Drizzle Kit looks for the built package:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
$env:REDIS_URL = 'redis://localhost:6379' # without it the queue is in memory
pnpm exec drizzle-kit migrate
npx tsx main.ts
```
