# The database benchmarks

What Hino's repository, outbox and queue cost, without HTTP. Each script is one command of about a minute, and
makes and drops a database of its own on the server of `POSTGRES_URL`.

```powershell
docker run -d --name hino-bench-db -p 127.0.0.1:56511:5432 -e POSTGRES_PASSWORD=hino --tmpfs /var/lib/postgresql/data postgres:17-alpine
$env:POSTGRES_URL = 'postgres://postgres:hino@127.0.0.1:56511/postgres'
pnpm exec tsx bench/database/plans.ts
```

| Script         |                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `plans.ts`     | what PostgreSQL reads for each query, with 1,000,000 orders and as many messages. `--rows` for others |
| `build.ts`     | the time Drizzle needs to build the SQL, and what a prepared statement saves                          |
| `batches.ts`   | the size of a batch in `insertMany()`, `batches()` and the outbox                                     |
| `outbox.ts`    | from the commit to the queue, and one relay against several                                           |
| `outbox-in.ts` | a message through `outbox.in(tx)` of a client that is not Drizzle, and the question for the id        |
| `queue.ts`     | one BullMQ `add()` for each job against `addBulk()`. Needs `REDIS_URL` and no PostgreSQL              |

**Buffers and statements are the same on a busy machine; times are not.** `cpu` is the CPU time of the script's own
process and `server` that of PostgreSQL or Redis, both in microseconds, as the median of runs that alternate. `±` is
half of the distance from the lowest to the highest: a difference smaller than that is no difference. `server`
is read from Linux in steps of 10 ms, so PostgreSQL has to run there and the user has to be a superuser.

How many statements each operation sends is a test and not a benchmark: `test/drizzle/statements.test.ts`.
