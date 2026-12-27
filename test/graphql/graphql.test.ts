import { readFileSync } from 'node:fs'
import {
  buildSchema,
  GraphQLError,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLInterfaceType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLString,
  GraphQLUnionType,
  getIntrospectionQuery,
  isObjectType,
  parse,
  type ValidationRule,
  validate,
} from 'graphql'
import type { Context } from 'hono'
import { describe, expect, test, vi } from 'vitest'
import { depthLimit, type GraphqlOptions, graphql } from '../../src/graphql/index.js'
import { assertVersion } from '../../src/graphql/table.js'
import {
  App,
  type AppOptions,
  ConflictException,
  createApp,
  ForbiddenException,
  HttpException,
  Injectable,
  inject,
  type LogFields,
  Logger,
  NotFoundException,
  Scope,
  TooManyRequestsException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '../../src/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'

const TEXT = `
  type Row {
    name: String
    bad: String
    next: Row
  }

  type Query {
    hello(name: String = "you"): String!
    sure: String!
    maybe: String
    rows: [Row!]!
    row: Row
    secretField: String
  }

  type Mutation {
    rename(name: String!): String
  }

  type Subscription {
    ticks: String
  }
`

/** What the field `sure` and the field `maybe` throw. */
let thrown: unknown

@Injectable()
class Resolvers {
  hello = ({ name }: { name: string }) => `Hello ${name}`
  sure() {
    throw thrown
  }
  async maybe() {
    throw thrown
  }
  rows = () =>
    Array.from({ length: 1000 }, () => ({
      bad: () => {
        throw new Error('no')
      },
    }))
  row = () => ({ name: 'one', next: { name: 'two' } })
  secretField = () => 'x'
  rename = ({ name }: { name: string }, c: Context) => `${name} by ${c.req.method}`
  async *ticks() {
    yield { ticks: 'one' }
  }
}

/** A logger that keeps its lines. */
function lines() {
  const written: Array<{ level: string; message: string; fields: LogFields }> = []
  const write =
    (level: string) =>
    (message: string, fields: LogFields = {}) =>
      void written.push({ level, message, fields })
  const logger = { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') }
  return { logger, written, of: (level: string) => written.filter((line) => line.level === level) }
}

const start = (options: Partial<GraphqlOptions> = {}, appOptions: AppOptions = {}) =>
  createApp({
    logger: false,
    ...appOptions,
    plugins: [
      graphql({ schema: buildSchema(TEXT), resolvers: [Resolvers], ...options }),
      ...(appOptions.plugins ?? []),
    ],
  })

const post = (app: App, body: unknown, headers: Record<string, string> = {}) =>
  app.request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

interface Answer {
  data?: Record<string, unknown> | null
  errors?: Array<{
    message: string
    path?: unknown[]
    locations?: unknown[]
    extensions?: Record<string, unknown>
  }>
}

async function ask(app: App, query: string, variables?: Record<string, unknown>) {
  const response = await post(app, { query, variables })
  return { status: response.status, body: (await response.json()) as Answer }
}

const expectRefusal = async (response: Response | Promise<Response>, status: number, code: string) => {
  const answer = await response
  expect(answer.status).toBe(status)
  const { data, errors } = (await answer.json()) as Answer
  expect(data).toBeUndefined()
  expect(errors![0]!.message).toEqual(expect.any(String))
  expect(errors![0]!.extensions!.code).toBe(code)
}

describe('the request', () => {
  test('a query, a mutation with variables, and the Hono context', async () => {
    const app = await start()
    expect(await ask(app, '{ hello row { name next { name } } }')).toEqual({
      status: 200,
      body: { data: { hello: 'Hello you', row: { name: 'one', next: { name: 'two' } } } },
    })
    expect(await ask(app, 'mutation ($n: String!) { rename(name: $n) }', { n: 'Ada' })).toEqual({
      status: 200,
      body: { data: { rename: 'Ada by POST' } },
    })
    expect(app.mounts()).toMatchObject([
      { path: '/graphql', public: false, routes: [{ method: 'POST', path: '/graphql' }] },
    ])
  })

  test('another path, under the prefix', async () => {
    const app = await start({ path: 'admin/graphql' }, { prefix: 'api' })
    const response = await app.request('/api/admin/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"query":"{ hello }"}',
    })
    expect(await response.json()).toEqual({ data: { hello: 'Hello you' } })
  })

  test('only POST', async () => {
    const app = await start()
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const response = await app.request('/graphql?query={hello}', { method })
      expect(response.headers.get('allow')).toBe('POST')
      await expectRefusal(response, 405, 'BAD_REQUEST')
    }
  })

  test('a body over the limit, with and without a length', async () => {
    const { logger, of } = lines()
    const app = await start({ bodyLimit: 100 }, { logger })
    const body = JSON.stringify({ query: `{ hello(name: "${'x'.repeat(200)}") }` })
    await expectRefusal(post(app, body, { 'content-length': String(body.length) }), 413, 'TOO_LARGE')

    const stream = new Blob([body]).stream()
    const chunked = new Request('http://test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit)
    await expectRefusal(app.request(chunked), 413, 'TOO_LARGE')
    expect(of('warn').map(({ fields }) => fields.code)).toEqual(['TOO_LARGE', 'TOO_LARGE'])
  })

  test('only JSON in UTF-8', async () => {
    const app = await start()
    const body = { query: '{ hello }' }
    for (const type of [
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'text/plain',
      'application/json-seq',
      'application/json; charset=utf-16',
    ]) {
      await expectRefusal(post(app, body, { 'content-type': type }), 415, 'BAD_REQUEST')
    }
    for (const type of [
      'Application/JSON',
      'application/json; charset=UTF-8',
      'application/json;charset="utf-8"',
    ]) {
      expect((await post(app, body, { 'content-type': type })).status).toBe(200)
    }
  })

  test('without a type it is no JSON', async () => {
    const app = await start()
    const body = new TextEncoder().encode('{"query":"{ hello }"}')
    await expectRefusal(app.request('/graphql', { method: 'POST', body }), 415, 'BAD_REQUEST')
  })

  test('the status is the same for both media types', async () => {
    const app = await start()
    for (const accept of ['application/json', 'application/graphql-response+json']) {
      await expectRefusal(post(app, { query: '{' }, { accept }), 400, 'BAD_REQUEST')
      await expectRefusal(post(app, { query: '{ nothing }' }, { accept }), 422, 'BAD_REQUEST')
      thrown = new NotFoundException('Nothing')
      expect((await post(app, { query: '{ sure }' }, { accept })).status).toBe(200)
    }
  })

  test('the media type of the answer', async () => {
    const app = await start()
    const typeFor = async (accept?: string) => {
      const response = await post(app, { query: '{ hello }' }, accept === undefined ? {} : { accept })
      expect(response.status).toBe(200)
      return response.headers.get('content-type')
    }
    const json = 'application/json; charset=utf-8'
    expect(await typeFor()).toBe(json)
    expect(await typeFor('*/*')).toBe(json)
    expect(await typeFor('application/*;q=0.5')).toBe(json)
    expect(await typeFor('text/html, application/json')).toBe(json)
    expect(await typeFor('application/graphql-response+json, application/json;q=0.9')).toBe(
      'application/graphql-response+json',
    )
    await expectRefusal(post(app, { query: '{ hello }' }, { accept: 'text/html' }), 406, 'BAD_REQUEST')
    await expectRefusal(
      post(app, { query: '{ hello }' }, { accept: 'application/json;q=0' }),
      406,
      'BAD_REQUEST',
    )
  })

  test('a body that is no request of GraphQL', async () => {
    const app = await start()
    for (const body of [
      {},
      { query: 1 },
      { query: '{ hello }', operationName: 1 },
      { query: '{ hello }', variables: [] },
      { query: '{ hello }', variables: 'x' },
      { query: '{ hello }', extensions: 1 },
    ]) {
      await expectRefusal(post(app, body), 422, 'BAD_REQUEST')
    }
    for (const body of ['', '{', '"text"', 'null', [{ query: '{ hello }' }]]) {
      await expectRefusal(post(app, body), 400, 'BAD_REQUEST')
    }
    const nulls = { query: '{ hello }', operationName: null, variables: null, extensions: null }
    expect((await post(app, nulls)).status).toBe(200)
  })

  test('a query that cannot be parsed, or asks for what is not there', async () => {
    const app = await start()
    await expectRefusal(post(app, { query: '{ hello' }), 400, 'BAD_REQUEST')
    await expectRefusal(post(app, { query: '{ nothing }' }), 422, 'BAD_REQUEST')
  })

  test('an unknown operation, none of several, and variables of the wrong type', async () => {
    const app = await start()
    const two = 'query A { hello } query B { hello }'
    await expectRefusal(post(app, { query: two }), 422, 'BAD_REQUEST')
    await expectRefusal(post(app, { query: two, operationName: 'C' }), 422, 'BAD_REQUEST')
    expect((await post(app, { query: two, operationName: 'B' })).status).toBe(200)
    const query = 'mutation ($n: String!) { rename(name: $n) }'
    await expectRefusal(post(app, { query, variables: { n: 7 } }), 422, 'BAD_REQUEST')
    await expectRefusal(post(app, { query }), 422, 'BAD_REQUEST')
  })

  test('a subscription is refused', async () => {
    await expectRefusal(post(await start(), { query: 'subscription { ticks }' }), 400, 'BAD_REQUEST')
  })
})

describe('errors', () => {
  test.each([
    [new HttpException('Bad', 400), 'BAD_REQUEST', 400],
    [new UnauthorizedException('Who?'), 'UNAUTHENTICATED', 401],
    [new ForbiddenException('No'), 'FORBIDDEN', 403],
    [new NotFoundException('Gone'), 'NOT_FOUND', 404],
    [new ConflictException('Twice'), 'CONFLICT', 409],
    [new UnprocessableEntityException('Odd'), 'UNPROCESSABLE', 422],
    [new TooManyRequestsException('Slow down'), 'TOO_MANY_REQUESTS', 429],
    [new HttpException('Teapot', 418), 'BAD_REQUEST', 418],
  ])("one of Hino's exceptions keeps its message: %s", async (error, code, status) => {
    thrown = error
    const { logger, written } = lines()
    const answer = await ask(await start({}, { logger }), '{ maybe hello }')
    expect(answer.status).toBe(200)
    expect(answer.body).toEqual({
      data: { maybe: null, hello: 'Hello you' },
      errors: [
        {
          message: error.message,
          path: ['maybe'],
          locations: [{ line: 1, column: 3 }],
          extensions: { code, status },
        },
      ],
    })
    expect(written).toEqual([])
  })

  test("the exception's own extensions, and its title without a message", async () => {
    const app = await start()
    thrown = new ConflictException({ detail: 'Taken', field: 'email' })
    expect((await ask(app, '{ maybe }')).body.errors![0]).toMatchObject({
      message: 'Taken',
      extensions: { field: 'email', code: 'CONFLICT', status: 409 },
    })
    thrown = new NotFoundException()
    expect((await ask(app, '{ maybe }')).body.errors![0]!.message).toBe('Not Found')
  })

  test('a field that is not nullable and fails: 200, and data is null', async () => {
    thrown = new NotFoundException('Nothing')
    const { status, body } = await ask(await start(), '{ sure }')
    expect(status).toBe(200)
    expect(body.data).toBeNull()
    expect(body.errors![0]!.extensions!.code).toBe('NOT_FOUND')
  })

  test.each([
    ['an error', new Error('postgres://shop:secret@db')],
    ['a value', 'the secret'],
    ['an exception of 500', new HttpException('the secret', 503)],
    // GraphQL takes an error with a list in `path` for one of its own, and passes it on as it is.
    ['an error with a path', Object.assign(new Error('the secret'), { path: ['a', 'secret'] })],
  ])('%s is logged once and hidden', async (_name, error) => {
    thrown = error
    const { logger, of } = lines()
    const { status, body } = await ask(await start({}, { logger }), 'query Try { maybe }')
    expect(status).toBe(200)
    expect(JSON.stringify(body)).not.toContain('secret')
    expect(body).toMatchObject({
      data: { maybe: null },
      errors: [{ message: 'Internal error', extensions: { code: 'INTERNAL' } }],
    })
    expect(of('error')).toHaveLength(1)
    expect(of('error')[0]!.fields).toMatchObject({ operation: 'Try', method: 'POST', path: '/graphql' })
  })

  test('the log names the type and the field, not the alias', async () => {
    thrown = new Error('no')
    const { logger, of } = lines()
    await ask(await start({}, { logger }), 'query { ...part } fragment part on Query { other: maybe }')
    expect(of('error')[0]!.fields).toMatchObject({ field: 'Query.maybe', operation: null })
  })

  test('a GraphQLError is a message for the client', async () => {
    thrown = new GraphQLError('For you', { extensions: { code: 'MINE', at: 3 } })
    const { logger, written } = lines()
    const { body } = await ask(await start({}, { logger }), '{ maybe }')
    expect(body.errors).toEqual([
      {
        message: 'For you',
        path: ['maybe'],
        locations: [{ line: 1, column: 3 }],
        extensions: { code: 'MINE', at: 3 },
      },
    ])
    expect(written).toEqual([])
  })

  /** A schema whose resolvers are its own, as a library makes it. */
  const withOwn = (values: Record<string, () => unknown>) =>
    new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: Object.fromEntries(
          Object.entries(values).map(([name, resolve]) => [name, { type: GraphQLInt, resolve }]),
        ),
      }),
    })

  test("GraphQL's own error about a value of a resolver is logged and hidden", async () => {
    @Injectable()
    class Wrong {
      count = () => 'the secret'
      list = () => 'the secret'
      colour = () => 'the secret'
      thing = () => ({ __typename: 'Secret' })
      row = () => ({ count: () => 'the secret' })
    }
    const text = `
      enum Colour { RED }
      type Row { count: Int }
      union Thing = Row
      type Query { count: Int, list: [Int], colour: Colour, thing: Thing, row: Row }
    `
    const fields = ['count', 'list', 'colour', 'thing { __typename }', 'row { count }']
    for (const field of fields) {
      const { logger, of } = lines()
      const app = await createApp({
        logger,
        plugins: [graphql({ schema: buildSchema(text), resolvers: [Wrong] })],
      })
      const { status, body } = await ask(app, `{ ${field} }`)
      expect(status).toBe(200)
      expect(JSON.stringify(body)).not.toMatch(/secret/i)
      expect(body.errors).toMatchObject([{ message: 'Internal error', extensions: { code: 'INTERNAL' } }])
      expect(of('error')).toHaveLength(1)
    }

    const { logger, of } = lines()
    const schema = withOwn({ count: () => 'the secret' })
    const { body } = await ask(await createApp({ logger, plugins: [graphql({ schema })] }), '{ count }')
    expect(body.errors).toMatchObject([{ message: 'Internal error' }])
    expect(of('error')).toHaveLength(1)
  })

  test('a GraphQLError of a resolver in the schema is for the client, however it comes', async () => {
    const forYou = () => new GraphQLError('For you')
    const schema = withOwn({
      thrown: () => {
        throw forYou()
      },
      rejected: async () => {
        throw forYou()
      },
      returned: () => forYou(),
      resolved: async () => forYou(),
    })
    const resolves = Object.values(schema.getQueryType()!.getFields()).map(({ resolve }) => resolve)
    const { logger, written } = lines()
    const app = await createApp({ logger, plugins: [graphql({ schema })] })
    const { body } = await ask(app, '{ thrown rejected returned resolved }')
    expect(body.errors!.map(({ message }) => message)).toEqual(Array(4).fill('For you'))
    expect(written).toEqual([])
    expect(Object.values(schema.getQueryType()!.getFields()).map(({ resolve }) => resolve)).toEqual(resolves)
  })

  test('and one of a row, or of an item of a list', async () => {
    @Injectable()
    class Rows {
      list = () => [1, Promise.reject(new GraphQLError('For you')), new GraphQLError('For you')]
      row = () => ({
        count: () => {
          throw new GraphQLError('For you')
        },
      })
    }
    const schema = buildSchema('type Row { count: Int } type Query { list: [Int], row: Row }')
    const app = await createApp({ logger: false, plugins: [graphql({ schema, resolvers: [Rows] })] })
    const { body } = await ask(app, '{ list row { count } }')
    expect(body.data).toEqual({ list: [1, null, null], row: { count: null } })
    expect(body.errors!.map(({ message }) => message)).toEqual(Array(3).fill('For you'))
  })

  test('the logger of the request writes the lines, when it is one of its own', async () => {
    const written: Array<{ message: string; fields: LogFields }> = []
    class Own extends Logger {
      constructor(readonly fields: LogFields = {}) {
        super()
      }
      debug() {}
      info() {}
      warn() {}
      error(message: string, fields?: LogFields) {
        written.push({ message, fields: { ...this.fields, ...fields } })
      }
      override child(fields: LogFields) {
        return new Own({ ...this.fields, ...fields })
      }
      override forRequest(c: Context) {
        return this.child({ trace: c.req.header('x-trace') })
      }
    }
    const app = await start({}, { logger: new Own() })
    await post(app, { query: '{ rows { bad } }' }, { 'x-trace': 'abc' })
    expect(written).toHaveLength(11)
    expect(written.every(({ fields }) => fields.trace === 'abc')).toBe(true)
    expect(written[0]!.fields.field).toBe('Row.bad')
  })

  test('what a scalar throws for a value of the client is hidden, and logged once', async () => {
    let failure: unknown = new Error('the secret')
    const fail = () => {
      throw failure
    }
    const Day = new GraphQLScalarType({ name: 'Day', parseValue: fail, parseLiteral: fail })
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: { on: { type: GraphQLString, args: { day: { type: Day } }, resolve: () => 'x' } },
      }),
    })
    const { logger, of } = lines()
    const app = await createApp({ logger, plugins: [graphql({ schema })] })
    const inVariable = () => ask(app, 'query ($d: Day) { on(day: $d) }', { d: 'x' })
    for (const answered of [await inVariable(), await ask(app, '{ on(day: "x") }')]) {
      expect(answered.status).toBe(422)
      expect(JSON.stringify(answered.body)).not.toContain('secret')
      expect(answered.body.errors![0]!.message).toContain('Day')
      expect(answered.body.errors![0]!.extensions).toEqual({ code: 'BAD_REQUEST' })
    }
    expect(of('warn')).toHaveLength(2)

    for (const meant of [new GraphQLError('A day, please'), new HttpException('A day, please', 400)]) {
      failure = meant
      expect((await inVariable()).body.errors![0]!.message).toContain('A day, please')
    }
    expect(of('warn')).toHaveLength(2)
  })

  test('mapError of the app and of a plugin is asked', async () => {
    class Missing extends Error {}
    class Busy extends Error {}
    class Raw extends Error {}
    const app = await start(
      {},
      {
        mapError: (error) =>
          error instanceof Missing
            ? new NotFoundException('Mapped')
            : error instanceof Raw
              ? new Response('own', { status: 409 })
              : undefined,
        plugins: [
          {
            name: 'busy',
            mapError: (error) => (error instanceof Busy ? new ConflictException('Busy') : undefined),
          },
        ],
      },
    )
    const answered = async (error: Error) => {
      thrown = error
      const { message, extensions } = (await ask(app, '{ maybe }')).body.errors![0]!
      return { message, code: extensions!.code }
    }
    expect(await answered(new Missing())).toEqual({ message: 'Mapped', code: 'NOT_FOUND' })
    expect(await answered(new Busy())).toEqual({ message: 'Busy', code: 'CONFLICT' })
    expect(await answered(new Raw())).toEqual({ message: 'Conflict', code: 'CONFLICT' })
  })

  test('a thousand rows that fail are ten lines and a count', async () => {
    const { logger, of } = lines()
    const { body } = await ask(await start({}, { logger }), '{ rows { bad } }')
    expect(body.errors).toHaveLength(1000)
    expect(body.errors![999]).toMatchObject({ message: 'Internal error', path: ['rows', 999, 'bad'] })
    expect(of('error')).toHaveLength(11)
    expect(of('error')[0]!.fields.field).toBe('Row.bad')
    expect(of('error')[10]).toMatchObject({ message: 'More GraphQL fields failed', fields: { more: 990 } })
  })

  test('a refused query is no error in the log, and nothing goes to the console', async () => {
    const consoles = (['log', 'warn', 'error'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    )
    try {
      const { logger, written } = lines()
      const app = await start({}, { logger })
      for (const query of ['{', '{ nothing }', 'subscription { ticks }', 'query ($a: Int!) { hello }']) {
        expect((await ask(app, query)).status).toBeGreaterThanOrEqual(400)
      }
      expect(written).toEqual([])
      for (const spy of consoles) expect(spy).not.toHaveBeenCalled()
    } finally {
      for (const spy of consoles) spy.mockRestore()
    }
  })

  test('an error of the endpoint itself is a 500 that says nothing', async () => {
    const { logger, of } = lines()
    const broken: ValidationRule = () => {
      throw new Error('the secret')
    }
    const app = await start({ validationRules: [broken] }, { logger })
    const { status, body } = await ask(app, '{ hello }')
    expect(status).toBe(500)
    expect(body).toEqual({ errors: [{ message: 'Internal error', extensions: { code: 'INTERNAL' } }] })
    expect(of('error').map(({ message }) => message)).toEqual(['The GraphQL endpoint failed'])
  })
})

