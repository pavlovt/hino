import {
  Controller,
  createApp,
  createToken,
  Get,
  type HealthIndicator,
  Injectable,
  inject,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from 'hinojs'

export interface Deps {
  open(what: string): Promise<void>
  close(what: string): Promise<void>
  ping(): Promise<void>
}
const World = createToken<Deps>('World')

@Injectable()
class Database implements OnApplicationBootstrap, OnApplicationShutdown, HealthIndicator {
  private world = inject(World)

  onApplicationBootstrap() {
    return this.world.open('database')
  }
  onApplicationShutdown() {
    return this.world.close('database')
  }
  async checkHealth() {
    await this.world.ping()
  }
}

@Injectable()
class Cache implements OnApplicationBootstrap, OnApplicationShutdown {
  // Injected, so the database is opened first and closed last.
  readonly database = inject(Database)
  private world = inject(World)
  visits = 0

  onApplicationBootstrap() {
    return this.world.open('cache')
  }
  onApplicationShutdown() {
    return this.world.close('cache')
  }
}

@Controller('visits')
class VisitController {
  private cache = inject(Cache)

  @Get()
  visit() {
    return { visits: ++this.cache.visits }
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [VisitController],
    providers: [{ provide: World, useValue: deps }],
    health: { live: 'alive', ready: 'ready' },
    accessLog: { skip: (c) => c.req.path !== '/visits' },
  })
}
