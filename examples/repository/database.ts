// One call makes the `Database` provider and the `Repository` base class, with the types of
// the schema bound once. `Database` has the health check, the shutdown and `transaction()`.
import { drizzle } from 'drizzle-orm/node-postgres'
import { createConfig, inject } from 'hinojs'
import { defineDatabase, queryLogger } from 'hinojs/drizzle'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

// The function runs at boot, from the checked configuration: a missing DATABASE_URL stops
// the boot. The pool connects on the first query.
export const { Database, Repository } = defineDatabase(relations, () =>
  // Every query is written to the debug log of the app, without its parameters.
  drizzle(inject(Env).DATABASE_URL, { relations, logger: queryLogger() }),
)
