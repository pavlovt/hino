import { drizzle } from 'drizzle-orm/node-postgres'
import { createConfig, inject } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { z } from 'zod'
import { relations } from './schema.js'

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

export const { Database, Repository } = defineDatabase(relations, () =>
  drizzle(inject(Env).DATABASE_URL, { relations }),
)
