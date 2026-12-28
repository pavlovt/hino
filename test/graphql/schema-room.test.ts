// What the limits say of reading the schema, and of a query that grows with its fragments.
import { buildSchema, getIntrospectionQuery, parse, validate } from 'graphql'
import { describe, expect, test } from 'vitest'
import {
  type GraphqlCostOptions,
  type GraphqlOptions,
  graphql,
  graphqlCost,
} from '../../src/graphql/index.js'
import { depthLimit, fieldLimit, SCHEMA_ROOM, schemaLimit, sizeMeter } from '../../src/graphql/limits.js'
import { operationOf } from '../../src/graphql/run.js'
import { createApp, Injectable, type LogFields } from '../../src/index.js'

const TEXT = `
  type Row { name: String, next: Row, api: Query }
  type Query { hello: String, row: Row, rows: [Row!]! }
  type Mutation { say: String }
`
const schema = buildSchema(TEXT)

let asked = 0
@Injectable()
class Resolvers {
  hello = () => {
    asked++
    return 'Hello'
  }
  row = () => ({ name: 'Ada' })
  rows = () => []
  say = () => 'said'
}

const start = (options: Partial<GraphqlOptions> = {}, warned: LogFields[] = []) =>
  createApp({
    logger: {
      debug() {},
      info() {},
      warn: (_message: string, fields: LogFields = {}) => void warned.push(fields),
      error() {},
    },
    plugins: [graphql({ schema, resolvers: [Resolvers], introspection: true, ...options })],
  })

interface Answer {
  data?: any
  errors?: Array<{ message: string; extensions: Record<string, unknown> }>
}
async function ask(options: Partial<GraphqlOptions>, query: string) {
  const response = await (await start(options)).request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  const body = (await response.json()) as Answer
  return { status: response.status, body, codes: body.errors?.map(({ extensions }) => extensions.code) }
}

/** What GraphiQL sends when its page is opened. */
const GRAPHIQL = getIntrospectionQuery({
  descriptions: true,
  specifiedByUrl: true,
  directiveIsRepeatable: true,
  schemaDescription: true,
  inputValueDeprecation: true,
  oneOf: true,
})
/** `__type` with `depth` fields one in the other. No list is in it, so no rule of GraphQL's own refuses it. */
const ofType = (depth: number) =>
  `{ __type(name: "Row") ${'{ ofType '.repeat(depth - 2)}{ name }${' }'.repeat(depth - 2)} }`
/** `n` aliases of a small read of the schema, 3 fields each. */
const reads = (n: number) =>
  Array.from({ length: n }, (_, i) => `s${i}: __schema { queryType { name } }`).join(' ')

