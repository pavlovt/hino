// One call makes the `Database` provider and the `Repository` base class, here for SQLite: the
// `node:sqlite` of Node 22.16, 24 or Bun. No package and no server is needed.
import { fileURLToPath } from 'node:url'
import { createConfig, inject } from 'hinojs'
import { nodeSqlite } from 'hinojs/drizzle/node-sqlite'
import { defineDatabase, queryLogger } from 'hinojs/drizzle/sqlite'
import { z } from 'zod'
import { relations } from './schema.js'

export const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

export const Env = createConfig(z.object({ DATABASE_FILE: z.string().min(1) }), { name: 'environment' })

export const { Database, Repository } = defineDatabase(
  relations,
  // Every query is written to the debug log of the app, without its parameters.
  () => nodeSqlite({ path: inject(Env).DATABASE_FILE, relations, logger: queryLogger() }),
  // While a transaction has the database, every other query waits. After 2 seconds it is a 503
  // (the default is 10).
  { wait: 2000 },
)
