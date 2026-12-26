An app that takes care of what it opens.

`deps` is `{ open(what: string): Promise<void>, close(what: string): Promise<void>, ping(): Promise<void> }`.

- When the app starts it opens the `database` and then the `cache`, which needs the database: `deps.open('database')` has ended before `deps.open('cache')` is called. `build` returns when both are open.
- When the app is closed it closes them the other way round: first `deps.close('cache')`, and when that has ended, `deps.close('database')`.
- When the cache cannot be opened, `build` fails with that error, and the database that was already open is closed again.
- `GET /alive` answers `200` as long as the process can answer. It asks nothing.
- `GET /ready` answers `200` while `deps.ping()` succeeds and `503` when it fails. The message of the failure is not in the answer: it is in the log.
- `GET /visits` answers `{ visits }`, how often this route was called, this time included.
- Each request to `/visits` is one line in the log with its method, path and status. The two routes for the health write none.
