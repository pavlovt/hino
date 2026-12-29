/**
 * Writes what the front ends need of the schema into the packages `store` and `store-documents`: `pnpm write:types`. A test fails when
 * a file there is not the one that the schema gives.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSchema, printSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { typeDefs } from '../src/type-defs.js'

const pathOf = (name: string) => fileURLToPath(new URL(`../../${name}`, import.meta.url))
// For the queries as text. `generate:graphql` of the package makes the types of gql.tada from it.
const schemaText = () => `${printSchema(buildSchema(typeDefs))}\n`

export const files = [
  {
    // For the queries as objects. The scalars are typed as what they are in JSON.
    path: pathOf('store/src/lib/graphql-schema.ts'),
    text: () =>
      createGraphqlTypes(buildSchema(typeDefs), { scalars: { Money: 'number', DateTime: 'string' } }),
  },
  {
    path: pathOf('store/src/lib/schema.graphql'),
    text: schemaText,
  },
  { path: pathOf('store-documents/src/schema.graphql'), text: schemaText },
]

export const kept = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : undefined

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { path, text } of files) {
    // Only when it differs: Vite would load the pages again for the same text.
    if (kept(path) !== text()) writeFileSync(path, text())
  }
}
