import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { Env } from './config.js'
import { relations } from './schema.js'

export const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle({
    connection: {
      connectionString: inject(Env).DATABASE_URL!,
      // A query that hangs must not keep one of the few connections. In milliseconds.
      statement_timeout: 10_000,
      lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 30_000,
    },
    relations,
  }),
)
