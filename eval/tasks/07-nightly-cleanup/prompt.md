Sessions that end, and work on a clock.

`deps` is `{ beat(): Promise<void> }`.

- `POST /sessions` takes `{ user, seconds }`, a text that is not empty and a whole number of at least 0, and answers `201` with `{ id }`. The session ends that many seconds after it was made.
- `GET /sessions` answers `{ kept }`: how many sessions are in memory, ended or not.
- A scheduled job with the name `purge-sessions` removes the sessions that have ended. It runs every night at 3 o'clock, in the time zone `Europe/Sofia`.
- A second job with the name `heartbeat` calls `deps.beat()` every 100 milliseconds. When a call takes longer than that, no second one is started beside it. A call that fails is logged, and the next ones still come. Once the app is closed, none is made any more.
- `GET /jobs` answers a list with `{ name, schedule }` for both jobs, `purge-sessions` first: the cron expression of the first, and the number of milliseconds of the second.
