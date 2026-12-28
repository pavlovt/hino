// Subscriptions over server-sent events, in the way of `graphql-sse`.
import {
  buildSchema,
  GraphQLError,
  GraphQLInt,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLString,
} from 'graphql'
import type { Context } from 'hono'
import { requestId } from 'hono/request-id'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { auth, definePermissions } from '../../src/auth/index.js'
import {
  createEvent,
  EventBus,
  type EventTransport,
  events,
  memoryTransport,
} from '../../src/events/index.js'
import {
  feed,
  type GraphqlOptions,
  graphql,
  Mutation,
  Query,
  ResolveField,
  Resolver,
  Subscription,
  type SubscriptionOptions,
  Subscriptions,
  signalOf,
} from '../../src/graphql/index.js'
import {
  App,
  type AppOptions,
  createApp,
  createContextKey,
  type GuardFunction,
  Injectable,
  inject,
  type LogFields,
  NotFoundException,
  type OnRequestEnd,
  Public,
  Scope,
  UnauthorizedException,
  UseGuards,
} from '../../src/index.js'
import { Loader } from '../../src/loader/index.js'
import { listen } from '../../src/node/index.js'

const TEXT = `
  type Row { id: Int, twice: Int, guarded: Int, name: String, bad: String }
  type Query { hello: String }
  type Mutation { say(text: String!): String }
  type Subscription {
    count(to: Int = 2): Int
    rows(to: Int = 2): Row
    live: String
    guarded: String
    open: String
    fails(how: String!): String
    none: String
  }
`

const User = createContextKey<string>('user')
/** The caller is in a header, or there is none. */
const known: GuardFunction = ({ c }) => {
  const user = c.req.header('x-user')
  if (user) User.set(c, user)
  return true
}
const caller = (c: Context) => c.req.header('x-user')

let ran: string[] = []
let calls: Array<readonly number[]> = []
let listeners = new Set<(text: string) => void>()
const say = (text: string) => {
  for (const push of [...listeners]) push(text)
}
beforeEach(() => {
  ran = []
  calls = []
  listeners = new Set()
})
afterEach(() => {
  vi.useRealTimers()
})

const note =
  (name: string, answer: boolean | Error = true): GuardFunction =>
  () => {
    ran.push(name)
    if (answer instanceof Error) throw answer
    return answer
  }

@Injectable({ scope: Scope.REQUEST })
class Held implements OnRequestEnd {
  onRequestEnd() {
    ran.push('request ended')
  }
}

@Injectable({ scope: Scope.REQUEST })
class Names extends Loader<number, string> {
  protected async load(ids: readonly number[]) {
    calls.push(ids)
    return new Map(ids.map((id) => [id, `name ${calls.length}`] as const))
  }
}

@Resolver()
class Live {
  private app = inject(App)

  @Query()
  hello() {
    return 'Hello'
  }

  @Mutation()
  say({ text }: { text: string }) {
    say(text)
    return text
  }

  @Subscription()
  async *count({ to }: { to: number }) {
    ran.push('count')
    for (let i = 1; i <= to; i++) yield i
  }

  @Subscription()
  async *rows({ to }: { to: number }) {
    for (let i = 1; i <= to; i++) yield { id: i }
  }

  @Subscription()
  async *live(_args: unknown, c: Context) {
    this.app.resolve(Held, c)
    const heard = feed<string>(c, (push) => {
      listeners.add(push)
      return () => listeners.delete(push)
    })
    try {
      yield 'ready'
      yield* heard
    } finally {
      ran.push('finally')
    }
  }

  @Subscription()
  @UseGuards(note('guard'))
  async *guarded() {
    yield 'one'
    yield 'two'
  }

  @Subscription()
  @Public()
  async *open() {
    yield 'open'
  }

  @Subscription()
  async *fails({ how }: { how: string }) {
    yield 'first'
    if (how === 'nothing') throw undefined
    if (how === 'missing') throw new NotFoundException('No such row')
    if (how === 'graphql') throw new GraphQLError('For you', { extensions: { code: 'MINE' } })
    throw new Error('the secret')
  }

  @Subscription()
  none() {
    return 'no iterable'
  }
}

@Resolver('Row')
class RowResolvers {
  private app = inject(App)

  @ResolveField()
  twice(row: { id: number }) {
    ran.push('twice')
    return row.id * 2
  }

  @ResolveField()
  @UseGuards(note('row guard'))
  guarded(row: { id: number }) {
    return row.id
  }

  @ResolveField()
  name(_row: unknown, _args: unknown, c: Context) {
    return this.app.resolve(Names, c).get(7)
  }

  @ResolveField()
  bad(row: { id: number }) {
    if (row.id === 1) throw new NotFoundException('Not this one')
    return 'good'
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
  return { logger, of: (level: string) => written.filter((line) => line.level === level) }
}

const plugin = (subscriptions: boolean | SubscriptionOptions = true, options: Partial<GraphqlOptions> = {}) =>
  graphql({
    schema: buildSchema(TEXT),
    resolvers: [Live, RowResolvers],
    public: true,
    subscriptions,
    ...options,
  })
const start = (
  subscriptions?: boolean | SubscriptionOptions,
  options?: Partial<GraphqlOptions>,
  appOptions: AppOptions = {},
) => createApp({ logger: false, ...appOptions, plugins: [plugin(subscriptions, options)] })

const EVENTS = 'text/event-stream'
type Body = { query: string; variables?: object; operationName?: string }
const ask = async (
  app: App,
  body: string | Body,
  headers: Record<string, string> = {},
  more: RequestInit = {},
) =>
  app.request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: EVENTS, ...headers },
    body: JSON.stringify(typeof body === 'string' ? { query: body } : body),
    ...more,
  })

