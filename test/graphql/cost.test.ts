import { buildSchema, parse, validate } from 'graphql'
import { describe, expect, test } from 'vitest'
import { type CostOptions, costCheck, type FieldCost } from '../../src/graphql/cost.js'
import { graphql } from '../../src/graphql/index.js'
import { operationOf } from '../../src/graphql/run.js'
import { createApp, Injectable, type LogFields } from '../../src/index.js'

const TEXT = `
  interface Thing {
    name: String
  }

  type Author implements Thing {
    name: String
    books: [Book!]!
  }

  type Book implements Thing {
    name: String
    title: String
    author: Author
    tags(first: Int): [String!]
    reviews: [Review!]!
  }

  type Review {
    text: String
  }

  type BookPage {
    items: [Book!]!
    next: String
  }

  union Found = Author | Book

  type Query {
    books(first: Int = 10): [Book!]!
    authors(first: Int, last: Int): [Author!]!
    page(first: Int!): BookPage!
    search: [Found!]!
    thing: Thing
    report(year: String): Int
    grid(first: Int): [[Book!]!]!
  }
`

const FIELDS: Record<string, FieldCost> = {
  'Query.books': { size: 'first', most: 50 },
  'Query.authors': { size: ['first', 'last'], most: 50 },
  'Query.page': { size: 'first', most: 50, list: 'items' },
  'Query.search': { size: 5 },
  'Query.report': { weight: 50 },
  'Query.grid': { size: 100 },
  'Author.books': { size: 20 },
  'Book.reviews': { size: 3 },
  'Book.tags': { size: 'first', most: 10 },
}

const schema = buildSchema(TEXT)

/** What the refusal says. Everything that these tests ask for costs more than 1. */
function refused(query: string, variables?: Record<string, unknown>, options: Partial<CostOptions> = {}) {
  const document = parse(query)
  const check = costCheck(schema, { max: 1, fields: FIELDS, ...options })
  return check(document, operationOf(document, undefined)!, variables)
}

function costOf(query: string, variables?: Record<string, unknown>, options?: Partial<CostOptions>) {
  expect(validate(schema, parse(query))).toEqual([])
  const error = refused(query, variables, options)
  expect(error?.extensions).toMatchObject({ code: 'COST', max: 1 })
  return error!.extensions.cost
}

describe('the cost', () => {
  test('a list costs itself and each of its items', () => {
    expect(costOf('{ books(first: 5) { title } }')).toBe(6)
    expect(costOf('{ books(first: 5) { title name } }')).toBe(11)
    // Author.books is 21, `author` 22, and that five times.
    expect(costOf('{ books(first: 5) { author { books { title } } } }')).toBe(111)
    expect(costOf('{ grid { title } }')).toBe(101)
  })

  test('the size from the query, a variable, or a default', () => {
    expect(costOf('{ books { title } }')).toBe(11)
    const query = 'query ($n: Int) { books(first: $n) { title } }'
    expect(costOf(query, { n: 20 })).toBe(21)
    expect(costOf(query)).toBe(11)
    expect(costOf('query ($n: Int = 30) { books(first: $n) { title } }')).toBe(31)
    expect(costOf('{ authors(first: 5, last: 7) { name } }')).toBe(8)
    expect(costOf('{ authors(first: 5, last: null) { name } }')).toBe(6)
  })

  test('a list of which nothing is asked for costs its items', () => {
    expect(costOf('{ books(first: 4) { __typename } }')).toBe(5)
    expect(costOf('{ books(first: 2) { tags(first: 10) } }')).toBe(23)
  })

  test('a weight, once for each alias, and nothing for the fields of GraphQL', () => {
    expect(costOf('{ report }')).toBe(50)
    expect(costOf('{ a: report b: report }')).toBe(100)
    expect(costOf('{ report __typename __schema { types { name } } }')).toBe(50)
  })

  test('a page gives its size to its list, through fragments too', () => {
    // `items` is 31 and `next` 1.
    expect(costOf('{ page(first: 10) { items { title author { name } } next } }')).toBe(33)
    // The items are loaded, whether they are asked for or not.
    expect(costOf('{ page(first: 10) { next } }')).toBe(11)
    const shared = 'fragment p on BookPage { items { title } }'
    expect(costOf(`{ a: page(first: 2) { ...p } b: page(first: 3) { ...p } } ${shared}`)).toBe(9)
  })

  test('of a union or an interface, the most expensive type', () => {
    const found = '... on Author { books { title } } ... on Book { title }'
    expect(costOf(`{ search { ${found} } }`)).toBe(106)
    expect(costOf(`{ search { ${found} ... on Thing { name } } }`)).toBe(111)
    expect(costOf('{ thing { name ... on Book { reviews { text } } } }')).toBe(6)
  })

  test('what @skip and @include leave out is free', () => {
    const query = 'query ($s: Boolean!) { report @skip(if: $s) thing { name } }'
    expect(costOf(query, { s: true })).toBe(2)
    expect(costOf(query, { s: false })).toBe(52)
    expect(costOf('{ report @include(if: false) thing { name } }')).toBe(2)
    const spread =
      'query ($s: Boolean!) { thing { name } ...f @include(if: $s) } fragment f on Query { report }'
    expect(costOf(spread, { s: false })).toBe(2)
    expect(costOf(spread, { s: true })).toBe(52)
  })

  test('fragments that spread one another twice are added up once each', () => {
    const fragments = Array.from({ length: 60 }, (_, i) => {
      const next = `author { books { ...f${i + 1} } }`
      return `fragment f${i} on Book { a${i}: ${next} b${i}: ${next} }`
    })
    const query = `{ books { ...f0 } } ${fragments.join(' ')} fragment f60 on Book { title }`
    expect(refused(query)?.extensions.cost).toBeGreaterThanOrEqual(Number.MAX_SAFE_INTEGER)
    // Also where nothing is multiplied by nothing.
    expect(refused(query.replace('{ books {', '{ books(first: 0) {'), {}, { max: 5 })).toBeUndefined()
  })

  test('listSize is for the lists without a size', () => {
    const options = { fields: {}, listSize: 4 }
    expect(costOf('{ books(first: 50) { title } }', {}, options)).toBe(5)
    expect(costOf('{ grid { title } }', {}, options)).toBe(17)
    expect(costOf('{ books { tags(first: 1000000) } }', {}, options)).toBe(21)
  })

  test('up to max it runs', () => {
    expect(refused('{ report }', {}, { max: 50 })).toBeUndefined()
    expect(refused('{ report }', {}, { max: 49 })?.message).toBe('The query costs 50, and 49 is the most')
  })
})

