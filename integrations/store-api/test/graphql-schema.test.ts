// A script writes the file of types that the front end reads, and somebody can forget to run it.
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { file, text } from '../scripts/write-types.js'

test('the file in `store` is the one that the schema gives', () => {
  const kept = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  expect(kept, 'Run `pnpm --filter store-api write:types`').toBe(text())
})

// The rule of the plan: the types of the front end come from Hino alone.
test('`store` has no generator or plugin for GraphQL', () => {
  const { dependencies, devDependencies } = JSON.parse(
    readFileSync(new URL('../../store/package.json', import.meta.url), 'utf8'),
  )
  const names = Object.keys({ ...dependencies, ...devDependencies })
  expect(names).toContain('hinojs')
  // `graphql` itself is what `hinojs/graphql` runs on.
  expect(names.filter((name) => /graphql.|codegen|gql|genql|houdini|apollo|urql/.test(name))).toEqual([])
})
