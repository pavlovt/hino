# Notes: executing the open plan (started 2026-12-30)

## State on 2026-12-31, after the run of /execute-plan

- Released: 0.66.0 (tag on 87fac6e; GitHub release; publish workflow green). CI of 8dfe5a2 was green on all jobs,
  with `lowest` and `runtimes`. The website has it (stability, outbox, runtimes pages live).
- Done: M53 6b and 7; M48 steps 1 to 5; M47 steps 1 (page, without removing `testDatabase`), 2, 4, 6 (what Docker
  allows), 7 (four tests).
- Open:
  - M47 step 7: `examples/shop/servers.test.ts` under parallel load (55P03 on an `orders` row, maybe a fault of
    `AbandonedOrders.cancel()`), and the items of `test:workers`. An unproven change of the test, which accepted 503,
    is kept as `D:\work\ai\hino-notes\shop-servers-test.diff` and is not in the repository.
  - "nothing over the limit is held in memory" (`test/http/body-limit-server.test.ts`) failed in three full runs
    with ECONNRESET and passes alone: still load-sensitive after b4a0df1.
  - M47 step 1: remove `testDatabase` and `TestDatabaseOptions` before 1.0 (a breaking change, a minor version).
  - M47 steps 3 and 5 wait for Opus (back 2027-01-02 15:00). Steps 8 (Drizzle 1.0) and 9 (owner) are not for a run.
  - M48 step 2's numbers (the cost of asking for the transaction's id) were never measured; relay.ts's diff and
    the new tests were not read line by line by the session, only run.
  - torioki: 029327e (the extra request) is on main, unreleased; `indexedDBStore` and Hino's stores ignore `except`.
  - A write on the board of Next.js loads the project and its tasks twice.
- This machine: drive D: is a hard disk with the repositories and Docker's image; under load tests time out. Verify
  on a copy on C: (scratch) and give PostgreSQL `--tmpfs /var/lib/postgresql/data`. A Windows crash (bugcheck 0x1A)
  restarted it on 2026-12-30 22:14.
- The merge commit 8dfe5a2 has a local path in its message (pushed; not rewritten).
