// The file for a front end that `createGraphqlTypes` makes from a schema.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSchema, GraphQLObjectType, GraphQLSchema, GraphQLString } from 'graphql'
import { describe, expect, test } from 'vitest'
import { createGraphqlTypes, type GraphqlTypesOptions } from '../../src/graphql/index.js'
import { scalars, typeDefs } from '../client/graphql-fixture.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (path: string) => readFileSync(`${root}${path}`, 'utf8').replaceAll('\r\n', '\n')
const made = (text: string, options?: GraphqlTypesOptions) => createGraphqlTypes(buildSchema(text), options)
/** The text of one type, without what is around it. */
const typeIn = (file: string, name: string) =>
  file.split('\n\n').find((block) => new RegExp(`export (interface|type) ${name}\\b`).test(block))

test('the file that the types test and the client test import is what the schema gives', () => {
  const schema = buildSchema(typeDefs)
  const text = createGraphqlTypes(schema, { scalars })
  expect(text).toBe(read('test/client/graphql-schema.ts'))
  expect(createGraphqlTypes(schema, { scalars })).toBe(text)
})

test('every wrapping of a type, in an answer and in an argument', () => {
  const kinds = ['Int', 'Int!', '[Int]', '[Int!]', '[Int]!', '[Int!]!', '[[Int!]!]', '[[ID!]!]!']
  const file = made(`type Query { ${kinds.map((kind, i) => `f${i}(a: ${kind}): ${kind}`).join('\n')} }`)
  const query = typeIn(file, 'Query')!
  const answers = [
    'number | null',
    'number',
    '(number | null)[] | null',
    'number[] | null',
    '(number | null)[]',
    'number[]',
    'number[][] | null',
    'string[][]',
  ]
  for (const [i, type] of answers.entries()) {
    expect(query).toContain(`\n  f${i}: ${type}\n`)
    expect(query).toContain(`f${i}: { a${kinds[i]!.endsWith('!') ? '' : '?'}: ${type} }`)
    expect(file).toContain(`f${i}: [null, { a: '${kinds[i]}' }]`)
  }
})

test('what has a default is optional, and of a `@oneOf` input every field', () => {
  const file = made(`
    input Page { first: Int! = 10, after: String! }
    input By @oneOf { id: ID, name: String }
    type Query { rows(page: Page!, by: By, most: Int! = 5): String }
  `)
  expect(typeIn(file, 'Page')).toBe('export interface Page {\n  first?: number\n  after: string\n}')
  expect(typeIn(file, 'By')).toBe(
    '/** Exactly one of the fields is given. */\nexport interface By {\n  id?: string | null\n  name?: string | null\n}',
  )
  expect(file).toContain('$?: { rows: { page: Page; by?: By | null; most?: number } }')
})

test('an interface and a union have the types that they can be', () => {
  const file = made(`
    interface Node { id: ID! }
    interface Named implements Node { id: ID!, name: String }
    type A implements Node & Named { id: ID!, name: String }
    type B implements Node { id: ID! }
    union Any = A | B
    type Query { node: Node, named: Named, any: Any }
  `)
  expect(typeIn(file, 'Node')).toContain("__typename: 'A' | 'B'\n  id: string\n")
  expect(typeIn(file, 'Node')).toContain('$on?: { A: A; B: B }')
  expect(typeIn(file, 'Named')).toContain("__typename: 'A'\n  id: string\n  name: string | null\n")
  expect(typeIn(file, 'Named')).toContain('$on?: { A: A }')
  expect(typeIn(file, 'Any')).toContain("__typename: 'A' | 'B'\n  /**")
  expect(file).toContain("Query: { node: ['Node'], named: ['Named'], any: ['Any'] },")
})

test('a scalar has the type that `scalars` gives, or `unknown`', () => {
  const text = 'scalar DateTime scalar Money scalar constructor type Query { at: DateTime, of: constructor }'
  const file = made(text, { scalars: { DateTime: 'string' } })
  expect(file).toContain('export type DateTime = string\n')
  expect(file).toContain('export type Money = unknown\n')
  expect(file).toContain('export type constructor = unknown\n')
  for (const name of ['Date', 'Query', 'Int']) {
    expect(() => made(text, { scalars: { [name]: 'string' } })).toThrow(
      `\`scalars\` names ${name}, and the schema has no scalar of its own with that name.`,
    )
  }
})

test('descriptions and deprecations are comments, which no text can end', () => {
  const file = made(`
    "Ends */ here"
    type Query {
      """
      One
      two
      """
      a: String @deprecated(reason: "Use b")
      b: String
    }
  `)
  expect(typeIn(file, 'Query')).toBe(
    [
      '/** Ends *\\/ here */',
      'export interface Query {',
      "  __typename: 'Query'",
      '  /**',
      '   * One',
      '   * two',
      '   * @deprecated Use b',
      '   */',
      '  a: string | null',
      '  b: string | null',
      '}',
    ].join('\n'),
  )
})

test('a schema with a query alone, whose types may have other names', () => {
  const file = made('schema { query: Root } type Root { ids(of: [ID!]!): Int }')
  expect(typeIn(file, 'Schema')).toBe('export interface Schema {\n  query: Root\n}')
  expect(file).toContain(
    "  query: 'Root',\n  types: {\n    Root: { ids: [null, { of: '[ID!]!' }] },\n  },\n}\n",
  )
  expect(file).not.toMatch(/mutation|subscription|__Schema/)
})

describe('stops', () => {
  test.each(['Schema', 'schema', 'GraphqlSchema', 'string', 'undefined', 'class'])('at a type %s', (name) => {
    expect(() => made(`type ${name} { a: Int } type Query { a: ${name} }`)).toThrow(
      `hinojs/graphql: createGraphqlTypes(): the type ${name} cannot have that name in the file.`,
    )
  })

  test('at a schema without queries', () => {
    const mutation = new GraphQLObjectType({ name: 'Mutation', fields: { a: { type: GraphQLString } } })
    expect(() => createGraphqlTypes(new GraphQLSchema({ mutation }))).toThrow('no type for queries')
  })
})

test('what a function that asks returns can be written as a declaration, in full', () => {
  const out = `${root}.tmp/graphql-declaration-${process.pid}`
  mkdirSync(out, { recursive: true })
  try {
    const compilerOptions = {
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
      rootDir: '../..',
      outDir: '.',
    }
    writeFileSync(
      `${out}/tsconfig.json`,
      JSON.stringify({
        extends: '../../tsconfig.json',
        compilerOptions,
        include: ['../../test/types/graphql-client.types.ts'],
        exclude: [],
      }),
    )
    execFileSync(process.execPath, [`${root}node_modules/typescript/bin/tsc`, '-p', `${out}/tsconfig.json`])
    const text = readFileSync(`${out}/test/types/graphql-client.types.d.ts`, 'utf8').replace(/\s+/g, ' ')
    const load = text.slice(text.indexOf('const load:'), text.indexOf('type PageData'))
    // The order of the fields is the compiler's.
    expect(load).toMatch(/=> Promise<\{ book: \{ .*\} \| null; latest: \{ title: string; \}\[\]; \}>;/)
    for (const field of ['title: string;', 'year: number | null;', 'author: { name: string; };']) {
      expect(load).toContain(field)
    }
    expect(load).not.toMatch(/any|unknown|ResultOf/)
  } finally {
    rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}, 120_000)