const next = (result: object) => `event: next\ndata: ${JSON.stringify(result)}\n\n`
const COMPLETE = 'event: complete\ndata:\n\n'

/** The results in the text of a stream, and how it ended. */
function read(text: string) {
  expect(text).not.toContain('event: error')
  const blocks = text.split('\n\n').filter((block) => block.startsWith('event: next'))
  return {
    results: blocks.map((block) => JSON.parse(block.split('\ndata: ')[1]!)),
    complete: text.endsWith(COMPLETE),
  }
}
const results = async (response: Response | Promise<Response>) => read(await (await response).text())

/** Reads an open stream piece by piece. */
function reader(response: Response) {
  const body = response.body!.getReader()
  const decoder = new TextDecoder()
  const one = async () => {
    const { done, value } = await body.read()
    return done ? undefined : decoder.decode(value)
  }
  return {
    one,
    async rest() {
      let text = ''
      for (let piece = await one(); piece !== undefined; piece = await one()) text += piece
      return text
    },
    cancel: () => body.cancel(),
  }
}
/** Opens `live` and reads the comment and its first event. */
async function open(app: App, headers?: Record<string, string>, more?: RequestInit) {
  const response = await ask(app, 'subscription Live { live }', headers, more)
  expect(response.status).toBe(200)
  const stream = reader(response)
  expect(await stream.one()).toBe(':\n\n')
  expect(await stream.one()).toBe(next({ data: { live: 'ready' } }))
  return stream
}

describe('the stream', () => {
  test('is a comment, the events and `complete`, byte for byte', async () => {
    const response = await ask(await start(), 'subscription { count }')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(EVENTS)
    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(await response.text()).toBe(
      ':\n\n' +
        'event: next\ndata: {"data":{"count":1}}\n\n' +
        'event: next\ndata: {"data":{"count":2}}\n\n' +
        'event: complete\ndata:\n\n',
    )
  })

  test('takes variables, `operationName`, a fragment and an alias', async () => {
    const query = `
      query Other { hello }
      subscription Counts($to: Int!) { ...f }
      fragment f on Subscription { n: count(to: $to) }`
    const body = { query, variables: { to: 1 }, operationName: 'Counts' }
    expect(await results(ask(await start(), body))).toEqual({ results: [{ data: { n: 1 } }], complete: true })
  })

  test('comes from a class without @Resolver() too', async () => {
    @Injectable()
    class Plain {
      hello = () => 'Hello'
      ticks = async function* () {
        yield 'tick'
      }
    }
    const schema = buildSchema('type Query { hello: String } type Subscription { ticks: String }')
    const app = await start(true, { schema, resolvers: [Plain] })
    expect((await results(ask(app, 'subscription { ticks }'))).results).toEqual([{ data: { ticks: 'tick' } }])
  })

  test('comes from `subscribe` of the schema, and a `resolve` there gets what was yielded', async () => {
    @Resolver()
    class Shouts {
      @Subscription()
      async *loud() {
        yield 'hey'
      }
    }
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: { a: { type: GraphQLString, resolve: () => 'a' } },
      }),
      subscription: new GraphQLObjectType({
        name: 'Subscription',
        fields: {
          loud: { type: GraphQLString, resolve: (source) => `${source}!` },
          // GraphQL's own way: the event is the root, and the field is read from it.
          own: {
            type: GraphQLInt,
            subscribe: async function* () {
              yield { own: 1 }
            },
          },
          refuses: {
            type: GraphQLInt,
            subscribe() {
              throw new GraphQLError('Not now')
            },
          },
        },
      }),
    })
    const app = await start({ maxPerCaller: 1 }, { schema, resolvers: [Shouts] })
    expect((await results(ask(app, 'subscription { loud }'))).results).toEqual([{ data: { loud: 'hey!' } }])
    expect((await results(ask(app, 'subscription { own }'))).results).toEqual([{ data: { own: 1 } }])
    const refused = await results(ask(app, 'subscription { refuses }'))
    expect(refused.results).toMatchObject([
      { data: null, errors: [{ message: 'Not now', path: ['refuses'] }] },
    ])
  })

  test('runs the fields of the object for each event', async () => {
    const { results: got } = await results(ask(await start(), 'subscription { rows { id twice } }'))
    expect(got).toEqual([{ data: { rows: { id: 1, twice: 2 } } }, { data: { rows: { id: 2, twice: 4 } } }])
    expect(ran).toEqual(['twice', 'twice'])
  })

  test('a loader reads again for the next event, and once for each', async () => {
    const query = 'subscription { rows { name again: name } }'
    const { results: got } = await results(ask(await start(), query))
    expect(got).toEqual([
      { data: { rows: { name: 'name 1', again: 'name 1' } } },
      { data: { rows: { name: 'name 2', again: 'name 2' } } },
    ])
    expect(calls).toEqual([[7], [7]])
  })
})

