// The `Database` and `Repository` of an imaginary application, over the tables in schema.ts.
// scripts/check-guides.mjs gives `Repository` to the code blocks of the guides from here, so
// a block that extends it is checked against real tables.
import { drizzle } from 'drizzle-orm/pglite'
import { defineDatabase } from '../../src/drizzle/index.js'
import { relations } from './schema.js'

export const { Database, Repository } = defineDatabase(relations, () => drizzle({ relations }))
