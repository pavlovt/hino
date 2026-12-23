/**
 * Lifecycle: code that runs when the app starts and when it stops, a health endpoint, and
 * a graceful shutdown.
 *
 * Guide: docs/lifecycle.md
 *
 * Not like Nest: only `OnApplicationBootstrap` and `OnApplicationShutdown` exist; there is
 * no `OnModuleInit` or `OnModuleDestroy`, because there are no modules. There is no
 * `app.enableShutdownHooks()` and no `@nestjs/terminus`: `listen()` handles the signals,
 * and any provider with `checkHealth()` is part of `GET /health`.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from 'hino'

@Injectable()
export class Database implements OnApplicationBootstrap, OnApplicationShutdown, HealthIndicator {
  private logger = inject(Logger)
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

  @Get()
  show() {
    return { entries: this.cache.entries }
  }
}

export const options = {
  controllers: [CacheController],
  health: true, // GET /health; { path: 'healthz' } for another path
} satisfies AppOptions

export const buildApp = () => createApp(options)
