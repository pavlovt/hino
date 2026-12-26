/**
 * Lifecycle: code that runs at startup and shutdown, health endpoints for liveness and
 * readiness, a graceful shutdown, and logs with the request id.
 *
 * Guide: docs/lifecycle.md
 *
 * Not like Nest: only `OnApplicationBootstrap` and `OnApplicationShutdown` exist; there is
 * no `OnModuleInit` or `OnModuleDestroy`, because there are no modules. There is no
 * `app.enableShutdownHooks()` and no `@nestjs/terminus`: `listen()` handles the signals,
 * and any provider with `checkHealth()` is part of the health endpoints. The logger is not
 * tied to a request by itself: `logger.forRequest(c)` gives the one that carries its id.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  type HealthIndicator,
  Injectable,
  type Input,
  inject,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from 'hinojs'
import type { Context } from 'hono'
import { requestId } from 'hono/request-id'

@Injectable()
export class Database implements OnApplicationBootstrap, OnApplicationShutdown, HealthIndicator {
  // child() adds its fields to every line this class writes.
  private logger = inject(Logger).child({ part: 'database' })
  connected = false

  // Runs once every provider exists. A provider starts before the ones that inject it.
  async onApplicationBootstrap() {
    this.connected = true
    this.logger.info('Database connected')
  }

  // Runs on app.close(), in reverse order: after the providers that inject this one.
  async onApplicationShutdown(signal?: string) {
    this.connected = false
    this.logger.info('Database closed', { signal })
  }

  // Throw or return false when down. An object is shown as detail.
  checkHealth() {
    if (!this.connected) throw new Error('not connected')
    return { connections: 1 }
  }
}

@Injectable()
export class Cache implements OnApplicationBootstrap, OnApplicationShutdown {
  private database = inject(Database) // so Database starts first and stops last
  entries = 0

  onApplicationBootstrap() {
    this.entries = this.database.connected ? 3 : 0
  }

  onApplicationShutdown() {
    this.entries = 0
  }
}

@Controller('cache')
export class CacheController {
  private cache = inject(Cache)
  private logger = inject(Logger)

  @Get()
  show(_input: Input, c: Context) {
    // The line carries `requestId`, like the access log's line for the same request.
    this.logger.forRequest(c).info('Cache read', { entries: this.cache.entries })
    return { entries: this.cache.entries }
  }
}

export const options = {
  controllers: [CacheController],
  // GET /health/live: 200 while the process answers; it runs no check. For a liveness probe.
  // GET /health/ready: every checkHealth(), and 503 once the app starts to close. For a
  // readiness probe. `health: true` is one endpoint, GET /health, that runs the checks.
  health: { live: true, ready: true },
  middleware: [requestId()], // gives each request an id, from X-Request-Id or a new one
  // One line per request: method, path, status, duration. Probes are left out.
  accessLog: { skip: (c) => c.req.path.startsWith('/health') },
} satisfies AppOptions

export const buildApp = () => createApp(options)