describe('which answer a client gets', () => {
  const both = `${EVENTS}, application/json`

  test('a query or a mutation', async () => {
    const app = await start()
    const answer = { data: { hello: 'Hello' } }
    const alone = await ask(app, '{ hello }')
    expect([alone.status, alone.headers.get('content-type')]).toEqual([200, EVENTS])
    expect(alone.headers.get('cache-control')).toBe('no-cache')
    expect(await alone.text()).toBe(next(answer) + COMPLETE)
    expect(await (await ask(app, 'mutation { say(text: "x") }')).text()).toBe(
      next({ data: { say: 'x' } }) + COMPLETE,
    )
    for (const accept of [both, 'application/json', '*/*', '']) {
      const response = await ask(app, '{ hello }', { accept })
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(await response.json()).toEqual(answer)
    }
  })

  test('a subscription', async () => {
    const app = await start()
    for (const accept of [EVENTS, both]) {
      const response = await ask(app, 'subscription { count }', { accept })
      expect(response.headers.get('content-type')).toBe(EVENTS)
      expect((await results(response)).complete).toBe(true)
    }
    for (const accept of ['application/json', 'application/graphql-response+json', '*/*', '']) {
      const response = await ask(app, 'subscription { count }', { accept })
      expect(response.status).toBe(406)
      expect(await response.json()).toMatchObject({
        errors: [{ message: 'The answer to a subscription is text/event-stream' }],
      })
    }
  })

  test('with `subscriptions` off, as before', async () => {
    const app = await start(false)
    expect((await ask(app, '{ hello }')).status).toBe(406)
    for (const accept of [both, 'application/json']) {
      expect((await ask(app, 'subscription { count }', { accept })).status).toBe(400)
    }
  })

  test('a refusal is an event for a client of streams alone, and JSON with its status for another', async () => {
    const app = await start(true, { maxDepth: 1, maxTokens: 20, cost: { max: 1 } })
    for (const [query, status, code] of [
      ['{', 400, 'BAD_REQUEST'],
      ['{ nothing }', 422, 'BAD_REQUEST'],
      ['subscription ($a: Int!) { count(to: $a) }', 422, 'BAD_REQUEST'],
      ['subscription { rows { id } }', 422, 'TOO_DEEP'],
      ['{ a: hello b: hello }', 422, 'COST'],
      ['subscription { count(to: 1) @include(if: true) @skip(if: false) }  # x { a b }', 400, 'TOO_LARGE'],
    ] as const) {
      const longer = code === 'TOO_LARGE' ? `${query}\n query { ${'hello '.repeat(20)} }` : query
      const event = await ask(app, longer)
      expect([event.status, event.headers.get('content-type')]).toEqual([200, EVENTS])
      const { results: got, complete } = read(await event.text())
      expect(complete).toBe(true)
      expect(got).toEqual([
        { errors: [expect.objectContaining({ extensions: expect.objectContaining({ code }) })] },
      ])
      const json = await ask(app, longer, { accept: both })
      expect(json.status).toBe(status)
      expect(await json.json()).toEqual(got[0])
    }
    expect(ran).toEqual([])
    const noJson = await ask(app, '', {}, { body: '{' })
    expect([noJson.status, read(await noJson.text()).results[0].errors[0].message]).toEqual([
      200,
      'The body is not JSON',
    ])
  })

  test('what is not about the query keeps its status', async () => {
    const no = [note('no', new UnauthorizedException('Sign in'))]
    const schema = buildSchema('type Query { a: String } type Subscription { count: Int }')
    @Injectable()
    class Plain {
      a = () => 'a'
      count = async function* () {}
    }
    const closed = await start(true, { public: false, guards: no, schema, resolvers: [Plain] })
    expect((await ask(closed, 'subscription { count }')).status).toBe(401)
    const app = await start(true, { bodyLimit: 60 })
    expect((await ask(app, `{ hello } # ${'x'.repeat(100)}`)).status).toBe(413)
    expect((await ask(app, '{ hello }', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await app.request('/graphql', { headers: { accept: EVENTS } })).status).toBe(405)
  })

  test('a root field that a directive leaves out is the mistake of the client', async () => {
    const { logger, of } = lines()
    const app = await start(true, {}, { logger })
    for (const query of [
      'subscription { count @skip(if: true) }',
      'subscription { ...f } fragment f on Subscription { ... @include(if: false) { count } }',
    ]) {
      const { results: got } = await results(ask(app, query))
      expect(got).toMatchObject([{ errors: [{ extensions: { code: 'BAD_REQUEST' } }] }])
    }
    expect(of('error')).toEqual([])
  })

  test('a field over the limits never calls the method', async () => {
    const app = await start(true, { maxRootFields: 1, maxTokens: 12, maxDepth: 1 })
    for (const query of [
      'subscription { a: count b: count }',
      'subscription { count(to: 1) } query { hello hello hello hello }',
      'subscription { rows { id } }',
    ]) {
      expect((await results(ask(app, query))).results[0].errors).toBeDefined()
    }
    expect(ran).toEqual([])
  })
})

describe('guards', () => {
  test('those of the field run once, and not for each event', async () => {
    const app = await start(true, { fieldGuards: [note('all')] })
    expect((await results(ask(app, 'subscription { guarded }'))).results).toHaveLength(2)
    expect(ran).toEqual(['all', 'guard'])
  })

  test('`fieldGuards` are not for a @Public() subscription', async () => {
    const app = await start(true, { fieldGuards: [note('all', false)] })
    expect((await results(ask(app, 'subscription { open }'))).results).toEqual([{ data: { open: 'open' } }])
    expect(ran).toEqual([])
  })

  test('a refusal is a result without a stream, and holds no place', async () => {
    for (const [answer, code] of [
      [false, 'FORBIDDEN'],
      [new UnauthorizedException('Sign in'), 'UNAUTHENTICATED'],
    ] as const) {
      ran = []
      const app = await start({ max: 1 }, { fieldGuards: [note('all', answer)] })
      const refused = { data: null, errors: [{ path: ['count'], extensions: { code } }] }
      for (let i = 0; i < 3; i++) {
        const response = await ask(app, 'subscription { count }')
        expect(response.status).toBe(200)
        const text = await response.text()
        expect(text.startsWith(':')).toBe(false)
        expect(read(text)).toMatchObject({ results: [refused], complete: true })
      }
      const json = await ask(app, 'subscription { count }', { accept: `${EVENTS}, application/json` })
      expect([json.status, await json.json()]).toMatchObject([200, refused])
      expect(ran).toEqual(['all', 'all', 'all', 'all'])
    }
  })

  test('one of a @ResolveField() runs once for the stream', async () => {
    const { results: got } = await results(ask(await start(), 'subscription { rows(to: 3) { guarded } }'))
    expect(got.map(({ data }) => data.rows.guarded)).toEqual([1, 2, 3])
    expect(ran).toEqual(['row guard'])
  })

  test('the rule of a permission is not asked again for an event', async () => {
    const { Permission, decide } = definePermissions<{ row: { actions: 'read' } }>()
    let rules = 0
    @Resolver('Row')
    class Guarded {
      @ResolveField()
      @Permission('row', 'read')
      guarded(row: { id: number }) {
        return row.id
      }
      @ResolveField()
      @Permission('row', 'read')
      twice(row: { id: number }) {
        return row.id * 2
      }
      @ResolveField()
      name() {}
      @ResolveField()
      bad() {}
    }
    const signIn = auth<{ id: string }>({
      authenticator: () => ({ authenticate: () => ({ id: 'ada' }) }),
      permissions: () => () => {
        rules++
        return decide(() => true)
      },
    })
    const app = await createApp({
      logger: false,
      plugins: [plugin(true, { resolvers: [Live, Guarded] }), signIn],
    })
    const { results: got } = await results(ask(app, 'subscription { rows(to: 3) { guarded twice } }'))
    expect(got.map(({ data }) => data.rows.twice)).toEqual([2, 4, 6])
    // Once for each of the two guards: while a stream is open, an answer is not shared. And not three times that.
    expect(rules).toBe(2)
  })

  test('neither is asked again for an event, though the loaders forget their rows', async () => {
    const app = await start(true, { fieldGuards: [note('all')] })
    const { results: got } = await results(ask(app, 'subscription { rows(to: 3) { guarded name } }'))
    expect(got.map(({ data }) => data.rows)).toEqual([
      { guarded: 1, name: 'name 1' },
      { guarded: 2, name: 'name 2' },
      { guarded: 3, name: 'name 3' },
    ])
    expect(ran).toEqual(['all', 'row guard'])
  })
})

describe('errors', () => {
  test('of a field in one event leave the next one alone', async () => {
    const { results: got, complete } = await results(ask(await start(), 'subscription { rows { bad } }'))
    expect(got).toMatchObject([
      { data: { rows: { bad: null } }, errors: [{ message: 'Not this one', path: ['rows', 'bad'] }] },
      { data: { rows: { bad: 'good' } } },
    ])
    expect(got[1].errors).toBeUndefined()
    expect(complete).toBe(true)
  })

  test.each([
    ['error', 'Internal error', 'INTERNAL', 1],
    ['nothing', 'Internal error', 'INTERNAL', 1],
    ['missing', 'No such row', 'NOT_FOUND', 0],
    ['graphql', 'For you', 'MINE', 0],
  ])('of the source end the stream with a result: %s', async (how, message, code, logged) => {
    const { logger, of } = lines()
    const app = await start(true, {}, { logger })
    const body = { query: 'subscription Fails($how: String!) { fails(how: $how) }', variables: { how } }
    const text = await (await ask(app, body)).text()
    expect(text).not.toContain('secret')
    const { results: got, complete } = read(text)
    expect(got).toEqual([
      { data: { fails: 'first' } },
      {
        data: null,
        errors: [expect.objectContaining({ message, extensions: expect.objectContaining({ code }) })],
      },
    ])
    expect(complete).toBe(true)
    expect(of('error')).toHaveLength(logged)
  })

  test('`null` in a variable for an argument that needs a value is the mistake of the client', async () => {
    let called = false
    @Injectable()
    class Plain {
      q = () => {
        called = true
      }
      f = async function* () {
        called = true
        yield 'x'
      }
    }
    const { logger, of } = lines()
    const schema = buildSchema('type Query { q(id: ID!): String } type Subscription { f(id: ID!): String }')
    const app = await start(true, { schema, resolvers: [Plain] }, { logger })
    for (const [type, field, data] of [
      ['subscription', 'f', null],
      ['query', 'q', { q: null }],
    ] as const) {
      const query = `${type} ($id: ID = "1") { ${field}(id: $id) }`
      const { results: got } = await results(ask(app, { query, variables: { id: null } }))
      expect(got).toEqual([
        {
          data,
          errors: [
            {
              message: expect.stringContaining('must not be null'),
              locations: [expect.anything()],
              path: [field],
              extensions: { code: 'BAD_REQUEST' },
            },
          ],
        },
      ])
    }
    expect(called).toBe(false)
    expect(of('error')).toEqual([])
  })

  test('a method that gives no async iterable is a 500 with one line in the log', async () => {
    const { logger, of } = lines()
    const app = await start({ max: 1 }, {}, { logger })
    const response = await ask(app, 'subscription { none }')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      errors: [{ message: 'Internal error', extensions: { code: 'INTERNAL' } }],
    })
    expect(of('error').map(({ message }) => message)).toEqual(['The GraphQL endpoint failed'])
    expect((await ask(app, 'subscription { count }')).status).toBe(200)
  })

  test('a value that JSON cannot say ends the stream with a result', async () => {
    const Big = new GraphQLScalarType({ name: 'Big', serialize: () => 1n })
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({ name: 'Query', fields: { a: { type: Big, resolve: () => 1 } } }),
      subscription: new GraphQLObjectType({
        name: 'Subscription',
        fields: {
          big: {
            type: Big,
            subscribe: async function* () {
              yield 1
            },
            resolve: () => 1,
          },
        },
      }),
    })
    const app = await start(true, { schema, resolvers: [] })
    expect(await results(ask(app, 'subscription { big }'))).toMatchObject({
      results: [{ data: null, errors: [{ extensions: { code: 'INTERNAL' } }] }],
      complete: true,
    })
  })
})