describe('reading the schema', () => {
  test('the query of GraphiQL passes, also with limits that are smaller', async () => {
    for (const options of [
      {},
      { maxDepth: 1, maxRootFields: 1, maxFields: 1, cost: { max: 1, listSize: 10 } },
      { maxDepth: false, maxRootFields: false, maxFields: false } as const,
    ]) {
      const { status, body } = await ask(options, GRAPHIQL)
      expect(body.errors).toBeUndefined()
      expect(status).toBe(200)
      expect(body.data.__schema.queryType).toEqual({ name: 'Query', kind: 'OBJECT' })
    }
  })

  test('its room is the depth of that query, and its fields with a few to spare', () => {
    const messages = (rule: Parameters<typeof validate>[2]) =>
      validate(schema, parse(GRAPHIQL), rule).map(({ message }) => message)
    const query = parse(GRAPHIQL)
    expect(sizeMeter(query)(operationOf(query, undefined)!).schema).toEqual({
      depth: SCHEMA_ROOM.depth,
      fields: 230,
      aliased: false,
      lists: SCHEMA_ROOM.lists,
      nested: SCHEMA_ROOM.nested,
    })
    expect(messages([depthLimit(1)])).toEqual([])
    expect(messages([fieldLimit(1), schemaLimit])).toEqual([])
    expect(validate(schema, parse(ofType(SCHEMA_ROOM.depth)), [depthLimit(1)])).toEqual([])
    // The whole query a second time is over it.
    const twice = parse(GRAPHIQL.replace('query IntrospectionQuery {', '{ ...q ...q } fragment q on Query {'))
    expect(validate(schema, twice, [schemaLimit])).toHaveLength(1)
  })

  test('is refused where it is deeper', async () => {
    expect((await ask({}, ofType(15))).status).toBe(200)
    const { status, body } = await ask({}, ofType(16))
    expect(status).toBe(422)
    expect(body.errors).toMatchObject([
      {
        message: 'The query reads the schema 16 fields deep, and 15 is the most',
        extensions: { code: 'TOO_DEEP' },
      },
    ])
    // Through fragments, and below a field that gives `Query` again.
    expect((await ask({}, `{ ...f } fragment f on Query ${ofType(16)}`)).codes).toEqual(['TOO_DEEP'])
    expect((await ask({}, `{ row { api ${ofType(16)} } }`)).codes).toEqual(['TOO_DEEP', 'TOO_MANY_FIELDS'])

    const recursive = `{ __schema { types { ${'fields { type { '.repeat(8)} name ${'} }'.repeat(8)} } } }`
    expect((await ask({}, recursive)).codes).toContain('TOO_DEEP')

    // A `maxDepth` that is larger holds for the schema too, and `false` is none.
    expect((await ask({ maxDepth: 20 }, ofType(20))).status).toBe(200)
    expect((await ask({ maxDepth: 20 }, ofType(21))).status).toBe(422)
    expect((await ask({ maxDepth: false }, ofType(40))).status).toBe(200)
  })

  test('each alias is a root field, and `__typename` is none', async () => {
    expect((await ask({}, `{ ${reads(10)} __typename x: __typename }`)).status).toBe(200)
    const { status, body } = await ask({}, `{ ${reads(11)} }`)
    expect(status).toBe(422)
    expect(body.errors).toMatchObject([
      {
        message: 'The operation asks for 11 fields at once, and 10 is the most',
        extensions: { code: 'TOO_MANY_FIELDS' },
      },
    ])
    const types = Array.from({ length: 11 }, (_, i) => `t${i}: __type(name: "Row") { name }`).join(' ')
    expect((await ask({}, `{ ${types} }`)).codes).toEqual(['TOO_MANY_FIELDS'])
    expect((await ask({}, `{ ${reads(9)} hello row { name } }`)).codes).toEqual(['TOO_MANY_FIELDS'])
  })

  test('has a room that no option makes larger', async () => {
    const wide = { maxRootFields: false } as const
    expect((await ask({ ...wide, maxFields: 1 }, `{ ${reads(83)} }`)).status).toBe(200)
    for (const options of [
      wide,
      { ...wide, maxFields: 1 },
      { ...wide, maxFields: 100_000 },
      { ...wide, maxFields: false },
      { ...wide, maxFields: false, maxDepth: false, cost: { max: 100_000, listSize: 10 } },
    ] as const) {
      const { status, body } = await ask(options, `{ ${reads(84)} }`)
      expect(status).toBe(422)
      expect(body.errors).toMatchObject([
        {
          message: 'The query reads 252 fields of the schema, and 250 is the most',
          extensions: { code: 'TOO_MANY_FIELDS' },
        },
      ])
    }
  })

  test('takes no alias below its first field', async () => {
    const message = 'An alias is not for a field below `__schema` or `__type`'
    const inside = 'fragment t on __Type { fields { a: name } }'
    for (const query of [
      '{ __schema { types { a: name } } }',
      '{ __schema { types { a: __typename } } }',
      `{ x: __type(name: "Row") { ...t } } ${inside}`,
      `{ ...q } fragment q on Query { __type(name: "Row") { ... on __Type { ...t } } } ${inside}`,
      '{ __schema { types { fields { type { fields { args { a0: name a1: name } } } } } } }',
    ]) {
      const { body, codes } = await ask({}, query)
      expect(body.errors?.map((error) => error.message)).toEqual([message])
      expect(codes).toEqual(['TOO_MANY_FIELDS'])
    }
    // The first field has them, and the fields of the app. An alias with the own name is none.
    const fine =
      '{ a: hello x: __schema { types { name: name } } y: __type(name: "Row") { name } row { b: name } }'
    expect((await ask({}, fine)).status).toBe(200)
  })

  test('has no list in a list in a list, and one list in a list only once', async () => {
    const nested = 'The query reads 3 lists of the schema in one another, and 2 is the most'
    const again = 'The query reads lists in a list of the schema at 2 places, and 1 is the most'
    for (const [query, message] of [
      ['{ __schema { types { fields { type { fields { name } } } } } }', nested],
      [
        '{ __schema { types { ...t } } } fragment t on __Type { possibleTypes { enumValues { name } } }',
        nested,
      ],
      ['{ __type(name: "Row") { fields { type { interfaces { fields { name } } } } } }', undefined],
      ['{ a: __schema { types { fields { name } } } b: __schema { types { fields { name } } } }', again],
      [
        '{ a: __type(name: "Row") { ...t } b: __type(name: "Row") { ...t } } fragment t on __Type { fields { type { fields { name } } } }',
        again,
      ],
    ] as const) {
      const { body } = await ask({}, query)
      const said = body.errors?.map((error) => error.message)
      // Three of those lists GraphQL refuses itself, with a rule that does not count `types` and `enumValues`.
      expect(said).toEqual(message ? [message] : [nested, 'Maximum introspection depth exceeded'])
    }
    for (const query of [
      '{ __type(name: "Row") { fields { args { name } type { fields { name } enumValues { name } } } } }',
      `{ ${Array.from({ length: 10 }, (_, i) => `t${i}: __type(name: "Row") { fields { name args { name } } }`).join(' ')} }`,
      '{ a: __schema { types { name } } b: __schema { types { name } directives { name args { name } } } }',
    ]) {
      expect((await ask({}, query)).body.errors).toBeUndefined()
    }
  })

  test('is not for a place below a field of the app', async () => {
    for (const query of [
      '{ rows { api { __schema { description } } } }',
      '{ row { ...r } } fragment r on Row { api { __type(name: "Row") { name } } }',
    ]) {
      const { body } = await ask({}, query)
      expect(body.errors).toMatchObject([
        {
          message: '`__schema` and `__type` are not for a place below another field',
          extensions: { code: 'TOO_MANY_FIELDS' },
        },
      ])
    }
  })

  test('is bounded with every limit off, and with `cost` alone', async () => {
    const off = { maxDepth: false, maxRootFields: false, maxFields: false, maxTokens: false } as const
    const names = Array.from({ length: 243 }, (_, i) => `a${i}: name`).join(' ')
    for (const options of [off, { maxFields: false, cost: { max: 100, listSize: 10 } } as const]) {
      for (const query of [
        `{ __schema { types { fields { type { fields { args { ${names} } } } } } } }`,
        '{ __schema { types { fields { type { fields { name } } } } } }',
        '{ a: __schema { types { fields { name } } } b: __schema { types { fields { name } } } }',
        '{ rows { api { __schema { description } } } }',
      ]) {
        expect((await ask(options, query)).codes).toEqual(['TOO_MANY_FIELDS'])
        const { refusals } = graphqlCost(schema, query, options)
        expect(refusals.map(({ limit, code }) => [limit, code])).toEqual([
          ['introspection', 'TOO_MANY_FIELDS'],
        ])
      }
    }
  })

  test('costs nothing', async () => {
    const cost = { max: 100, listSize: 10 }
    const of = (query: string) => graphqlCost(schema, query, { cost, maxRootFields: false }).cost
    expect(of(GRAPHIQL)).toBe(0)
    expect(of(`{ hello ${reads(10)} }`)).toBe(1)
    expect(of(`{ rows { name } ...f @skip(if: true) } fragment f on Query { ${reads(5)} }`)).toBe(11)
  })
})

