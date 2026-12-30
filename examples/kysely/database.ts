// The database is one provider. A class, so that it has the health and shutdown hooks, and so
// that a test can put another one in its place.
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { Pool } from 'pg'
import { z } from 'zod'
import type { Tables } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  readonly db: Kysely<Tables>

  constructor() {
    // Created at boot from the checked configuration: a missing DATABASE_URL stops the boot.
    // The pool connects on the first query.
    const pool = new Pool({ connectionString: inject(Env).DATABASE_URL })
    // When the database restarts, the pool tells of each idle connection that it lost, and makes new
    // ones. Without a listener this event ends the process.
    const logger = inject(Logger)
    pool.on('error', ({ message }) => logger.warn('Database connection lost', { message }))
    this.db = new Kysely<Tables>({ dialect: new PostgresDialect({ pool }) })
  }

  // GET /health runs this. Throwing means the database is down.
  async checkHealth() {
    await sql`select 1`.execute(this.db)
  }

  // Runs on app.close(), after the requests in flight have finished. Ends the pool.
  async onApplicationShutdown() {
    await this.db.destroy()
  }
}