/** What is the same however a stream ended: all is given back, once. */
async function expectFree(app: App) {
  await vi.waitFor(() => expect(ran).toEqual(['finally', 'request ended']))
  expect(listeners.size).toBe(0)
  const again = await ask(app, 'subscription { count }')
  expect(again.status).toBe(200)
  await again.text()
}

describe('the end', () => {
  test('the client leaves, by its signal or by closing the body', async () => {
    const app = await start({ max: 1, maxPerCaller: 1 })
    const controller = new AbortController()
    await open(app, {}, { signal: controller.signal })
    controller.abort()
    await expectFree(app)
    ran = []
    await (await open(app)).cancel()
    await expectFree(app)
  })

  test('the client leaves a real server', async () => {
    const app = await start({ max: 1 })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    const { port } = server
    try {
      const controller = new AbortController()
      const response = await fetch(`http://127.0.0.1:${port}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: EVENTS },
        body: '{"query":"subscription { live }"}',
        signal: controller.signal,
      })
      const stream = reader(response)
      expect(await stream.one()).toContain(':\n\n')
      await vi.waitFor(() => expect(listeners.size).toBe(1))
      controller.abort()
      await expectFree(app)
    } finally {
      await app.close()
      server.close()
    }
  })

  test('the app closes: no `complete`, and a new stream is a 503', async () => {
    const app = await start({}, {}, { streamGrace: 5_000 })
    const stream = await open(app)
    const before = performance.now()
    const closing = app.close()
    const late = await ask(app, 'subscription { count }')
    expect(late.status).toBe(503)
    expect(await late.json()).toMatchObject({ errors: [{ extensions: { code: 'UNAVAILABLE' } }] })
    expect(await stream.rest()).toBe('')
    await closing
    expect(performance.now() - before).toBeLessThan(2_000)
    expect(ran).toEqual(['finally', 'request ended'])
  })

  test('`maxAge` cuts it a little early, without `complete`', async () => {
    vi.useFakeTimers()
    const app = await start({ max: 1, maxAge: 10_000 })
    const stream = await open(app)
    await vi.advanceTimersByTimeAsync(8_999)
    expect(listeners.size).toBe(1)
    await vi.advanceTimersByTimeAsync(1_002)
    expect(await stream.rest()).toBe('')
    vi.useRealTimers()
    await expectFree(app)
  })

  test('a source that ends by itself is told once, and its place is free', async () => {
    const app = await start({ max: 1 })
    for (let i = 0; i < 3; i++)
      expect((await results(ask(app, 'subscription { count }'))).complete).toBe(true)
  })

  test('the signal of the stream tells a method that waits for something else', async () => {
    let signal!: AbortSignal
    @Resolver()
    class Waits {
      @Subscription()
      async *live(_args: unknown, c: Context) {
        signal = signalOf(c)
        yield 'ready'
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      }
    }
    const schema = buildSchema('type Query { a: String } type Subscription { live: String }')
    @Resolver()
    class A {
      @Query()
      a() {}
    }
    const app = await start({ caller }, { schema, resolvers: [Waits, A] })
    const stream = await open(app, { 'x-user': 'ada' })
    expect(signal.aborted).toBe(false)
    await app.get(Subscriptions).disconnect('ada')
    expect(signal.aborted).toBe(true)
    // The source has ended now too, and the client must not take that for the end.
    expect(await stream.rest()).toBe('')
  })
})

describe('the request ends after the source', () => {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const schema = buildSchema('type Query { a: String } type Subscription { live: String }')
  let resume = () => {}

  /** `live` needs time in its `finally`, or for `deaf` waits for what no signal ends. */
  function source(kind: 'slow' | 'deaf' | 'removal') {
    @Resolver()
    class Source {
      private app = inject(App)

      @Query()
      a() {}

      @Subscription()
      async *live(_args: unknown, c: Context) {
        this.app.resolve(Held, c)
        const heard = feed<string>(
          c,
          (push) => {
            listeners.add(push)
            return async () => {
              listeners.delete(push)
              if (kind !== 'removal') return
              await pause(20)
              ran.push('finally')
            }
          },
          { buffer: 1 },
        )
        try {
          yield 'ready'
          if (kind === 'deaf') await new Promise<void>((resolve) => (resume = resolve))
          for await (const text of heard) {
            if (text === 'throw') throw new Error('the source failed')
            if (text === 'end') return
            yield text
          }
        } finally {
          if (kind !== 'removal') {
            await pause(20)
            ran.push('finally')
          }
        }
      }
    }
    return { schema, resolvers: [Source] }
  }

  const ways: Array<[string, (app: App, stream: ReturnType<typeof reader>) => unknown]> = [
    ['the client closes the body', (_app, stream) => stream.cancel()],
    ['the app closes', (app) => app.close()],
    ['disconnect()', (app) => app.get(Subscriptions).disconnect('ada')],
    [
      'the client is too slow',
      () => {
        for (let i = 0; i < 9; i++) say(`${i}`)
      },
    ],
    ['the source throws', () => say('throw')],
    ['the source ends', () => say('end')],
  ]
  const ada = { 'x-user': 'ada' }

  test.each(ways)('%s', async (_name, end) => {
    for (const kind of ['slow', 'removal'] as const) {
      for (const settled of [false, true]) {
        ran = []
        const app = await start({ caller }, source(kind))
        const stream = await open(app, ada)
        // The source is at its `yield`, or waits for its next event.
        if (settled) await pause(5)
        await end(app, stream)
        await vi.waitFor(() => expect(ran).toContain('request ended'))
        expect(ran).toEqual(['finally', 'request ended'])
      }
    }
  })

  test('the client leaves by its signal', async () => {
    const app = await start({}, source('slow'))
    const controller = new AbortController()
    await open(app, {}, { signal: controller.signal })
    controller.abort()
    await vi.waitFor(() => expect(ran).toContain('request ended'))
    expect(ran).toEqual(['finally', 'request ended'])
  })

  test('the client leaves a real server', async () => {
    const app = await start({}, source('slow'))
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    try {
      const controller = new AbortController()
      const response = await fetch(`http://127.0.0.1:${server.port}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: EVENTS },
        body: '{"query":"subscription { live }"}',
        signal: controller.signal,
      })
      await reader(response).one()
      controller.abort()
      await vi.waitFor(() => expect(ran).toContain('request ended'))
      expect(ran).toEqual(['finally', 'request ended'])
    } finally {
      await app.close()
      server.close()
    }
  })

  test('`maxAge`', async () => {
    const app = await start({ maxAge: 60 }, source('slow'))
    const stream = await open(app)
    expect(await stream.rest()).toBe('')
    await vi.waitFor(() => expect(ran).toContain('request ended'))
    expect(ran).toEqual(['finally', 'request ended'])
  })

  test('what the `finally` of a source throws is logged with the logger of the request', async () => {
    @Resolver()
    class Broken {
      @Query()
      a() {}

      @Subscription()
      async *live() {
        try {
          while (true) yield 'x'.repeat(64 * 1024)
        } finally {
          // biome-ignore lint/correctness/noUnsafeFinally: what is tested
          throw new Error('cannot give back')
        }
      }
    }
    const log = lines()
    const app = await start(
      {},
      { schema, resolvers: [Broken] },
      { logger: log.logger, middleware: [requestId()] },
    )
    // Not read, so the source is at its `yield` when the client leaves.
    const response = await ask(app, 'subscription { live }')
    await pause(20)
    await response.body!.cancel()
    await vi.waitFor(() =>
      expect(log.of('error')).toContainEqual({
        level: 'error',
        message: 'A stream failed while it was ended',
        fields: expect.objectContaining({
          requestId: expect.any(String),
          error: expect.objectContaining({ message: 'cannot give back' }),
        }),
      }),
    )
  })

  test('a source that ignores the signal keeps the request for `streamGrace`, and nothing else', async () => {
    const app = await start({ caller, max: 1 }, source('deaf'), { streamGrace: 300 })
    const stream = await open(app, ada)
    // One that is still at its `yield` would just end.
    await pause(5)
    const before = performance.now()
    await app.get(Subscriptions).disconnect('ada')
    // The client may come again at once, and there is a place for it.
    expect(await stream.rest()).toBe('')
    const again = await open(app, ada)
    await pause(5)
    expect(performance.now() - before).toBeLessThan(250)
    expect(ran).toEqual([])
    await vi.waitFor(() => expect(ran).toEqual(['request ended']))
    expect(performance.now() - before).toBeGreaterThan(280)

    const closing = performance.now()
    await app.close()
    expect(performance.now() - closing).toBeLessThan(1_000)
    expect(await again.rest()).toBe('')
    expect(ran).toEqual(['request ended', 'request ended'])
    resume()
    await vi.waitFor(() => expect(ran).toEqual(['request ended', 'request ended', 'finally']))
  })
})

