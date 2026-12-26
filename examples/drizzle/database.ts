// The database is one provider. A class, so that it has the health and shutdown hooks, and so
// that a test can put another one in its place.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  // Created at boot from the checked configuration: a missing DATABASE_URL stops the boot.
  // The pool connects on the first query.
  readonly db = drizzle(inject(Env).DATABASE_URL, { relations })

  constructor() {
    // When the database restarts, the pool tells of each idle connection that it lost, and makes new
    // ones. Without a listener this event ends the process.
    const logger = inject(Logger)
    this.db.$client.on('error', ({ message }) => logger.warn('Database connection lost', { message }))
  }

  // GET /health runs this. Throwing means the database is down.
  async checkHealth() {
    await this.db.execute(sql`select 1`)
  }

  // Runs on app.close(), after the requests in flight have finished.
  async onApplicationShutdown() {
    await this.db.$client.end()
  }
}