describe('limits', () => {
  const nested = (depth: number) =>
    `query Deep { row ${'{ next '.repeat(depth - 2)}{ name }${' }'.repeat(depth - 2)} }`

  test('the depth: 8 unless the option says otherwise', async () => {
    const { logger, written } = lines()
    const app = await start({}, { logger })
    expect((await ask(app, nested(8))).status).toBe(200)
    expect(written).toEqual([])
    const { status, body } = await ask(app, nested(9))
    expect(status).toBe(422)
    expect(body.errors).toMatchObject([
      { message: 'The query is 9 fields deep, and 8 is the most', extensions: { code: 'TOO_DEEP' } },
    ])
    expect(written).toEqual([
      {
        level: 'warn',
        message: 'A GraphQL query was refused',
        fields: { code: 'TOO_DEEP', operation: 'Deep' },
      },
    ])

    expect((await ask(await start({ maxDepth: 3 }), nested(4))).status).toBe(422)
    expect((await ask(await start({ maxDepth: false }), nested(40))).status).toBe(200)
  })

  test('the depth is counted through fragments, each of them once', async () => {
    const app = await start({ maxDepth: 4 })
    const deep = `{ row { ...a } }
      fragment a on Row { next { ...b } }
      fragment b on Row { next { ... on Row { next { name } } } }`
    await expectRefusal(post(app, { query: deep }), 422, 'TOO_DEEP')

    // Each spreads the next one twice: counted one by one these are 2^60 fields.
    const fragments = Array.from(
      { length: 60 },
      (_, i) => `fragment f${i} on Row { a${i}: next { ...f${i + 1} } b${i}: next { ...f${i + 1} } }`,
    )
    const query = `{ row { ...f0 } } ${fragments.join(' ')} fragment f60 on Row { name }`
    const schema = buildSchema(TEXT)
    expect(validate(schema, parse(query), [depthLimit(10)]).map(({ message }) => message)).toEqual([
      'The query is 62 fields deep, and 10 is the most',
    ])
    const circle = '{ row { ...a } } fragment a on Row { next { ...a } }'
    expect(validate(schema, parse(circle), [depthLimit(10)])).toEqual([])
    await expectRefusal(post(app, { query: circle }), 422, 'BAD_REQUEST')
  })

  test('the number of fields of Query or Mutation, each alias counted', async () => {
    const { logger, of } = lines()
    const app = await start({}, { logger })
    const aliases = (n: number) => Array.from({ length: n }, (_, i) => `a${i}: rename(name: "x")`).join(' ')
    expect((await ask(app, `mutation { ${aliases(10)} __typename }`)).status).toBe(200)
    await expectRefusal(post(app, { query: `mutation Try { ${aliases(11)} }` }), 422, 'TOO_MANY_FIELDS')
    const spread = `mutation Try { ...f ...f } fragment f on Mutation { ... on Mutation { ${aliases(11)} } }`
    await expectRefusal(post(app, { query: spread }), 422, 'TOO_MANY_FIELDS')
    expect(of('warn').map(({ fields }) => fields)).toEqual(
      Array(2).fill({ code: 'TOO_MANY_FIELDS', operation: 'Try' }),
    )
    // The same name twice runs once.
    expect((await ask(app, `{ ${'hello '.repeat(20)} }`)).status).toBe(200)

    const two = await start({ maxRootFields: 2 })
    expect((await ask(two, `mutation { ${aliases(3)} }`)).status).toBe(422)
    const any = await start({ maxRootFields: false })
    expect((await ask(any, `mutation { ${aliases(50)} }`)).status).toBe(200)
  })

  test('the number of tokens', async () => {
    const { logger, of } = lines()
    const app = await start({ maxRootFields: false }, { logger })
    const many = `{ ${Array.from({ length: 1000 }, (_, i) => `a${i}: hello`).join(' ')} }`
    await expectRefusal(post(app, { query: many }), 400, 'TOO_LARGE')
    expect(of('warn')).toHaveLength(1)
    expect((await ask(await start({ maxRootFields: false, maxTokens: 5000 }), many)).status).toBe(200)
    expect((await ask(await start({ maxRootFields: false, maxTokens: false }), many)).status).toBe(200)
    // A text of the caller's in the message does not make it that refusal.
    const query = '{ hello "Document contains more that 1 tokens." }'
    await expectRefusal(post(app, { query }), 400, 'BAD_REQUEST')
  })

  test('the schema cannot be read, nor guessed, unless the option says so', async () => {
    const { logger, of } = lines()
    const closed = await start({}, { logger })
    await expectRefusal(post(closed, { query: getIntrospectionQuery() }), 422, 'INTROSPECTION')
    await expectRefusal(post(closed, { query: '{ __type(name: "Row") { name } }' }), 422, 'INTROSPECTION')
    expect(of('warn').map(({ fields }) => fields)).toEqual([
      { code: 'INTROSPECTION', operation: 'IntrospectionQuery' },
      { code: 'INTROSPECTION', operation: null },
    ])
    expect((await ask(closed, '{ __typename }')).body).toEqual({ data: { __typename: 'Query' } })
    expect(JSON.stringify((await ask(closed, '{ secretFeild }')).body)).not.toContain('secretField')

    // Deeper than `maxDepth`, which does not count it.
    const open = await start({ introspection: true, maxDepth: 2 })
    const { status, body } = await ask(open, getIntrospectionQuery())
    expect(status).toBe(200)
    expect(body.errors).toBeUndefined()
    expect(JSON.stringify((await ask(open, '{ secretFeild }')).body)).toContain('secretField')
  })

  test("the application's own rules, with a code of their own", async () => {
    const noHello: ValidationRule = (context) => ({
      Field(node) {
        if (node.name.value !== 'hello') return
        context.reportError(new GraphQLError('Not that', { nodes: node, extensions: { code: 'MINE' } }))
      },
    })
    const app = await start({ validationRules: [noHello] })
    await expectRefusal(post(app, { query: '{ hello }' }), 422, 'MINE')
    expect((await ask(app, '{ row { name } }')).status).toBe(200)
  })

  test('a query that passed is not validated again while it is kept', async () => {
    const counting = () => {
      const rule = vi.fn<ValidationRule>(() => ({}))
      return { rule, asked: () => rule.mock.calls.length }
    }
    const two = counting()
    const app = await start({ cache: 2, validationRules: [two.rule] })
    const [a, b, c] = ['{ a: hello }', '{ b: hello }', '{ c: hello }'] as const
    for (const query of [a, b, a, b]) await ask(app, query)
    expect(two.asked()).toBe(2)
    // `a` was asked for after `b`, so `c` takes the place of `b`.
    for (const query of [a, c, a]) await ask(app, query)
    expect(two.asked()).toBe(3)
    await ask(app, b)
    expect(two.asked()).toBe(4)

    const none = counting()
    const uncached = await start({ cache: false, validationRules: [none.rule] })
    for (const query of [a, a]) await ask(uncached, query)
    expect(none.asked()).toBe(2)

    // A long text is not kept.
    const long = counting()
    const keeping = await start({ validationRules: [long.rule] })
    for (const size of [8000, 8000, 9000, 9000]) await ask(keeping, `{ hello } #${'x'.repeat(size)}`)
    expect(long.asked()).toBe(3)

    // The variables are no part of what is kept.
    const query = 'query ($n: String) { hello(name: $n) }'
    expect((await ask(app, query, { n: 'Ada' })).body.data).toEqual({ hello: 'Hello Ada' })
    expect((await ask(app, query, { n: 'Bob' })).body.data).toEqual({ hello: 'Hello Bob' })
  })

  test('a limit that is no number stops the boot', () => {
    const schema = buildSchema(TEXT)
    for (const wrong of [
      { maxDepth: Number.NaN },
      { maxDepth: 0 },
      { maxTokens: 1.5 },
      { maxRootFields: 0 },
      { cache: -1 },
      { bodyLimit: Number.NaN },
    ]) {
      expect(() => graphql({ schema, ...wrong })).toThrow(Object.keys(wrong)[0]!)
    }
  })

  test('the rate limit covers the endpoint', async () => {
    const app = await start({}, { plugins: [rateLimit({ limit: 1, window: 60_000, key: () => 'ada' })] })
    expect((await ask(app, '{ hello }')).status).toBe(200)
    const second = await post(app, { query: '{ hello }' })
    expect(second.status).toBe(429)
    expect(second.headers.get('content-type')).toContain('application/problem+json')
  })
})