test('a comment is sent after a time of silence, and not while events come', async () => {
  vi.useFakeTimers()
  const app = await start({ heartbeat: 1_000 })
  const stream = await open(app)
  const pieces: Array<string | undefined> = []
  const reading = (async () => {
    for (let piece = await stream.one(); piece !== undefined; piece = await stream.one()) pieces.push(piece)
  })()
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(700)
    say(`${i}`)
    await vi.advanceTimersByTimeAsync(0)
  }
  expect(pieces).toEqual(['0', '1', '2'].map((live) => next({ data: { live } })))
  await vi.advanceTimersByTimeAsync(2_500)
  expect(pieces.slice(3)).toEqual([':\n\n', ':\n\n'])
  await app.close()
  await reading
})

describe('limits', () => {
  test('`max` is a 503 that says when to come again', async () => {
    const app = await start({ max: 1 })
    const stream = await open(app)
    const full = await ask(app, 'subscription { count }')
    expect([full.status, full.headers.get('retry-after')]).toEqual([503, '5'])
    expect(await full.json()).toMatchObject({ errors: [{ extensions: { code: 'UNAVAILABLE' } }] })
    await stream.cancel()
    await expectFree(app)
  })

  test('`maxPerCaller` is a 429, for a caller, or for an address without one', async () => {
    const app = await start({ maxPerCaller: 1, caller })
    const env = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } })
    const from = (address: string, headers: Record<string, string> = {}) =>
      app.request(
        '/graphql',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: EVENTS, ...headers },
          body: '{"query":"subscription { live }"}',
        },
        env(address),
      )
    const stream = reader(await from('10.0.0.1', { 'x-user': 'ada' }))
    const second = await from('10.0.0.2', { 'x-user': 'ada' })
    expect(second.status).toBe(429)
    expect(await second.json()).toMatchObject({ errors: [{ extensions: { code: 'TOO_MANY_REQUESTS' } }] })
    expect((await from('10.0.0.1', { 'x-user': 'bob' })).status).toBe(200)
    expect((await from('10.0.0.1')).status).toBe(200)
    expect((await from('10.0.0.1')).status).toBe(429)
    expect((await from('10.0.0.2')).status).toBe(200)
    await stream.cancel()
    await vi.waitFor(async () => expect((await from('10.0.0.1', { 'x-user': 'ada' })).status).toBe(200))
    await app.close()
  })

  test('each endpoint counts its own streams of a caller', async () => {
    const app = await createApp({
      logger: false,
      plugins: [plugin({ caller, maxPerCaller: 1 }), plugin({ caller, maxPerCaller: 1 }, { path: 'second' })],
    })
    const at = async (path: string) =>
      (
        await app.request(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: EVENTS, 'x-user': 'ada' },
          body: '{"query":"subscription { live }"}',
        })
      ).status
    expect([await at('/graphql'), await at('/second')]).toEqual([200, 200])
    expect([await at('/graphql'), await at('/second')]).toEqual([429, 429])
    await app.close()
  })

  test('without the option a caller has 10', async () => {
    const app = await start({ caller })
    for (let i = 0; i < 10; i++) {
      expect((await ask(app, 'subscription { live }', { 'x-user': 'ada' })).status).toBe(200)
    }
    expect((await ask(app, 'subscription { live }', { 'x-user': 'ada' })).status).toBe(429)
    await app.close()
  })

  test('one refused for its caller never calls the method', async () => {
    const app = await start({ maxPerCaller: 1, caller })
    await open(app, { 'x-user': 'ada' })
    ran = []
    expect((await ask(app, 'subscription { count }', { 'x-user': 'ada' })).status).toBe(429)
    expect(ran).toEqual([])
    await app.close()
  })

  test('a field that the schema opens is counted too, and one refused is closed', async () => {
    let closed = 0
    const own = () => ({
      [Symbol.asyncIterator]() {
        return this
      },
      next: () => new Promise<IteratorResult<unknown>>(() => {}),
      return: () => {
        closed++
        return Promise.resolve({ value: undefined, done: true as const })
      },
    })
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({ name: 'Query', fields: { a: { type: GraphQLInt, resolve: () => 1 } } }),
      subscription: new GraphQLObjectType({
        name: 'Subscription',
        fields: { own: { type: GraphQLInt, subscribe: own } },
      }),
    })
    const app = await start({ maxPerCaller: 1, caller }, { schema, resolvers: [] })
    expect((await ask(app, 'subscription { own }', { 'x-user': 'ada' })).status).toBe(200)
    expect((await ask(app, 'subscription { own }', { 'x-user': 'ada' })).status).toBe(429)
    expect(closed).toBe(1)
    await app.close()
    expect(closed).toBe(2)
  })

  test('options that would do nothing stop the boot', async () => {
    for (const wrong of [{ max: 0 }, { maxPerCaller: 1.5 }, { heartbeat: Number.NaN }, { maxAge: 2 ** 31 }]) {
      expect(() => plugin(wrong)).toThrow(`\`subscriptions.${Object.keys(wrong)[0]}\` is a whole number`)
    }
    expect(() => plugin({ caller: 'id' as never })).toThrow('`subscriptions.caller` is a function')
    @Resolver()
    class A {
      @Query()
      a() {}
    }
    const schema = buildSchema('type Query { a: String }')
    await expect(start(true, { schema, resolvers: [A] })).rejects.toThrow(
      'the schema has no Subscription type',
    )
  })
})

