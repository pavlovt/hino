import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createConfig, inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { z } from 'zod'
import { relations } from './schema.js'

export const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

export const DatabaseEnv = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(DatabaseEnv).DATABASE_URL, { relations }),
)
