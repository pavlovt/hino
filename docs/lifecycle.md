# Lifecycle, health and shutdown

## Hooks

A provider can take part in startup and shutdown by implementing a method.

```ts
import { Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from 'hino'

@Injectable()
class Database implements OnApplicationBootstrap, OnApplicationShutdown {
  private pool = new Pool()

  async onApplicationBootstrap() {
    await this.pool.connect()
  }

  async onApplicationShutdown(signal?: string) {
    await this.pool.end()
  }
}
```

- `onApplicationBootstrap` runs once everything is created, in creation order. A
  dependency is created before what injects it, so it also starts first.
- `onApplicationShutdown` runs on `app.close()`, in reverse order, so a service stops
  before the things it depends on.
- If boot fails part-way, what was already created is shut down before the error is
  reported.

A request-scoped provider has a hook of its own, `onRequestEnd`, for the end of its
request. See [Dependency injection](dependency-injection.md#the-end-of-a-request).

## Serving on Node

```ts
import { listen } from 'hino/node'

const server = await listen(app, { port: 3000 })
```

On `SIGTERM` or `SIGINT`, `listen`:

1. stops accepting connections,
2. tells open [streams](streaming.md) to finish, and ends those that are still open after
   `streamGrace`,
3. lets requests that are running finish, up to `shutdownTimeout` (10 seconds by default),
4. calls `app.close(signal)`, which runs the shutdown hooks.

`server.close()` does the same from code. Options: `port`, `hostname`, `signals`
(`false` to install none) and `shutdownTimeout`.

A request that arrives on a kept-alive connection at the very moment the server stops can
still be cut off; clients should retry idempotent requests. This is true of every HTTP
server.

## Health

```ts
const app = await createApp({ controllers, health: true }) // GET /health
```

Every provider with a `checkHealth()` method is asked. Throwing or returning `false` means
down; anything else is up, and a returned object is included as detail.

```ts
@Injectable()
class Database implements HealthIndicator {
  private pool = new Pool()

  async checkHealth() {
    await this.pool.query('select 1')
    return { pool: this.pool.totalCount }
  }
}
```

```json
{ "status": "ok", "checks": { "Database": { "status": "up", "detail": { "pool": 4 } } } }
```

The endpoint answers `503` when any check is down. Use `health: { path: 'healthz' }` for
another path, or call `app.health()` yourself.

## Logging

`inject(Logger)` gives the app's logger. The default writes one JSON object per line.

```ts
import { ConsoleLogger, Logger } from 'hino'

const app = await createApp({ controllers, logger: new ConsoleLogger({ level: 'debug' }) })
const quiet = await createApp({ controllers, logger: false })
```

To use pino or another library, extend `Logger` with its four methods (`debug`, `info`,
`warn`, `error`) and pass an instance.

Request ids come from Hono: `createApp({ middleware: [requestId()] })` with
`hono/request-id`.