describe('disconnect()', () => {
  test("cuts the caller's streams of every endpoint, and nobody else's", async () => {
    const app = await createApp({
      logger: false,
      plugins: [plugin({ caller }), plugin({ caller }, { path: 'second' })],
    })
    const ada = await open(app, { 'x-user': 'ada' })
    const bob = await open(app, { 'x-user': 'bob' })
    const second = await app.request('/second', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: EVENTS, 'x-user': 'ada' },
      body: '{"query":"subscription { live }"}',
    })
    await app.get(Subscriptions).disconnect('ada')
    expect(await ada.rest()).toBe('')
    expect(read(await second.text()).complete).toBe(false)
    say('still here')
    expect(await bob.one()).toBe(next({ data: { live: 'still here' } }))
    await app.close()
  })

  test('counts the caller that a guard of the field found', async () => {
    const app = await start({ caller: (c) => User.get(c) }, { fieldGuards: [known] })
    const stream = await open(app, { 'x-user': 'ada' })
    await app.get(Subscriptions).disconnect('ada')
    expect(await stream.rest()).toBe('')
  })

  test('cuts a client that does not read', async () => {
    const app = await start({ caller, max: 1 })
    await ask(app, 'subscription { live }', { 'x-user': 'ada' })
    await app.get(Subscriptions).disconnect('ada')
    await vi.waitFor(async () => {
      const response = await ask(app, 'subscription { count }')
      expect(response.status).toBe(200)
      await response.text()
    })
  })

  test('reaches the other instance, and a foreign message is ignored with one warning', async () => {
    const { logger, of } = lines()
    const transport = memoryTransport()
    const one = await start({ caller, transport }, {}, { logger })
    const two = await start({ caller, transport }, {}, { logger })
    const stream = await open(two, { 'x-user': '7' })
    for (const foreign of [
      'no json',
      '{"hino":"sockets","v":1,"caller":"key:7"}',
      '{"hino":"graphql","v":1}',
    ]) {
      await transport.publish(foreign)
    }
    await transport.publish('{"event":"x","from":"y"}')
    expect(of('warn')).toHaveLength(2)
    say('here')
    expect(await stream.one()).toBe(next({ data: { live: 'here' } }))
    await one.get(Subscriptions).disconnect(7)
    expect(await stream.rest()).toBe('')
    await one.close()
    await two.close()
    await transport.publish('no json')
    expect(of('warn')).toHaveLength(2)
  })

  test('says at boot that it is for one instance, and in the log when it did not get out', async () => {
    const { logger, of } = lines()
    await start({ caller }, {}, { logger })
    expect(of('warn')[0]!.message).toContain('reaches the streams of this process alone')
    const broken: EventTransport = {
      publish: () => Promise.reject(new Error('down')),
      subscribe: () => () => {},
    }
    const app = await start({ caller, transport: broken }, {}, { logger })
    await expect(app.get(Subscriptions).disconnect('ada')).rejects.toThrow()
    expect(of('error').map(({ message }) => message)).toEqual([
      'A disconnect() did not reach the subscriptions of the other instances',
    ])
  })

  test('where the platform runs the app on demand, a transport stops the boot', async () => {
    const { logger, of } = lines()
    const onDemand: AppOptions = { logger, serve: 'on-demand' }
    await expect(start({ caller, transport: memoryTransport() }, {}, onDemand)).rejects.toThrow(
      'graphql({ subscriptions: { transport } })',
    )
    await start({ caller }, {}, onDemand)
    expect(of('warn').map(({ message }) => message)).toEqual([
      expect.stringContaining('only the streams of the instance that it is called in'),
    ])
  })

  test('throws without `caller`, and for nobody', async () => {
    await expect((await start()).get(Subscriptions).disconnect('ada')).rejects.toThrow('a `caller`')
    const app = await start({ caller })
    await expect(app.get(Subscriptions).disconnect('')).rejects.toThrow('the caller is missing')
  })
})

