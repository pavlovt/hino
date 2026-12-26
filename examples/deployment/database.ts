import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { Env } from './config.js'
import { relations } from './schema.js'

// It has a health check, `select 1`, so a pod whose database is down is not ready.
export const { Database } = defineDatabase(relations, () =>
  drizzle({
    connection: {
      connectionString: inject(Env).DATABASE_URL,
      // Each pod has a pool of its own: all of them together must fit in the server's
      // `max_connections`, also during a rolling update, when there are more pods.
      max: 10,
      // Without it a request waits for ever for a database that does not answer.
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
    },
    relations,
  }),
)
