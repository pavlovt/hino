// The option `scalars` of `graphql()`.
import { buildSchema, GraphQLError, GraphQLScalarType, getIntrospectionQuery, Kind } from 'graphql'
import { describe, expect, test } from 'vitest'
import { type GraphqlOptions, type GraphqlScalar, graphql } from '../../src/graphql/index.js'
import { BadRequestException, createApp, Injectable } from '../../src/index.js'

const TEXT = `
  scalar Day
  scalar Money
  scalar Free

  input Range {
    from: Day! = "2026-01-01"
    to: Day
  }

  input Filter {
    range: Range! = {}
    prices: [Money!]
    next: Filter
  }

  type Query {
    day(day: Day = "2026-02-03"): String
    prices(prices: [Money!]!): String
    filter(filter: Filter = { prices: 5 }): String
    free(free: Free): String
    today: Day
    wrong: Day
  }
`

const Day: GraphqlScalar = {
  serialize(value) {
    if (!(value instanceof Date)) throw new Error('secret: no date')
    return value.toISOString().slice(0, 10)
  },
  parseValue(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) {
      throw new BadRequestException('A day is 2026-12-28')
    }
    return new Date(value)
  },
}
const Money: GraphqlScalar = {
  parseValue(value) {
    if (Number.isInteger(value)) return { cents: value }
    throw new GraphQLError('Money is a whole number')
  },
}

/** What the resolver got, where a `Date` can be told from a text. */
const show = (value: unknown) =>
  JSON.stringify(value, function (this: Record<string, unknown>, key, each) {
    return this[key] instanceof Date ? `Date ${String(each).slice(0, 10)}` : each
  })

@Injectable()
class Resolvers {
  day = (args: object) => show(args)
  prices = (args: object) => show(args)
  filter = (args: object) => show(args)
  free = (args: object) => show(args)
  today = () => new Date('2026-12-28')
  wrong = () => 'tomorrow'
}

async function boot(options: Partial<GraphqlOptions> = {}) {
  const schema = buildSchema(TEXT)
  const app = await createApp({
    logger: false,
    plugins: [graphql({ schema, resolvers: [Resolvers], scalars: { Day, Money }, ...options })],
  })
  return async (query: string, variables?: object) => {
    const response = await app.request('/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    const { data, errors } = (await response.json()) as {
      data?: Record<string, any>
      errors?: Array<{ message: string }>
    }
    return { status: response.status, data, message: errors?.[0]?.message }
  }
}

describe('the option `scalars`', () => {
  test('a value in the variables and one in the text go through parseValue', async () => {
    const ask = await boot()
    const day = { day: '{"day":"Date 2026-05-06"}' }
    expect((await ask('query ($d: Day) { day(day: $d) }', { d: '2026-05-06' })).data).toEqual(day)
    expect((await ask('{ day(day: "2026-05-06") }')).data).toEqual(day)
    for (const wrong of [
      await ask('query ($d: Day) { day(day: $d) }', { d: 'x' }),
      await ask('{ day(day: "x") }'),
    ]) {
      expect(wrong).toMatchObject({ status: 422, message: expect.stringContaining('A day is 2026-12-28') })
    }
  })

  test('in a list and in an input object too', async () => {
    const ask = await boot()
    expect((await ask('{ prices(prices: [1, 2]) }')).data!.prices).toBe(
      '{"prices":[{"cents":1},{"cents":2}]}',
    )
    expect((await ask('{ prices(prices: [1, "x"]) }')).message).toContain('Money is a whole number')
    const text = '{ filter(filter: { range: { from: "2026-03-04", to: "2026-03-05" }, prices: [7] }) }'
    expect((await ask(text)).data!.filter).toBe(
      '{"filter":{"range":{"from":"Date 2026-03-04","to":"Date 2026-03-05"},"prices":[{"cents":7}]}}',
    )
    expect((await ask('{ filter(filter: { next: { prices: ["x"] } }) }')).status).toBe(422)
  })

  test('the default values of the schema go through it, and introspection shows them', async () => {
    const ask = await boot({
      introspection: true,
      maxDepth: false,
      scalars: { Day, Money: { ...Money, serialize: (value) => (value as { cents: number }).cents } },
    })
    expect((await ask('{ day }')).data).toEqual({ day: '{"day":"Date 2026-02-03"}' })
    expect((await ask('{ filter }')).data!.filter).toBe(
      '{"filter":{"range":{"from":"Date 2026-01-01"},"prices":[{"cents":5}]}}',
    )
    const { data, message } = await ask(getIntrospectionQuery())
    expect(message).toBeUndefined()
    expect(JSON.stringify(data)).toContain('2026-02-03')
  })

  test('serialize, and what it throws is not for the client', async () => {
    const ask = await boot()
    expect((await ask('{ today }')).data).toEqual({ today: '2026-12-28' })
    expect(await ask('{ wrong }')).toEqual({ status: 200, data: { wrong: null }, message: 'Internal error' })
  })

  test('a scalar that is not named takes every value, as before', async () => {
    const ask = await boot()
    expect((await ask('{ free(free: { a: [1, "x"] }) }')).data!.free).toBe('{"free":{"a":[1,"x"]}}')
    expect((await ask('query ($f: Free) { free(free: $f) }', { f: 'y' })).data!.free).toBe('{"free":"y"}')
  })

  test('parseLiteral of your own, and the scalar of a library', async () => {
    const ask = await boot({
      scalars: {
        Day: new GraphQLScalarType({ name: 'Other', parseValue: (value) => `lib ${value}` }),
        Money: {
          parseValue: Money.parseValue,
          parseLiteral: (node) => (node.kind === Kind.INT ? `own ${node.value}` : undefined),
        },
      },
    })
    expect((await ask('{ day(day: "x") }')).data!.day).toBe('{"day":"lib x"}')
    expect((await ask('{ prices(prices: 3) }')).data!.prices).toBe('{"prices":["own 3"]}')
  })

  test('the schema that was given keeps its functions, and wiring by hand still works', async () => {
    const schema = buildSchema(TEXT)
    const type = schema.getType('Money') as GraphQLScalarType
    const { parseValue, parseLiteral } = type
    await boot({ schema })
    expect(type.parseValue).toBe(parseValue)
    expect(type.parseLiteral).toBe(parseLiteral)
    expect(schema.getQueryType()!.getFields().day!.args[0]!.defaultValue).toBe('2026-02-03')

    Object.assign(type, { parseValue: () => 'by hand', parseLiteral: () => 'by hand' })
    for (const scalars of [undefined, { Day }]) {
      const ask = await boot({ schema, scalars })
      expect((await ask('{ prices(prices: 3) }')).data!.prices).toBe('{"prices":["by hand"]}')
    }
  })
})

test.each<[Record<string, GraphqlScalar>, string]>([
  [{ Dya: Day }, '`scalars` names Dya, and the schema has no scalar of its own with that name'],
  [{ Range: Day }, '`scalars` names Range, and the schema has no scalar'],
  [{ String: Day }, '`scalars` names String, which is a scalar of GraphQL itself'],
  [{ Day: {} }, '`scalars.Day` has no function'],
  [{ Day: { parseLiteral: () => 1 } }, '`scalars.Day` has `parseLiteral` alone'],
  [{ Money: Day, Day: Money }, 'the default value of'],
])('what stops the boot: %#', async (scalars, message) => {
  await expect(boot({ scalars })).rejects.toThrow(message)
})
