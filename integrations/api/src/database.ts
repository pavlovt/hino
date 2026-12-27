// PostgreSQL. With DATABASE_URL a server, without it PGlite, which is PostgreSQL inside this process.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { Injectable, inject, type OnApplicationBootstrap } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { Env } from './config.js'
import { relations } from './schema.js'

export const { Database, Repository } = defineDatabase(relations, () => {
  const { DATABASE_URL, DATA_DIR } = inject(Env)
  if (DATABASE_URL) return drizzle(DATABASE_URL, { relations })
  mkdirSync(DATA_DIR, { recursive: true })
  return drizzlePglite(join(DATA_DIR, 'database'), { relations })
})

/**
 * Brings PGlite's tables up to date at the start: there is nobody else to do it. A database server is
 * migrated once for each deployment, with `pnpm db:migrate`, and not by every instance that starts.
 */
@Injectable()
export class LocalMigrations implements OnApplicationBootstrap {
  private database = inject(Database)
  private env = inject(Env)

  async onApplicationBootstrap() {
    if (!this.env.DATABASE_URL) {
      await migrate(this.database.db as never, { migrationsFolder: this.env.MIGRATIONS_DIR })
    }
  }
}
