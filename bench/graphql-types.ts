// How long the type checker takes for the queries of `createGraphqlClient` over a large schema: 300 types of 12
// fields, a `Query` of 600 fields, a union of 30, and 100 queries four levels deep with an alias and a union.
// Usage: pnpm exec tsx bench/graphql-types.ts [path of another TypeScript's bin/tsc]
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSchema } from 'graphql'
import { createGraphqlTypes } from '../src/graphql/index.js'

const TYPES = 300
const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, `.tmp/graphql-types-${process.pid}`)
const tsc = process.argv[2] ?? join(root, 'node_modules/typescript/bin/tsc')
const times = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i))

const objects = times(TYPES, (i) => {
  const other = (step: number) => `T${(i + step) % TYPES}`
  return `type T${i} {
    id: ID! name: String! note: String size: Int! rate: Float open: Boolean! tags: [String!]! at: String
    one: ${other(1)}! two: ${other(7)} many(first: Int!, after: String): [${other(13)}!]! more(first: Int): [${other(31)}!]
  }`
})
const schema = buildSchema(`
  ${objects.join('\n')}
  union Any = ${times(30, (i) => `T${i}`).join(' | ')}
  type Query {
    ${times(TYPES, (i) => `t${i}(id: ID!): T${i} list${i}(first: Int): [T${i}!]!`).join('\n')}
    any: [Any!]!
  }
`)
const queries = times(
  100,
  (i) => `export const q${i} = async () => {
  const answer = await gql.query({
    t${i}: { $: { id: '1' }, name: true, one: { id: true, many: { $: { first: 2 }, size: true, two: { note: true } } } },
    'other:list${i}': { $: { first: 3 }, id: true, more: { name: true, one: { rate: true } } },
    any: { __typename: true, $on: { T${i % 30}: { name: true, two: { id: true } }, T${(i + 1) % 30}: { size: true } } },
  })
  const name: string | undefined = answer.t${i}?.one.many[0]?.two?.note ?? undefined
  return { answer, name }
}`,
)

mkdirSync(out, { recursive: true })
try {
  writeFileSync(join(out, 'graphql-schema.ts'), createGraphqlTypes(schema))
  writeFileSync(
    join(out, 'queries.ts'),
    `import { createGraphqlClient } from 'hinojs/client'
import { schema } from './graphql-schema.js'
const gql = createGraphqlClient(schema)
${queries.join('\n')}
`,
  )
  writeFileSync(
    join(out, 'tsconfig.json'),
    JSON.stringify({ extends: '../../tsconfig.json', include: ['./*.ts'], exclude: [] }),
  )
  const result = spawnSync(process.execPath, [tsc, '-p', out, '--extendedDiagnostics'], { encoding: 'utf8' })
  const lines = result.stdout.split(/\r?\n/)
  console.log(
    lines.filter((line) => /error|^(Instantiations|Memory used|Check time|Total time)/.test(line)).join('\n'),
  )
  process.exitCode = result.status ?? 1
} finally {
  rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
