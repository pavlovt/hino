// `graphqlCost()`: what the endpoint would say of a query, without the endpoint.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSchema, type GraphQLSchema, parse } from 'graphql'
import { describe, expect, test } from 'vitest'
import { type GraphqlCostOptions, graphql, graphqlCost } from '../../src/graphql/index.js'
import { createApp, Injectable } from '../../src/index.js'

const TEXT = `
  scalar Money
  type Author { name: String, books: [Book!]! }
  type Book { title: String, author: Author, tags(first: Int): [String!] }
  type BookPage { items: [Book!]!, next: String }
  type Query {
    books(first: Int = 10): [Book!]!
    page(first: Int!): BookPage!
    report(price: Money): Int
  }
`
const schema = buildSchema(TEXT)
const cost = {
  max: 100,
  fields: {
    'Query.books': { size: 'first', most: 50 },
    'Query.page': { size: 'first', most: 50, list: 'items' },
    'Query.report': { weight: 50 },
    'Author.books': { size: 20 },
    'Book.tags': { size: 'first', most: 10 },
  },
} satisfies GraphqlCostOptions['cost']

@Injectable()
class Resolvers {
  books = () => []
  page = () => ({ items: [] })
  report = () => 1
}

const DEEP = '{ books(first: 1) { author { books { author { name } } } } }'
const SPREAD =
  'query ($n: Int!) { ...f ...f x: report } fragment f on Query { page(first: $n) { items { title } } }'

describe('graphqlCost()', () => {
  test.each<[string, Record<string, unknown> | undefined, number, number, number]>([
    // The numbers of test/graphql/cost.test.ts.
    ['{ books(first: 5) { title } }', undefined, 6, 2, 1],
    ['{ books(first: 5) { author { books { title } } } }', undefined, 111, 4, 1],
    ['query ($n: Int) { books(first: $n) { title } }', { n: 20 }, 21, 2, 1],
    ['query ($n: Int) { books(first: $n) { title } }', undefined, 11, 2, 1],
    ['{ a: report b: report __typename }', undefined, 100, 1, 2],
    ['{ page(first: 10) { items { title author { name } } next } }', undefined, 33, 4, 1],
    [SPREAD, { n: 2 }, 58, 3, 2],
  ])('the numbers of %s', (query, variables, ...expected) => {
    for (const one of [query, parse(query)]) {
      const found = graphqlCost(schema, one, { variables, cost })
      expect([found.cost, found.depth, found.rootFields]).toEqual(expected)
      expect(found.refusals.map(({ code }) => code)).toEqual(expected[0]! > 100 ? ['COST'] : [])
    }
  })

  test.each<[string, GraphqlCostOptions]>([
    ['{ books { title } }', {}],
    [DEEP, {}],
    [DEEP, { maxDepth: 4 }],
    [DEEP, { maxDepth: false, maxTokens: 10 }],
    [`{ ${Array.from({ length: 11 }, (_, i) => `r${i}: report`).join(' ')} }`, { cost: undefined }],
    [`{ ${Array.from({ length: 11 }, (_, i) => `r${i}: report`).join(' ')} }`, { maxRootFields: false }],
    ['{ a: report b: report c: books { title } }', { maxRootFields: 2, cost: undefined }],
    ['{ books(first: 51) { title } }', {}],
    ['{ books(first: null) { title } }', {}],
    // The second operation is too deep, and the endpoint refuses the whole text.
    [
      'query a { report } query b { page(first: 1) { items { title } } }',
      { maxDepth: 2, operationName: 'a' },
    ],
  ])('refuses what the endpoint refuses, with its message: %s %o', async (query, options) => {
    const { variables, operationName, ...limits } = { cost, ...options }
    const app = await createApp({
      logger: false,
      plugins: [graphql({ schema, resolvers: [Resolvers], ...limits })],
    })
    const response = await app.request('/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables, operationName }),
    })
    const { errors = [] } = (await response.json()) as {
      errors?: Array<{ message: string; extensions: { code: string } }>
    }
    const { refusals } = graphqlCost(schema, query, { variables, operationName, ...limits })
    expect(refusals.map(({ message, code }) => [message, code])).toEqual(
      errors.map(({ message, extensions }) => [message, extensions.code]),
    )
  })

  test('names every limit at once, and says no cost where a size is wrong', () => {
    const all = { maxTokens: 5, maxDepth: 1, maxRootFields: 1, cost: { ...cost, max: 1 } }
    const found = graphqlCost(schema, '{ report books { title } }', all)
    expect(found.refusals.map(({ limit }) => limit)).toEqual([
      'maxTokens',
      'maxDepth',
      'maxRootFields',
      'cost',
    ])
    expect(found.cost).toBe(61)
    expect(graphqlCost(schema, '{ books(first: 51) { title } }', { cost })).toMatchObject({
      cost: undefined,
      refusals: [{ limit: 'cost', code: 'ARGUMENT_TOO_LARGE' }],
    })
    expect(graphqlCost(schema, '{ report }')).toEqual({
      cost: undefined,
      depth: 1,
      rootFields: 1,
      refusals: [],
    })
  })

  test.each<[string, GraphqlCostOptions, string]>([
    ['{ report', {}, 'the query cannot be read: Syntax Error'],
    ['{ nothing }', {}, 'the query does not fit the schema:\n  Cannot query field "nothing"'],
    [
      'query ($n: Int!) { page(first: $n) { next } }',
      {},
      'the variables do not fit the query:\n  Variable "$n"',
    ],
    ['query a { report } query b { report }', {}, 'Say which with `operationName`'],
    ['query a { report }', { operationName: 'c' }, 'no operation with the name c'],
    ['{ report }', { maxDepth: 0 }, '`maxDepth` is a whole number'],
    ['{ report }', { cost: { max: 10 } }, 'does not know how long these lists can be'],
    [
      '{ report(price: "x") }',
      {
        scalars: {
          Money: {
            parseValue: () => {
              throw new Error('Not money')
            },
          },
        },
      },
      'Not money',
    ],
  ])('throws for what is no question of a limit: %s %o', (query, options, message) => {
    expect(() => graphqlCost(schema, query, options)).toThrow(message)
  })
})

describe('two copies of `graphql`', () => {
  // Vite gives this file one of the two builds of the package, and here is the other.
  const require = createRequire(import.meta.url)
  const builds = [require('graphql'), import(pathToFileURL(require.resolve('graphql/index.mjs')).href)]

  test('a schema of another copy is refused with what to do, and a document of it is fine', async () => {
    const others = (await Promise.all(builds)).filter((build) => build.buildSchema !== buildSchema)
    expect(others.length).toBeGreaterThan(0)
    for (const other of others) {
      const foreign = other.buildSchema(TEXT) as GraphQLSchema
      expect(() => graphqlCost(foreign, '{ report }')).toThrow(
        'made by another copy of the package `graphql`',
      )
      expect(graphqlCost(schema, other.parse('{ report }'), { cost }).cost).toBe(50)
    }
  })

  test('a script that node starts gets one copy, as `hinojs` does', () => {
    const script = `
      import { buildSchema } from 'graphql'
      import { graphqlCost } from './src/graphql/index.ts'
      const schema = buildSchema('type Query { a: Int }')
      console.log(JSON.stringify(graphqlCost(schema, '{ a }', { cost: { max: 5 } })))
    `
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const args = ['--import', 'tsx', '--input-type=module', '-e', script]
    const text = execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
    expect(JSON.parse(text)).toEqual({ cost: 1, depth: 1, rootFields: 1, refusals: [] })
  })
})
