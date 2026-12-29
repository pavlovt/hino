// A script writes the files of the schema that the front end reads, and somebody can forget to run it.
import { readdirSync, readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { files, kept } from '../scripts/write-types.js'

const store = new URL('../../store/', import.meta.url)
const integrations = fileURLToPath(new URL('../../', import.meta.url))

test.each(files.map((file) => [relative(integrations, file.path).replaceAll('\\', '/'), file] as const))(
  '`%s` is the one that the schema gives',
  (_, { path, text }) => {
    expect(kept(path), 'Run `pnpm --filter store-api write:types`').toBe(text())
  },
)

// The rule of the plan: the types of the queries as objects come from Hino alone. gql.tada is there for the
// second set of the operations, and only while the store is built.
test('the operations as objects need no generator or plugin for GraphQL', () => {
  const { dependencies, devDependencies } = JSON.parse(
    readFileSync(new URL('package.json', store), 'utf8'),
  )
  // `graphql` itself is what `hinojs/graphql` runs on.
  const tools = (packages: object) =>
    Object.keys(packages).filter((name) => /graphql.|codegen|gql|genql|houdini|apollo|urql/.test(name))
  expect(Object.keys(dependencies)).toContain('hinojs')
  expect(tools(dependencies)).toEqual([])
  expect(tools(devDependencies)).toEqual(['gql.tada'])

  const folder = new URL('src/lib/operations/', store)
  const imported = readdirSync(folder).flatMap((name) =>
    [...readFileSync(new URL(name, folder), 'utf8').matchAll(/ from '(.+)'/g)].map(([, from]) => from!),
  )
  expect([...new Set(imported.filter((from) => !from.startsWith('./')))].sort()).toEqual([
    '../gql.ts',
    '../graphql-schema.ts',
    'hinojs/client',
  ])
})