describe('feed()', () => {
  /** Runs `use` as the method of a subscription. */
  async function within(use: (c: Context) => AsyncIterable<string>, appOptions?: AppOptions) {
    @Resolver()
    class Uses {
      @Query()
      a() {}
      @Subscription()
      live(_args: unknown, c: Context) {
        return use(c)
      }
    }
    const schema = buildSchema('type Query { a: String } type Subscription { live: String }')
    return start(true, { schema, resolvers: [Uses] }, appOptions)
  }
  const hear = (push: (text: string) => void) => {
    listeners.add(push)
    return () => listeners.delete(push)
  }

  test('listens at the call, and keeps what comes before it is read', async () => {
    const app = await within((c) => {
      const heard = feed<string>(c, hear)
      expect(listeners.size).toBe(1)
      say('one')
      say('two')
      return heard
    })
    const stream = reader(await ask(app, 'subscription { live }'))
    expect([await stream.one(), await stream.one(), await stream.one()]).toEqual([
      ':\n\n',
      next({ data: { live: 'one' } }),
      next({ data: { live: 'two' } }),
    ])
    await stream.cancel()
    await vi.waitFor(() => expect(listeners.size).toBe(0))
  })

  test('leaves with `break`, and when the method throws after it was called', async () => {
    const breaks = await within(async function* (c) {
      const heard = feed<string>(c, hear)
      say('one')
      for await (const text of heard) {
        yield text
        break
      }
      ran.push(`${listeners.size}`)
    })
    expect(await results(ask(breaks, 'subscription { live }'))).toEqual({
      results: [{ data: { live: 'one' } }],
      complete: true,
    })
    expect(ran).toEqual(['0'])

    const throws = await within((c) => {
      feed<string>(c, hear)
      throw new Error('no')
    })
    await results(ask(throws, 'subscription { live }'))
    expect(listeners.size).toBe(0)
  })

  test('more than `buffer` cuts the stream with a warning', async () => {
    const { logger, of } = lines()
    const app = await within((c) => feed<string>(c, hear, { buffer: 2 }), { logger })
    const stream = reader(await ask(app, 'subscription Slow { live }'))
    expect(await stream.one()).toBe(':\n\n')
    for (let i = 0; i < 20; i++) say(`${i}`)
    expect(read(await stream.rest()).complete).toBe(false)
    expect(listeners.size).toBe(0)
    expect(of('warn')).toMatchObject([
      {
        message: 'A GraphQL subscription was cut: its client reads too slowly',
        fields: { operation: 'Slow' },
      },
    ])
  })

  test.each([
    [
      'throws',
      () => {
        throw new Error('no')
      },
    ],
    ['rejects', () => Promise.reject(new Error('no'))],
  ])('a listener that cannot be removed is one line in the log: it %s', async (_how, remove) => {
    const { logger, of } = lines()
    const app = await within((c) => feed<string>(c, () => remove), { logger })
    const stream = reader(await ask(app, 'subscription Stays { live }'))
    await stream.one()
    await stream.cancel()
    await app.close()
    await vi.waitFor(() => expect(of('error')).toHaveLength(1))
    expect(of('error')[0]).toMatchObject({
      message: 'feed() could not remove its listener',
      fields: { operation: 'Stays', error: { message: 'no' } },
    })
  })

  test('is for a subscription only', async () => {
    expect(() => feed({} as Context, () => () => {})).toThrow('is for a method of a subscription')
  })

  test('takes the listeners of the EventBus', async () => {
    const Said = createEvent<string>('said')
    @Resolver()
    class Bus {
      private bus = inject(EventBus)
      @Query()
      a() {}
      @Subscription()
      live(_args: unknown, c: Context) {
        return feed<string>(c, (push) => this.bus.on(Said, push))
      }
    }
    const schema = buildSchema('type Query { a: String } type Subscription { live: String }')
    const app = await createApp({
      logger: false,
      plugins: [events(), plugin(true, { schema, resolvers: [Bus] })],
    })
    const stream = reader(await ask(app, 'subscription { live }'))
    await stream.one()
    await app.get(EventBus).broadcast(Said, 'hey')
    expect(await stream.one()).toBe(next({ data: { live: 'hey' } }))
    await app.close()
    expect(app.get(EventBus)._hears('said')).toBe(false)
  })
})