describe('access', () => {
  @Injectable()
  class Refuses {
    canActivate() {
      return false
    }
  }

  test('the guards of the app and of the endpoint answer with a problem document', async () => {
    for (const app of [await start({}, { guards: [Refuses] }), await start({ guards: [Refuses] })]) {
      const response = await post(app, { query: '{ hello }' })
      expect(response.status).toBe(403)
      expect(response.headers.get('content-type')).toContain('application/problem+json')
    }
    const open = await start({ public: true }, { guards: [Refuses], requireGuards: true })
    expect((await ask(open, '{ hello }')).status).toBe(200)
  })

  test('requireGuards stops the boot for an endpoint without a guard', async () => {
    await expect(start({}, { requireGuards: true })).rejects.toThrow('/graphql')
  })
})

describe('the boot', () => {
  const boots = (text: string, ...resolvers: NonNullable<GraphqlOptions['resolvers']>) =>
    createApp({ logger: false, plugins: [graphql({ schema: buildSchema(text), resolvers })] })

  test('the schema is not changed', async () => {
    const schema = buildSchema(TEXT)
    const resolvesOf = () =>
      Object.values(schema.getTypeMap())
        .filter(isObjectType)
        .flatMap((type) =>
          Object.values(type.getFields()).map((field) => [type.name, field.name, field.resolve]),
        )
    const before = resolvesOf()
    const app = await start({ schema })
    await ask(app, '{ hello }')
    expect(resolvesOf()).toEqual(before)
    // So two apps can have the same one.
    expect((await ask(await start({ schema }), '{ hello }')).status).toBe(200)
  })

  test('a copied schema picks the type that the given one picks, and keeps its order', async () => {
    const thing = new GraphQLInterfaceType({ name: 'Thing', fields: { name: { type: GraphQLString } } })
    const member = (name: string, isTypeOf: (value: { stripes?: boolean }) => boolean) =>
      new GraphQLObjectType({
        name,
        interfaces: [thing],
        fields: { name: { type: GraphQLString } },
        isTypeOf,
      })
    // Both say yes to a zebra, so the one that the schema lists first is its type.
    const zebra = member('Zebra', (value) => Boolean(value.stripes))
    const anything = member('Anything', () => true)
    const either = new GraphQLUnionType({ name: 'Either', types: [zebra, anything] })
    const value = { name: 'z', stripes: true }
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: {
          zed: { type: either, resolve: () => value },
          thing: { type: new GraphQLNonNull(thing), resolve: () => value },
          all: { type: new GraphQLList(either), resolve: () => [value] },
        },
      }),
      types: [zebra, anything],
    })
    const app = await start({ schema, resolvers: [], introspection: true })
    const types = await post(app, {
      query: '{ zed { __typename } thing { __typename } all { __typename } }',
    })
    const is = { __typename: 'Zebra' }
    expect(await types.json()).toEqual({ data: { zed: is, thing: is, all: [is] } })
    const order = await post(app, { query: '{ __schema { queryType { fields { name } } } }' })
    expect(await order.json()).toEqual({
      data: { __schema: { queryType: { fields: [{ name: 'zed' }, { name: 'thing' }, { name: 'all' }] } } },
    })
  })

  test('what a scalar throws for a value deep in a variable is not told to the client', async () => {
    const code = new GraphQLScalarType({
      name: 'Code',
      parseValue: () => {
        throw new Error('secret of the server')
      },
    })
    const inner = new GraphQLInputObjectType({ name: 'Inner', fields: { code: { type: code } } })
    const outer = new GraphQLInputObjectType({ name: 'Outer', fields: { inner: { type: inner } } })
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: { find: { type: GraphQLString, args: { by: { type: outer } }, resolve: () => 'x' } },
      }),
    })
    const app = await start({ schema, resolvers: [] })
    const response = await post(app, {
      query: 'query ($by: Outer) { find(by: $by) }',
      variables: { by: { inner: { code: '1' } } },
    })
    expect(response.status).toBe(422)
    expect(await response.text()).not.toContain('secret of the server')
  })

  test('the version of graphql', () => {
    for (const version of [
      { major: 16, minor: 15 },
      { major: 16, minor: 20 },
    ]) {
      expect(() => assertVersion(version)).not.toThrow()
    }
    for (const version of [
      { major: 16, minor: 14 },
      { major: 15, minor: 30 },
      { major: 17, minor: 15 },
    ]) {
      expect(() => assertVersion(version)).toThrow(`graphql ${version.major}.${version.minor} is installed`)
    }
    // The message and the peer dependency must not disagree.
    const { peerDependencies } = JSON.parse(readFileSync('package.json', 'utf8'))
    const [, major, minor] = /^\^(\d+)\.(\d+)\./.exec(peerDependencies.graphql)!.map(Number)
    expect(() => assertVersion({ major: major!, minor: minor! })).not.toThrow()
    expect(() => assertVersion({ major: major!, minor: minor! - 1 })).toThrow()
  })

  test('two endpoints of one app', async () => {
    @Injectable()
    class Admin {
      who = () => 'admin'
    }
    const app = await start(
      {},
      {
        plugins: [
          graphql({ path: 'admin', schema: buildSchema('type Query { who: String }'), resolvers: [Admin] }),
        ],
      },
    )
    expect(app.mounts().map(({ path }) => path)).toEqual(['/graphql', '/admin'])
  })

  test('a schema with resolvers of its own needs no class', async () => {
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Root',
        fields: { own: { type: GraphQLString, resolve: () => 'own' } },
      }),
    })
    const app = await createApp({ logger: false, plugins: [graphql({ schema })] })
    expect((await ask(app, '{ own }')).body).toEqual({ data: { own: 'own' } })

    @Injectable()
    class Second {
      own = () => 'second'
    }
    await expect(
      createApp({ logger: false, plugins: [graphql({ schema, resolvers: [Second] })] }),
    ).rejects.toThrow('Root.own has a resolver of its own')
  })

  test('a field that nobody answers', async () => {
    @Injectable()
    class Some {
      a = () => 'a'
    }
    await expect(boots('type Query { a: String, b: String, toString: String }', Some)).rejects.toThrow(
      /nothing answers these fields[\s\S]*Query\.b\n\s*Query\.toString/,
    )
    await expect(boots('type Query { a: String } type Subscription { ticks: String }', Some)).rejects.toThrow(
      'Subscription.ticks',
    )
  })

  test('a field that two classes answer, and a method that may answer two fields', async () => {
    @Injectable()
    class One {
      a = () => 'one'
    }
    @Injectable()
    class Two {
      a = () => 'two'
    }
    await expect(boots('type Query { a: String }', One, Two)).rejects.toThrow(
      'One.a and Two.a both answer Query.a',
    )
    await expect(boots('type Query { a: String } type Mutation { a: String }', One)).rejects.toThrow(
      'may answer Query.a or Mutation.a',
    )
  })

  test('a class that is no singleton, or is not injectable', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class Each {
      a = () => 'a'
    }
    await expect(boots('type Query { a: String }', Each)).rejects.toThrow(/Each is in `resolvers`.*request/)
    class Plain {
      a = () => 'a'
    }
    await expect(boots('type Query { a: String }', Plain)).rejects.toThrow('no provider for Plain')
  })

  test('a request-scoped service is reached through the app', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {
      count = 0
    }
    @Injectable()
    class Counting {
      private app = inject(App)
      a = (_: unknown, c: Context) => String(++this.app.resolve(PerRequest, c).count)
      b = this.a
    }
    const app = await boots('type Query { a: String, b: String }', Counting)
    for (let i = 0; i < 2; i++) {
      expect((await ask(app, '{ a b }')).body).toEqual({ data: { a: '1', b: '2' } })
    }
  })

  test('something that is no schema, one of another copy, and one that is not valid', async () => {
    const withSchema = (schema: unknown) =>
      createApp({ logger: false, plugins: [graphql({ schema: schema as GraphQLSchema })] })
    await expect(withSchema(TEXT)).rejects.toThrow('is not a GraphQLSchema')
    await expect(withSchema({ [Symbol.toStringTag]: 'GraphQLSchema' })).rejects.toThrow('pnpm why graphql')
    await expect(withSchema(new GraphQLSchema({}))).rejects.toThrow('Query root type must be provided')
  })
})
