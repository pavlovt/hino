/**
 * Writes what the front end needs of the schema into the package `store`: `pnpm write:types`. A test fails when
 * the file there is not the one that the schema gives.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { typeDefs } from '../src/type-defs.js'

export const file = fileURLToPath(new URL('../../store/src/lib/graphql-schema.ts', import.meta.url))

/** The scalars are typed as what they are in JSON. */
export const text = () =>
  createGraphqlTypes(buildSchema(typeDefs), { scalars: { Money: 'number', DateTime: 'string' } })

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Only when it differs: Vite would load the pages again for the same text.
  if (!existsSync(file) || readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== text()) {
    writeFileSync(file, text())
  }
}
