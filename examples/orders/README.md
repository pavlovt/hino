# Example: orders

Products, customers and orders with lines, on PostgreSQL: the database, the outbox, a queue, a cache
and a rate limit in one small API. The guides are [Repositories](../../docs/repositories.md),
[Outbox](../../docs/outbox.md), [Cache](../../docs/cache.md) and
[Rate limiting](../../docs/rate-limiting.md).

| File                | What it is                                                                      |
| ------------------- | ------------------------------------------------------------------------------- |
| `schema.ts`         | the tables, their relations, and the indexes with the query that each is for    |
| `drizzle.config.ts` | for Drizzle Kit only                                                            |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand              |
| `database.ts`       | `defineDatabase()`: the `Database` provider and the `Repository` base class     |
| `app.ts`            | the routes, the services and the job                                            |
| `app.test.ts`       | the routes, the job, a refused order, pages, the cache and the limit, on PGlite |
| `main.ts`           | starts the app                                                                  |

| Route               | What it does                                                                           |
| ------------------- | -------------------------------------------------------------------------------------- |
| `GET /products/:id` | a product, kept in the cache for a minute; public                                      |
| `GET /orders`       | the caller's orders, newest first: `?status=`, `since=`, `until=`, `limit=`, `cursor=` |
| `GET /orders/:id`   | one order with its customer, its lines and their products                              |
| `POST /orders`      | places an order: `{ "lines": [{ "productId": 1, "quantity": 2 }] }`                    |

The caller comes from a JSON Web Token whose `sub` is the id of a customer. The app gives out no
tokens; [repository](../repository/README.md) shows a sign-in with a password.

The tests need no database and no Redis:

```powershell
pnpm exec vitest run examples/orders
```

Without `DATABASE_URL` the app has a database in memory (PGlite) with two products, and prints a
token to try it with:

```powershell
$env:JWT_SECRET = 'a-secret-of-at-least-32-characters'
npx tsx main.ts
```

To keep the data, give it a database and apply the migrations. Drizzle Kit is run from this
folder. In a clone of the repository run `pnpm build` first, because `schema.ts` imports
`hinojs/outbox` and Drizzle Kit looks for the built package:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
$env:REDIS_URL = 'redis://localhost:6379' # without it the queue, the cache and the limit are in memory
pnpm exec drizzle-kit migrate
npx tsx main.ts
```
