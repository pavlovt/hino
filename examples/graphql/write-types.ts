/**
 * Writes what the front end needs of the schema: `pnpm exec tsx examples/graphql/write-types.ts`. The test
 * fails when the files are not those that the schema gives.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { printSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { schema } from './app.js'

export const files = () => ({
  'graphql-schema.ts': createGraphqlTypes(schema),
  // For a tool that reads GraphQL's own text, such as GraphQL Code Generator. Hino does not need it.
  'schema.graphql': `${printSchema(schema)}\n`,
})

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, text] of Object.entries(files())) {
    const file = fileURLToPath(new URL(`./web/${name}`, import.meta.url))
    // Only when it differs: a watcher would start the server again for the same text, without end.
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text)
  }
}
