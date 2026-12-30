// The database is one provider. A class, so that it has the health and shutdown hooks. `generated/`
// is written by `prisma generate` and is not committed.
import { PrismaPg } from '@prisma/adapter-pg'
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { z } from 'zod'
import { PrismaClient } from './generated/client.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db: PrismaClient

  constructor() {
    // Created at boot from the checked configuration: a missing DATABASE_URL stops the boot.
    // The pool connects on the first query.
    const logger = inject(Logger)
    const adapter = new PrismaPg(
      { connectionString: inject(Env).DATABASE_URL },
      // When the database restarts, the pool tells of each idle connection that it lost.
      { onPoolError: ({ message }) => logger.warn('Database connection lost', { message }) },
    )
    this.db = new PrismaClient({ adapter })
  }

  // GET /health runs this. Throwing means the database is down.
  async checkHealth() {
    await this.db.$queryRaw`SELECT 1`
  }

  // Runs on app.close(), after the requests in flight have finished. Ends the pool.
  async onApplicationShutdown() {
    await this.db.$disconnect()
  }
}
