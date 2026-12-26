# The orders benchmark

Measures [examples/orders](../../examples/orders/README.md) over HTTP, on PostgreSQL and Redis.

```powershell
pnpm bench:orders --size 100000
```

That compiles the package and the benchmark, starts PostgreSQL 17 and Redis in Docker, makes the data,
starts the app in a process of its own, sends load from another one, and removes the containers.
With `POSTGRES_URL` and `REDIS_URL` set it uses those servers and starts no container. It **drops and makes a
database of its own**, `hino_bench_orders`, and in Redis it uses and deletes the keys `hino-bench-orders:*`. It
touches nothing else. One run at a time: a second one on the same PostgreSQL stops with a message.

**The disk is not measured.** The containers keep their data in memory (`--tmpfs`), so a commit waits for no
disk, and writes are faster than in production. `--disk` uses Docker's disk instead. The result says which it was,
as `storage`. A million orders need about 2 GB of memory for it.

| Option                               |                                                                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--size`                             | orders: 10000 (default), 100000 or 1000000. Any other number works too                                                                                      |
| `--rounds`, `--duration`, `--warmup` | 5 rounds of 10 seconds for each kind of request, after 5 seconds that do not count                                                                          |
| `--connections`                      | 64                                                                                                                                                          |
| `--rate`                             | requests per second. Without it as many as the server takes, and the latency is then mostly the queue. Compare latencies at a rate that every variant holds |
| `--only`                             | some kinds of request: `product`, `list`, `list-filtered`, `show`, `place`, `list-deep`, `mixed`                                                            |
| `--seed`                             | the start value for the data and the requests, 1                                                                                                            |
| `--profile`                          | one more round of each kind with a CPU profile, and whose code the time went to. `--rounds 0` does only this                                                |
| `--disk`                             | the data of PostgreSQL and Redis on Docker's disk and not in memory                                                                                         |
| `--keep`                             | leaves the containers and the data for the next run. Remove them with `docker rm -f -v hino-bench-postgres hino-bench-redis`                                |

The kinds of request are in `requests.ts`. `mixed` is all of them together, 80% reads and 20% writes.
`list-deep` asks for a page far down the list of the customers with the most orders.

## The result

A table, and a JSON file in `bench/results/` (not in Git) with the machine, the versions, the commit, every
round and the SQL of each request. `--profile` adds a `.cpuprofile` for each kind, which Chrome's
DevTools open.

- Each number is the **median of the rounds, and `±` is half of the distance from the lowest to the highest**. A
  difference smaller than that is no difference.
- `CPU ms/req` is the CPU time of the server's process. For `place` the jobs are in it: the consumer runs in
  the same process, and the count goes on until the queue is empty. `drain` is how long that took.
- `SQL` are the statements inside one request. `SQL all` has those of the outbox and the jobs too.
- `loop` is how late a timer of 10 ms came. On Windows a part of that is the clock of the system.
- `RSS` is of one process that has served the kinds of request before this one too. For the memory of one kind, use
  `--only`.
- **These make the run invalid**, and the exit code 1: a wrong status, a lost connection, a job that failed for
  good, a rate that was not held, and a load generator that was the limit itself.
- With `--rate` the generator notes how late it sent a request that could have gone, and prints the most. When the
  p99 of that is above 1 ms and above a tenth of the measured p99, the run is invalid. What still waited for a
  connection when the time was up is sent, for up to ten seconds, and is in the latency.
- Without `--rate` it says when the generator was over 80% busy: it may then have been the limit.
- In the shares of `--profile`, writing to a socket counts as `node`, also for the queries of `pg` and the
  commands of `ioredis`. So the drivers cost more than their own lines say.

Orders that a round places are removed after it, so every round finds the same data. Compare results only from
one machine that does nothing else, and with the same `storage`.

## The files

| File                         |                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `seed.ts`                    | `seedOrders()`: the data, the same for the same size and seed                 |
| `requests.ts`                | `orderRequests()`: the requests with their weights                            |
| `server.ts`                  | the measured process                                                          |
| `run.ts`, `report.ts`        | the rounds and the table                                                      |
| `containers.ts`, `start.mjs` | Docker, and the start                                                         |
| `../load/`                   | the load generator and the probe inside the server. They know nothing of Hino |

To measure another framework on the same data, write a module that serves the same routes and calls
`serveProbe()` (`../load/probe.ts`), and give it to `startServer()`. `seedOrders()` and `orderRequests()` need only
the server's address, the folder of the migrations and the secret of the tokens.
