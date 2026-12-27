/**
 * Writes what the front end needs of the schema into the package `store`: `pnpm write:types`. A test fails when
 * a file there is not the one that the schema gives.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSchema, printSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { typeDefs } from '../src/type-defs.js'

const pathOf = (name: string) => fileURLToPath(new URL(`../../store/src/lib/${name}`, import.meta.url))

export const files = [
  {
    // For the queries as objects. The scalars are typed as what they are in JSON.
    path: pathOf('graphql-schema.ts'),
    text: () =>
      createGraphqlTypes(buildSchema(typeDefs), { scalars: { Money: 'number', DateTime: 'string' } }),
  },
  {
    // For the queries as text. `pnpm --filter store generate:graphql` makes the types of gql.tada from it.
    path: pathOf('schema.graphql'),
    text: () => `${printSchema(buildSchema(typeDefs))}\n`,
  },
]

export const kept = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : undefined

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { path, text } of files) {
    // Only when it differs: Vite would load the pages again for the same text.
    if (kept(path) !== text()) writeFileSync(path, text())
  }
}