/** Eight levels, each with ten aliases of the next: 111,111,110 fields in about 400 tokens. */
const BOMB = `{ ...f0 } fragment f0 on Query { ${Array.from({ length: 10 }, (_, i) => `a${i}: row { ...f1 }`).join(' ')} } ${Array.from(
  { length: 6 },
  (_, level) =>
    `fragment f${level + 1} on Row { ${Array.from({ length: 10 }, (_, i) => `a${i}: next { ...f${level + 2} }`).join(' ')} }`,
).join(' ')} fragment f7 on Row { ${Array.from({ length: 10 }, (_, i) => `a${i}: name`).join(' ')} }`

const cost = { max: 100, listSize: 10 }
test.each<[string, string, GraphqlCostOptions, string[]]>([
  ['the query of GraphiQL', GRAPHIQL, { maxDepth: 1, maxFields: 1, cost: { ...cost, max: 1 } }, []],
  ['a deep read', ofType(16), {}, ['maxDepth']],
  ['a deep read with a room that is larger', ofType(20), { maxDepth: 20 }, []],
  ['many reads', `{ ${reads(11)} }`, {}, ['maxRootFields']],
  ['many fields that read', `{ ${reads(84)} }`, { maxRootFields: false, maxFields: 5000 }, ['introspection']],
  ['as many as may be', `{ ${reads(83)} }`, { maxRootFields: false, maxFields: 1 }, []],
  [
    'the same with `cost` alone',
    `{ ${reads(84)} }`,
    { maxRootFields: false, maxFields: false, cost },
    ['introspection'],
  ],
  ['the schema and a list', `{ __schema { types { a: name } } rows { name } }`, { cost }, ['introspection']],
  [
    'aliases below nested lists',
    `{ __schema { types { fields { args { ${Array.from({ length: 240 }, (_, i) => `a${i}: name`).join(' ')} } } } } }`,
    { maxDepth: 1, maxFields: 1, cost: { ...cost, max: 1 } },
    ['introspection'],
  ],
  [
    'a list in a list in a list',
    '{ __schema { types { fields { type { fields { name } } } } } }',
    {},
    ['introspection'],
  ],
  ['the schema below a field', '{ row { api { __schema { description } } } }', {}, ['introspection']],
  ['fragments that multiply', BOMB, {}, ['maxFields']],
  ['the same without the limit of the fields', BOMB, { maxFields: false, cost }, ['cost']],
  [
    'two limits',
    `{ ${reads(11)} x: __type(name: "Row") { name } hello }`,
    { maxFields: 1 },
    ['maxRootFields'],
  ],
  [
    'two limits at once',
    '{ a: hello b: hello }',
    { maxRootFields: 1, maxFields: 1 },
    ['maxRootFields', 'maxFields'],
  ],
])('graphqlCost() says of %s what the endpoint says', async (_name, query, options, limits) => {
  const { refusals } = graphqlCost(schema, query, options)
  expect(refusals.map(({ limit }) => limit)).toEqual(limits)
  const { status, body } = await ask(options, query)
  expect(status).toBe(limits.length > 0 ? 422 : 200)
  expect((body.errors ?? []).map(({ message, extensions }) => [message, extensions.code])).toEqual(
    refusals.map(({ message, code }) => [message, code]),
  )
})

