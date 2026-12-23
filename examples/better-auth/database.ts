// One call makes the `Database` provider and the `Repository` base class. better-auth gets
// the same connection: see session.ts.
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'hino'
import { defineDatabase } from 'hino/drizzle'
import { Env } from './config.js'
import { relations } from './schema.js'

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(Env).DATABASE_URL, { relations }),
)