describe('an argument that says the size', () => {
  test('has a largest value', () => {
    for (const error of [
      refused('{ books(first: 51) { title } }'),
      refused('query ($n: Int) { books(first: $n) { title } }', { n: 51 }),
    ]) {
      expect(error?.message).toBe('`first` of `books` is 51, and 50 is the most')
      expect(error?.extensions).toEqual({ code: 'ARGUMENT_TOO_LARGE', argument: 'first', most: 50 })
    }
  })

  test('is not negative, and is there', () => {
    for (const query of [
      '{ books(first: -1) { title } }',
      '{ books(first: null) { title } }',
      '{ authors { name } }',
      '{ authors(first: null) { name } }',
    ]) {
      expect(refused(query)?.extensions).toEqual({ code: 'BAD_REQUEST' })
    }
    expect(refused('{ authors { name } }')?.message).toBe(
      // The arguments are not named: the schema may be closed.
      'The query does not say how many of `authors` it wants',
    )
  })
})

describe('the endpoint', () => {
  @Injectable()
  class Resolvers {
    books = ({ first }: { first: number }) => Array.from({ length: first }, () => ({ title: 'Emma' }))
  }
  const small = buildSchema('type Book { title: String } type Query { books(first: Int = 1): [Book!]! }')

  test('refuses before it runs, for each request again, and logs it', async () => {
    const warnings: LogFields[] = []
    const logger = {
      debug() {},
      info() {},
      warn: (_: string, fields: LogFields = {}) => void warnings.push(fields),
      error() {},
    }
    const cost = { max: 10, fields: { 'Query.books': { size: 'first', most: 20 } } }
    const app = await createApp({
      logger,
      plugins: [graphql({ schema: small, resolvers: [Resolvers], cost })],
    })
    const ask = async (variables: Record<string, unknown>) => {
      const query = 'query Books($n: Int) { books(first: $n) { title } }'
      const response = await app.request('/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      })
      return { status: response.status, body: await response.json() }
    }
    const emma = { title: 'Emma' }
    expect(await ask({ n: 2 })).toEqual({ status: 200, body: { data: { books: [emma, emma] } } })
    // The same text, which is in the cache now.
    expect(await ask({ n: 10 })).toMatchObject({
      status: 422,
      body: {
        errors: [
          {
            message: 'The query costs 11, and 10 is the most',
            extensions: { code: 'COST', cost: 11, max: 10 },
          },
        ],
      },
    })
    expect(await ask({ n: 21 })).toMatchObject({
      status: 422,
      body: { errors: [{ extensions: { code: 'ARGUMENT_TOO_LARGE', argument: 'first', most: 20 } }] },
    })
    expect(warnings).toEqual([
      { code: 'COST', operation: 'Books' },
      { code: 'ARGUMENT_TOO_LARGE', operation: 'Books' },
    ])
    // GraphQL says itself what is wrong with a variable.
    expect(await ask({ n: 'x' })).toMatchObject({
      status: 422,
      body: { errors: [{ extensions: { code: 'BAD_REQUEST' } }] },
    })
    expect(warnings).toHaveLength(2)
    expect(await ask({})).toEqual({ status: 200, body: { data: { books: [emma] } } })
  })

  test('a list without a size stops the boot', async () => {
    const plugins = [graphql({ schema: small, resolvers: [Resolvers], cost: { max: 10 } })]
    await expect(createApp({ logger: false, plugins })).rejects.toThrow('Query.books')
  })
})

describe('what stops the boot', () => {
  test('a negative size by default', () => {
    const negative = buildSchema('type Query { tags(first: Int = -1): [String!] }')
    const fields = { 'Query.tags': { size: 'first' } }
    expect(() => costCheck(negative, { max: 1, fields })).toThrow('-1 by default')
  })

  const boots = (options: CostOptions) => () => costCheck(schema, options)
  const without = (...places: string[]) =>
    Object.fromEntries(Object.entries(FIELDS).filter(([place]) => !places.includes(place)))

  test('the lists of objects without a size, all of them', () => {
    const two = boots({ max: 1, fields: without('Query.search', 'Author.books') })
    expect(two).toThrow('Query.search')
    expect(two).toThrow('Author.books')
    // A weight is no size.
    const weight = { ...FIELDS, 'Query.search': { weight: 2 } }
    expect(boots({ max: 1, fields: weight })).toThrow('Query.search')
    // A list of strings needs one when a number may say how long it is, and only then.
    expect(boots({ max: 1, fields: without('Book.tags') })).toThrow('Book.tags')
    const plain = buildSchema('type Query { tags(of: String): [String!] }')
    expect(() => costCheck(plain, { max: 1 })).not.toThrow()
    // Without the page that gives it one.
    expect(boots({ max: 1, fields: without('Query.page') })).toThrow('BookPage.items')
    const own = { ...without('Query.page'), 'BookPage.items': { size: 50 } }
    expect(boots({ max: 1, fields: own })).not.toThrow()
  })

  test('a number that is none', () => {
    for (const wrong of [undefined, 0, 1.5, Number.NaN]) {
      expect(boots({ max: wrong as number, fields: FIELDS })).toThrow('max')
    }
    expect(boots({ max: 1, listSize: 0 })).toThrow('listSize')
  })

  test.each<[string, FieldCost, string]>([
    ['Query.nothing', {}, 'is no field'],
    ['Nothing.books', {}, 'is no field'],
    ['Query.books.title', {}, 'is no field'],
    ['Found.name', {}, 'is no field'],
    ['Thing.name', {}, 'names an interface'],
    ['Query.report', { weight: -1 }, 'weight'],
    ['Query.report', { weight: Number.NaN }, 'weight'],
    ['Query.report', { size: 5 }, 'returns no list'],
    ['Query.page', { size: 'first' }, 'returns no list'],
    ['Query.search', { size: 0 }, 'whole number'],
    ['Query.search', { size: 5, most: 5 }, '`most`'],
    ['Query.search', { most: 5 }, '`most`'],
    ['Query.books', { size: 'last' }, 'no argument of that name'],
    ['Query.books', { size: [] }, 'names no argument'],
    ['Query.books', { size: 'first', most: 0 }, 'whole number'],
    ['Query.books', { size: 'first', most: 5 }, '10 by default'],
    ['Query.books', { size: 'first', list: 'items' }, 'returns one object'],
    ['Query.grid', { size: 'first' }, 'a list of lists'],
    ['Query.page', { list: 'items' }, 'no `size`'],
    ['Query.page', { size: 'first', list: 'edges' }, 'no list of that name'],
    ['Query.page', { size: 'first', list: 'next' }, 'no list of that name'],
    ['Query.page', { size: 'first', list: [] }, 'names no list'],
  ])('%s: %j', (place, given, reason) => {
    expect(boots({ max: 1, listSize: 10, fields: { [place]: given } })).toThrow(reason)
  })
})