describe('the number of fields', () => {
  test('a query that grows with its fragments is refused before it runs', async () => {
    const options = { introspection: false }
    const { status, body } = await ask(options, BOMB)
    expect(body.errors).toMatchObject([
      {
        message: 'The operation asks for 111111110 fields in all, and 2000 is the most',
        extensions: { code: 'TOO_MANY_FIELDS' },
      },
    ])
    expect(status).toBe(422)
    // No other limit does it.
    expect(graphqlCost(schema, BOMB).refusals.map(({ limit }) => limit)).toEqual(['maxFields'])
    expect(graphqlCost(schema, BOMB, { maxFields: false }).refusals).toEqual([])
  })

  test('is logged, and up to the option it runs', async () => {
    const warned: LogFields[] = []
    const app = await start({ maxFields: 3 }, warned)
    const send = (query: string) =>
      app.request('/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      })
    asked = 0
    // Every field counts, `__typename` too, and one that is asked for twice counts twice.
    expect((await send('query Four { hello row { name __typename } }')).status).toBe(422)
    expect((await send('query Four { hello hello hello hello }')).status).toBe(422)
    expect((await send('query Four { ...f ...f } fragment f on Query { row { name } }')).status).toBe(422)
    expect(asked).toBe(0)
    expect(warned).toEqual(Array(3).fill({ code: 'TOO_MANY_FIELDS', operation: 'Four' }))
    expect((await send('{ hello row { name } }')).status).toBe(200)
    expect(asked).toBe(1)
  })

  test('each fragment is measured once', () => {
    // Each spreads the next one twice: counted one by one these are 2^500 fields.
    const fragments = Array.from(
      { length: 500 },
      (_, i) => `fragment f${i} on Row { a: next { ...f${i + 1} } b: next { ...f${i + 1} } }`,
    )
    const query = parse(`{ row { ...f0 } } ${fragments.join(' ')} fragment f500 on Row { name }`)
    const [error] = validate(schema, query, [fieldLimit(2000)])
    expect(error?.message).toBe(
      `The operation asks for ${Number.MAX_SAFE_INTEGER} fields in all, and 2000 is the most`,
    )
    const circle = parse('{ row { ...a } } fragment a on Row { next { ...a } }')
    expect(validate(schema, circle, [fieldLimit(10)])).toEqual([])
  })

  test('a limit that is no number stops the boot', () => {
    for (const maxFields of [0, -1, 1.5, Number.NaN]) {
      expect(() => graphql({ schema, maxFields })).toThrow('`maxFields` is a whole number from 1 up')
      expect(() => graphqlCost(schema, '{ hello }', { maxFields })).toThrow('`maxFields` is a whole number')
    }
  })
})
