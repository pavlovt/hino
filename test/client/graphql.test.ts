// The client for GraphQL, against a real endpoint and, for what a network does, against made responses.
import { buildSchema, parse } from 'graphql'
import type { Context } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  ClientError,
  createGraphqlClient,
  type GraphqlClientOptions,
  GraphqlError,
  type Selection,
  type TypedDocument,
} from '../../src/client/index.js'
import { readEvents, readMessages } from '../../src/client/shared.js'
import {
  feed,
  type GraphqlOptions,
  graphql,
  Mutation,
  Query,
  ResolveField,
  Resolver,
  Subscription,
  Subscriptions,
} from '../../src/graphql/index.js'
import { createApp, ForbiddenException, type GuardFunction, UnauthorizedException } from '../../src/index.js'
import { typeDefs } from './graphql-fixture.js'
import { type Book, type BookInput, schema } from './graphql-schema.js'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const AUTHOR = { __typename: 'Author', id: 'a', name: 'Tolkien' }
const BOOK = { __typename: 'Book', id: '7', title: 'The Hobbit', year: 1937, author: AUTHOR }
const listeners = new Set<(text: string) => void>()

@Resolver()
class Resolvers {
  @Query()
  book({ id }: { id: string }) {
    return id === '7' ? BOOK : null
  }

  @Query()
  books() {
    return [BOOK]
  }

  @Query()
  search() {
    return [BOOK, AUTHOR]
  }

  @Query()
  node() {
    return AUTHOR
  }

  @Query()
  readers({ role }: { role: string }) {
    return [role]
  }

  @Query()
  settings({ of }: { of?: unknown }) {
    return of
  }

  @Query()
  failing() {
    throw new ForbiddenException('Not for you')
  }

  @Mutation()
  addBook({ input }: { input: { title: string } }) {
    return { ...BOOK, ...input }
  }

  @Mutation()
  removeBook() {
    return true
  }

  @Subscription()
  async *reviewAdded() {
    yield { stars: 5 }
    // `stars` cannot be null: this event has an error.
    yield {}
    yield { stars: 4 }
  }

  @Subscription()
  async *count({ to }: { to: number }) {
    for (let i = 1; i <= to; i++) yield i
  }

  @Subscription()
  live(_args: unknown, c: Context) {
    return feed<string>(c, (push) => {
      listeners.add(push)
      push(`ready ${c.req.header('x-user')}`)
      return () => listeners.delete(push)
    })
  }

  @Subscription()
  async *fails() {
    yield 'first'
    throw new ForbiddenException('No more')
  }
}

@Resolver('Book')
class BookResolvers {
  @ResolveField()
  reviews(_book: unknown, { first }: { first: number }) {
    return Array.from({ length: first }, () => ({ stars: 5, text: null, at: '2026-12-27' }))
  }
}

const signedIn: GuardFunction = ({ c }) => {
  if (!c.req.header('x-user')) throw new UnauthorizedException('Sign in first')
  return true
}

type Sent = { url: string; headers: Record<string, string>; body: { query: string; variables: unknown } }
async function start(options: Partial<GraphqlOptions> = {}, clientOptions: GraphqlClientOptions = {}) {
  const app = await createApp({
    logger: false,
    plugins: [
      graphql({
        schema: buildSchema(typeDefs),
        resolvers: [Resolvers, BookResolvers],
        guards: [signedIn],
        subscriptions: { caller: (c) => c.req.header('x-user') },
        ...options,
      }),
    ],
  })
  const sent: Sent[] = []
  const gql = createGraphqlClient(schema, {
    headers: { 'x-user': 'ada' },
    fetch: (url, init) => {
      const headers = init.headers as Record<string, string>
      sent.push({ url, headers, body: JSON.parse(init.body as string) })
      return app.request(url, init)
    },
    ...clientOptions,
  })
  return { app, gql, sent }
}

const thrownBy = async (run: () => unknown): Promise<any> => {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('Nothing was thrown')
}
const all = async <T>(events: AsyncIterable<T>) => {
  const seen: T[] = []
  for await (const event of events) seen.push(event)
  return seen
}

describe('what is sent', () => {
  const card = { title: true, author: { name: true } } as const satisfies Selection<Book>
  const page = (id: string, text: string, wide = false) =>
    ({
      book: { $: { id }, ...card, year: wide },
      'latest:books': { $: { first: 3 }, title: true, reviews: { $: { first: 1 }, stars: true } },
      search: {
        $: { text },
        __typename: true,
        $on: { Book: { title: true }, Author: { name: true } },
      },
    }) as const
  const TEXT =
    'query BookPage($v1:ID!,$v2:Int,$v3:Int!,$v4:String!){book(id:$v1){title author{name}} ' +
    'latest:books(first:$v2){title reviews(first:$v3){stars}} ' +
    'search(text:$v4){__typename ...on Book{title} ...on Author{name}}}'

  test('the text has the shape alone, and the values are variables', async () => {
    const { gql, sent } = await start()
    const answer = await gql.query(page('7', 'tolkien'), { name: 'BookPage' })
    expect(answer).toEqual({
      book: { title: 'The Hobbit', author: { name: 'Tolkien' } },
      latest: [{ title: 'The Hobbit', reviews: [{ stars: 5 }] }],
      search: [
        { __typename: 'Book', title: 'The Hobbit' },
        { __typename: 'Author', name: 'Tolkien' },
      ],
    })
    expect(sent[0]!.body).toEqual({
      query: TEXT,
      variables: { v1: '7', v2: 3, v3: 1, v4: 'tolkien' },
      operationName: 'BookPage',
    })
    expect(gql.document('query', page('8', '"}'), 'BookPage')).toEqual({
      query: TEXT,
      variables: { v1: '8', v2: 3, v3: 1, v4: '"}' },
      operationName: 'BookPage',
    })
    expect(gql.document('query', page('7', '', true)).query).toContain('author{name} year}')
    expect(sent).toHaveLength(1)
  })

  test('what is `undefined` is left out, and `null` is sent', async () => {
    const { gql, sent } = await start()
    expect(gql.document('query', { books: { $: { first: undefined }, title: true } })).toEqual({
      query: 'query{books{title}}',
      variables: {},
    })
    expect(gql.document('query', { books: { $: { first: null }, title: true } })).toEqual({
      query: 'query($v1:Int){books(first:$v1){title}}',
      variables: { v1: null },
    })
    const skipped = { failing: false, book: undefined, settings: { $: {} } } as const
    expect(gql.document('query', skipped).query).toBe('query{settings}')
    expect(gql.document('subscription', { 'n:count': { $: { to: 1 } } }).query).toBe(
      'subscription($v1:Int){n:count(to:$v1)}',
    )
    const input = { title: 'Dune', tags: [{ name: 'new' }] }
    expect(await gql.mutation({ addBook: { $: { input }, title: true } })).toEqual({
      addBook: { title: 'Dune' },
    })
    expect(sent[0]!.body).toEqual({
      query: 'mutation($v1:BookInput!){addBook(input:$v1){title}}',
      variables: { v1: input },
    })
  })

  test('the headers are those of the options, asked for each time, and of the call', async () => {
    let calls = 0
    const headers = async () => ({ 'X-User': `user ${++calls}`, 'x-a': 'a' })
    const { gql, sent } = await start(
      { path: 'api/gql' },
      { headers, baseUrl: 'http://test/', path: 'api/gql' },
    )
    await gql.query({ books: { title: true } })
    await gql.query({ books: { title: true } }, { headers: { 'X-A': 'b' } })
    const accept = 'application/graphql-response+json, application/json;q=0.9'
    const common = { accept, 'content-type': 'application/json' }
    expect(sent.map((each) => each.headers)).toEqual([
      { ...common, 'x-user': 'user 1', 'x-a': 'a' },
      { ...common, 'x-user': 'user 2', 'x-a': 'b' },
    ])
    expect(sent[0]!.url).toBe('http://test/api/gql')
  })

  test('`null` in an input is not the same as a field that is left out', async () => {
    const { gql, sent } = await start()
    const add = (input: BookInput) => gql.mutation({ addBook: { $: { input }, title: true } })
    await add({ title: 'Dune', badge: null })
    await add({ title: 'Dune', badge: undefined })
    await add({ title: 'Dune' })
    expect(sent.map(({ body }) => body.variables)).toEqual([
      { v1: { title: 'Dune', badge: null } },
      { v1: { title: 'Dune' } },
      { v1: { title: 'Dune' } },
    ])
  })

  test('two mutations stay in the order of the object', async () => {
    const { gql } = await start()
    const add = { $: { input: { title: 'Dune' } }, id: true } as const
    const remove = { $: { id: '1' } } as const
    expect(gql.document('mutation', { removeBook: remove, addBook: add }).query).toBe(
      'mutation($v1:ID!,$v2:BookInput!){removeBook(id:$v1) addBook(input:$v2){id}}',
    )
    expect(gql.document('mutation', { 'z:addBook': add, 'a:removeBook': remove }).query).toBe(
      'mutation($v1:BookInput!,$v2:ID!){z:addBook(input:$v1){id} a:removeBook(id:$v2)}',
    )
  })

  test('a call may have a `fetch` of its own', async () => {
    const { app, gql, sent } = await start()
    const own: string[] = []
    const fetch = (url: string, init: RequestInit) => {
      own.push(url)
      return app.request(url, init)
    }
    expect(await gql.query({ books: { title: true } }, { fetch })).toEqual({
      books: [{ title: 'The Hobbit' }],
    })
    await gql.mutation({ removeBook: { $: { id: '1' } } }, { fetch, partial: true })
    expect(await all(gql.subscription({ count: true }, { fetch }))).toEqual([{ count: 1 }, { count: 2 }])
    expect(own).toEqual(['/graphql', '/graphql', '/graphql'])
    expect(sent).toEqual([])
  })

  test.each<[string, unknown, string]>([
    ['a space in a name', { 'a b': true }, '"a b" is not a name'],
    ['text of a query', { book: { $: { id: '7' }, 'x}y': true } }, '"x}y" is not a name'],
    ['an alias', { 'a{:failing': true }, '"a{" is not a name'],
    ['two colons', { 'a:b:failing': true }, '"b:failing" is not a name'],
    ['a case', { search: { $: { text: '' }, $on: { 'Book{id}': { id: true } } } }, 'is not a name'],
    ['a name of every object', { ['__proto__']: true }, 'Query.__proto__, with'],
    ['the same with fields', { constructor: { name: true } }, 'Query.constructor, with'],
    ['reading the schema', { __schema: { types: { name: true } } }, 'Query.__schema, with'],
    ['a field that is not in the file', { boook: { title: true } }, 'Query.boook, with fields or arguments'],
    [
      'an argument that is not in the file',
      { books: { $: { last: 1 }, title: true } },
      'Query.books has no argument "last". Its arguments: first.',
    ],
    [
      'one of a field that has none',
      { books: { author: { $: { a: 1 }, name: true } } },
      'Its arguments: none.',
    ],
    ['an argument of every object', { books: { $: { valueOf: 1 }, title: true } }, 'no argument "valueOf"'],
    ['nothing', {}, 'no field of Query'],
    ['arguments alone', { book: { $: { id: '7' } } }, 'no field of Book'],
    ['a case with nothing', { search: { $: { text: '' }, $on: { Book: {} } } }, 'no field of Book'],
    ['another value', { failing: 1 }, 'Query.failing is `true`'],
    ['fields of a plain value', { settings: { title: true } }, 'Query.settings is a plain value'],
    ['no selection', null, 'what is asked of Query is an object'],
    ['arguments that are no object', { books: { $: 1, title: true } }, '`$` of Query.books'],
    ['cases that are no object', { search: { $on: true } }, '`$on` of Hit'],
  ])('refuses %s before it sends anything', async (_name, selection, message) => {
    const { gql, sent } = await start()
    const error = await thrownBy(() => gql.query(selection as never))
    expect(error.message).toMatch(/^hino client: /)
    expect(error.message).toContain(message)
    expect(sent).toEqual([])
  })

  test('refuses a bad name of the operation, and a root that is not in the file', async () => {
    const { gql } = await start()
    expect(() => gql.document('query', { failing: true }, 'a{')).toThrow('"a{" is not a name')
    expect(() => gql.subscription({ boook: {} } as never)).toThrow('Subscription.boook')
    const { subscription: _, ...without } = schema
    const { mutation } = createGraphqlClient({ ...without, mutation: undefined })
    expect(await thrownBy(() => mutation({ a: true } as never))).toMatchObject({
      message: 'hino client: the schema file has no mutation. Make the file again?',
    })
  })
})

describe('conditions', () => {
  const none = false as boolean

  test("`''` and `0` leave a field out, as `false` does", async () => {
    const { gql } = await start()
    const [slug, count] = ['', 0] as [string, number]
    const query = gql.document('query', {
      book: slug && { $: { id: slug }, title: true },
      books: count && { id: true },
      failing: '',
      settings: true,
    })
    expect(query.query).toBe('query{settings}')
    expect(gql.document('query', { settings: true, failing: Number.NaN as 0 }).query).toBe('query{settings}')
  })

  test('an object of which nothing is left is still asked for, and is empty in the answer', async () => {
    const { gql, sent } = await start()
    const answer = await gql.query({
      book: { $: { id: '7' }, title: none, author: { name: true } },
      'other:book': { $: { id: '8' }, title: none },
      books: { title: none, author: none && { name: true } },
      search: { $: { text: '' }, $on: { Book: { title: none } } },
    })
    expect(answer).toEqual({
      book: { author: { name: 'Tolkien' } },
      other: null,
      books: [{}],
      search: [{}, {}],
    })
    expect(sent[0]!.body.query).toBe(
      'query($v1:ID!,$v2:ID!,$v3:String!){book(id:$v1){author{name}} other:book(id:$v2){__typename} ' +
        'books{__typename} search(text:$v3){__typename}}',
    )
    // Also beside an error, thrown or not.
    const refused = { books: { title: none }, failing: true } as const
    const data = { books: [{}], failing: null }
    expect((await thrownBy(() => gql.query(refused))).data).toEqual(data)
    expect((await gql.query(refused, { partial: true })).data).toEqual(data)
  })

  test('a `__typename` that was asked for stays', async () => {
    const { gql } = await start()
    expect(await gql.query({ books: { __typename: true, title: none } })).toEqual({
      books: [{ __typename: 'Book' }],
    })
    // The two selections of `books` become one on the server.
    const twice = { books: { id: none }, $on: { Author: { books: { __typename: true } } } } as const
    expect(gql.document('query', { node: { $: { id: 'a' }, ...twice } }).query).toContain(
      'books{__typename} ...on Author{books{__typename}}',
    )
    const books = [{ __typename: 'Book' }]
    const fetch = () => Response.json({ data: { node: { books } } })
    expect(await gql.query({ node: { $: { id: 'a' }, ...twice } }, { fetch })).toEqual({ node: { books } })
  })

  test('a whole query of which nothing is left is asked too, and a subscription is not', async () => {
    const { gql, sent } = await start()
    expect(await gql.query({ failing: none })).toEqual({})
    expect(sent[0]!.body.query).toBe('query{__typename}')
    expect(() => gql.subscription({ count: none })).toThrow('no field of Subscription is asked for')
  })
})

describe('a document of another tool', () => {
  type Book = { book: { title: string } | null }
  const BOOK: TypedDocument<Book, { id: string }> = 'query Book($id: ID!) { book(id: $id) { title } }'
  const ADD: TypedDocument<{ addBook: { title: string } }, { input: { title: string } }> = parse(
    'mutation Add($input: BookInput!) { addBook(input: $input) { title } }',
    { noLocation: true },
  )
  const BOTH: TypedDocument<Book & { failing: string | null }, {}> = parse(
    '{ failing book(id: 7) { title } }',
  )
  const COUNT: TypedDocument<{ count: number }, { to?: number }> = parse(
    'subscription Count($to: Int) { count(to: $to) }',
  )
  const LIVE: TypedDocument<{ live: string }, {}> = 'subscription { live }'

  test('a query and a mutation, with variables', async () => {
    const { gql, sent } = await start()
    expect(await gql.send(BOOK, { id: '7' }, { headers: { 'x-a': 'a' } })).toEqual({
      book: { title: 'The Hobbit' },
    })
    expect(await gql.send(ADD, { input: { title: 'Dune' } })).toEqual({ addBook: { title: 'Dune' } })
    expect(sent.map(({ body }) => body)).toEqual([
      { query: BOOK, variables: { id: '7' }, operationName: 'Book' },
      {
        query: 'mutation Add($input:BookInput!){addBook(input:$input){title}}',
        variables: { input: { title: 'Dune' } },
        operationName: 'Add',
      },
    ])
    expect(sent[0]!.headers).toMatchObject({ 'x-user': 'ada', 'x-a': 'a' })
  })

  test('a field that fails, a refusal of the guards, and a query that is not valid', async () => {
    const { gql } = await start()
    const data = { failing: null, book: { title: 'The Hobbit' } }
    const error = await thrownBy(() => gql.send(BOTH))
    expect(error).toBeInstanceOf(GraphqlError)
    expect(error).toMatchObject({ code: 'FORBIDDEN', data })
    expect(await gql.send(BOTH, {}, { partial: true })).toMatchObject({
      data,
      errors: [{ path: ['failing'] }],
    })
    expect(await thrownBy(() => gql.send('{ unheard }'))).toMatchObject({ status: 422, name: 'GraphqlError' })
    expect(await thrownBy(() => gql.send('{ a '))).toMatchObject({ status: 400, name: 'GraphqlError' })
    const guest = await start({}, { headers: {} })
    expect(await thrownBy(() => guest.gql.send(BOTH))).toMatchObject({ status: 401, name: 'ClientError' })
  })

  test('a call may have a `fetch` of its own', async () => {
    const { app, gql, sent } = await start()
    const fetch = vi.fn((url: string, init: RequestInit) => app.request(url, init))
    await gql.send(BOOK, { id: '7' }, { fetch })
    await all(gql.listen(COUNT, {}, { fetch }))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(sent).toEqual([])
  })

  test('the wrong method is refused before anything is sent', async () => {
    const { gql, sent } = await start()
    expect((await thrownBy(() => gql.send(COUNT))).message).toBe(
      'hino client: "Count" is a subscription. Use `listen` for it, not `send`.',
    )
    expect(() => gql.listen(BOTH)).toThrow('the document is a query. Use `send` for it, not `listen`.')
    expect(() => gql.listen(ADD, { input: { title: '' } })).toThrow('"Add" is a mutation. Use `send`')
    expect(sent).toEqual([])
  })

  test('a subscription yields each event and ends', async () => {
    const { gql, sent } = await start()
    expect(await all(gql.listen(COUNT, { to: 2 }))).toEqual([{ count: 1 }, { count: 2 }])
    expect(sent).toHaveLength(1)
    expect(sent[0]!.headers.accept).toContain('text/event-stream')
    expect(await all(gql.listen(COUNT, { to: 1 }, { partial: true }))).toEqual([
      { data: { count: 1 }, errors: [] },
    ])
  })

  test('a subscription comes again when the server cut it, and not with `retry: false`', async () => {
    const { app, gql, sent } = await start()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const events = gql.listen(LIVE)[Symbol.asyncIterator]()
    expect((await events.next()).value).toEqual({ live: 'ready ada' })
    const next = events.next()
    await app.get(Subscriptions).disconnect('ada')
    await vi.advanceTimersByTimeAsync(1100)
    expect((await next).value).toEqual({ live: 'ready ada' })
    expect(sent.map(({ body }) => body.query)).toEqual([LIVE, LIVE])
    await events.return?.()

    const once = gql.listen(LIVE, {}, { retry: false })[Symbol.asyncIterator]()
    await once.next()
    await app.get(Subscriptions).disconnect('ada')
    expect(await once.next()).toEqual({ value: undefined, done: true })
    expect(sent).toHaveLength(3)
  })
})

describe('what is answered', () => {
  test('a field that fails throws, with the rest of the answer', async () => {
    const { gql } = await start()
    const asked = { failing: true, book: { $: { id: '7' }, title: true } } as const
    const error = await thrownBy(() => gql.query(asked))
    expect(error).toBeInstanceOf(GraphqlError)
    expect(error).toBeInstanceOf(ClientError)
    const errors = [{ message: 'Not for you', path: ['failing'], extensions: { code: 'FORBIDDEN' } }]
    const data = { failing: null, book: { title: 'The Hobbit' } }
    expect(error).toMatchObject({
      name: 'GraphqlError',
      message: 'Not for you',
      code: 'FORBIDDEN',
      status: 200,
      errors,
      data,
    })
    expect(await gql.query(asked, { partial: true })).toMatchObject({ data, errors })
    expect(await gql.query({ books: { title: true } }, { partial: true })).toEqual({
      data: { books: [{ title: 'The Hobbit' }] },
      errors: [],
    })
  })

  test('a query that did not run throws, with `partial` too', async () => {
    const { gql } = await start()
    for (const options of [{}, { partial: true }]) {
      const error = await thrownBy(() => gql.query({ unheard: true } as never, options as {}))
      expect(error).toBeInstanceOf(GraphqlError)
      expect(error).toMatchObject({ status: 422, code: 'BAD_REQUEST', data: null })
    }
  })

  test('a refusal of the guards is a ClientError with the problem', async () => {
    const { gql } = await start({}, { headers: {} })
    const error = await thrownBy(() => gql.query({ failing: true }))
    expect(error).toBeInstanceOf(ClientError)
    expect(error).not.toBeInstanceOf(GraphqlError)
    expect(error).toMatchObject({ status: 401, problem: { detail: 'Sign in first' } })
    expect(await thrownBy(() => all(gql.subscription({ live: true })))).toMatchObject({ status: 401 })
  })

  test('an answer is read once, and that of an error can be read again', async () => {
    const clone = vi.spyOn(Response.prototype, 'clone')
    const { gql } = await start()
    await gql.query({ books: { title: true } })
    const { response } = await thrownBy(() => gql.query({ failing: true }))
    expect(clone).not.toHaveBeenCalled()
    expect(await response.json()).toMatchObject({ data: { failing: null } })
    const refused = await thrownBy(() => gql.query({ unheard: true } as never))
    expect(await refused.response.json()).toMatchObject({ errors: refused.errors })
  })

  test('a problem document with `errors` of its own is none of GraphQL', async () => {
    const headers = { 'content-type': 'application/problem+json' }
    const fetch = () => new Response('{"title":"No","errors":[{"path":"a"}]}', { status: 400, headers })
    const error = await thrownBy(() => createGraphqlClient(schema, { fetch }).query({ failing: true }))
    expect(error).not.toBeInstanceOf(GraphqlError)
    expect(error).toMatchObject({ message: 'No', status: 400 })
  })

  test.each([
    ['a page', '<html>', 'text/html'],
    ['broken JSON', '{"data":', 'application/json'],
    ['other JSON', '{"id":1}', 'application/json'],
    ['a list', '[]', 'application/json'],
  ])('%s is not a GraphQL answer', async (_name, text, type) => {
    const fetch = () => new Response(text, { headers: { 'content-type': type } })
    const error = await thrownBy(() => createGraphqlClient(schema, { fetch }).query({ failing: true }))
    expect(error).toBeInstanceOf(ClientError)
    expect(error.message).toBe('The answer is not a GraphQL answer')
    expect(await error.response.text()).toBe(text)
    expect(error.response.headers.get('content-type')).toBe(type)
  })
})

test('the messages of a stream have their names, and `readEvents` gives the data alone', async () => {
  const text = ':\n\nevent: next\ndata: {"a":1}\n\nid: 3\n\nid: 4\ndata: x\n\nevent: complete\ndata:\n\n'
  expect(await all(readMessages(new Response(text)))).toEqual([
    { event: 'next', id: undefined, data: '{"a":1}' },
    { event: '', id: '3', data: undefined },
    { event: '', id: '4', data: 'x' },
    { event: 'complete', id: undefined, data: '' },
  ])
  const ids: string[] = []
  expect(await all(readEvents(new Response(text), (id) => ids.push(id)))).toEqual([{ a: 1 }, 'x', ''])
  expect(ids).toEqual(['3', '4'])
})

describe('a subscription', () => {
  test('yields each event and ends at `complete`', async () => {
    const { gql, sent } = await start()
    const events = gql.subscription({ count: { $: { to: 3 } } }, { name: 'Counts' })
    expect(sent).toEqual([])
    expect(await all(events)).toEqual([{ count: 1 }, { count: 2 }, { count: 3 }])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      headers: {
        accept: 'text/event-stream, application/graphql-response+json;q=0.9, application/json;q=0.8',
      },
      body: { query: 'subscription Counts($v1:Int){count(to:$v1)}', operationName: 'Counts' },
    })
  })

  test('an error in an event throws, and with `partial` the next event comes', async () => {
    const { gql } = await start()
    const asked = { reviewAdded: { $: { bookId: '7' }, stars: true } } as const
    const seen: unknown[] = []
    const error = await thrownBy(async () => {
      for await (const event of gql.subscription(asked)) seen.push(event)
    })
    expect(seen).toEqual([{ reviewAdded: { stars: 5 } }])
    expect(error).toBeInstanceOf(GraphqlError)
    expect(error).toMatchObject({ code: 'INTERNAL', data: { reviewAdded: null } })

    expect(await all(gql.subscription(asked, { partial: true }))).toMatchObject([
      { data: { reviewAdded: { stars: 5 } }, errors: [] },
      { data: { reviewAdded: null }, errors: [{ extensions: { code: 'INTERNAL' } }] },
      { data: { reviewAdded: { stars: 4 } }, errors: [] },
    ])
  })

  test('what the method throws is thrown here', async () => {
    const { gql } = await start()
    const events = gql.subscription({ fails: true })[Symbol.asyncIterator]()
    expect((await events.next()).value).toEqual({ fails: 'first' })
    expect(await thrownBy(() => events.next())).toMatchObject({ message: 'No more', code: 'FORBIDDEN' })
  })

  test('a refusal is thrown by the first event', async () => {
    const off = await start({ subscriptions: false })
    expect(await thrownBy(() => all(off.gql.subscription({ count: true })))).toMatchObject({
      name: 'GraphqlError',
      status: 400,
    })
    const { gql } = await start({ subscriptions: { maxPerCaller: 1 } })
    const first = gql.subscription({ live: true })[Symbol.asyncIterator]()
    await first.next()
    expect(await thrownBy(() => all(gql.subscription({ live: true })))).toMatchObject({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
    })
    await first.return?.()
    expect(listeners.size).toBe(0)
  })

  test('leaving the loop gives the place on the server back', async () => {
    const { gql } = await start({ subscriptions: { max: 1 } })
    for (let i = 0; i < 3; i++) {
      for await (const { live } of gql.subscription({ live: true }, { retry: false })) {
        expect(live).toBe('ready ada')
        break
      }
      await vi.waitFor(() => expect(listeners.size).toBe(0))
    }
  })

  test('comes again when the server cut the stream, with new headers', async () => {
    let user = 0
    const { app, gql, sent } = await start(
      { subscriptions: { caller: () => 'ada' } },
      { headers: () => ({ 'x-user': `${++user}` }) },
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const events = gql.subscription({ live: true })[Symbol.asyncIterator]()
    expect((await events.next()).value).toEqual({ live: 'ready 1' })
    const next = events.next()
    await app.get(Subscriptions).disconnect('ada')
    await vi.advanceTimersByTimeAsync(700)
    expect(sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(400)
    expect((await next).value).toEqual({ live: 'ready 2' })
    await events.return?.()

    const once = gql.subscription({ live: true }, { retry: false })[Symbol.asyncIterator]()
    await once.next()
    await app.get(Subscriptions).disconnect('ada')
    expect(await once.next()).toEqual({ value: undefined, done: true })
    expect(sent).toHaveLength(3)
  })
})

describe('a network that fails', () => {
  const event = (count: number) => `event: next\ndata: {"data":{"count":${count}}}\n\n`
  const stream = (text: string) =>
    new Response(text, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
  const DONE = 'event: complete\ndata:\n\n'

  /** Answers with each in turn, and keeps the time of each request. */
  function client(...answers: Array<() => Response>) {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const began = Date.now()
    const times: number[] = []
    const fetch = async () => {
      times.push(Date.now() - began)
      return answers.shift()!()
    }
    return { gql: createGraphqlClient(schema, { fetch }), times }
  }
  const lost = () => {
    throw new TypeError('fetch failed')
  }

  test('the wait doubles up to 30 seconds, and starts again after an event', async () => {
    const { gql, times } = client(
      () => stream(''),
      ...Array<() => Response>(6).fill(lost),
      () => stream(event(1)),
      () => stream(''),
      () => stream(event(2) + DONE),
    )
    const seen = all(gql.subscription({ count: true }))
    await vi.advanceTimersByTimeAsync(200_000)
    expect(await seen).toEqual([{ count: 1 }, { count: 2 }])
    const waits = times.map((time, i) => (time - (times[i - 1] ?? 0)) / 1000)
    expect(waits).toEqual([0, 1, 2, 4, 8, 16, 30, 30, 1, 2])
  })

  test('a first request that fails is thrown, since it may never work', async () => {
    const { gql, times } = client(lost)
    await expect(all(gql.subscription({ count: true }))).rejects.toThrow('fetch failed')
    expect(times).toHaveLength(1)
    // Without a `baseUrl` on a server.
    const none = createGraphqlClient(schema)
    await expect(all(none.subscription({ count: true }))).rejects.toThrow('Failed to parse URL')
  })

  test('up to a fifth is taken off the wait', async () => {
    const { gql, times } = client(
      () => stream(''),
      () => stream(DONE),
    )
    vi.spyOn(Math, 'random').mockReturnValue(1)
    const seen = all(gql.subscription({ count: true }))
    await vi.advanceTimersByTimeAsync(1000)
    await seen
    expect(times).toEqual([0, 800])
  })

  test('a 503 is asked again, after its `retry-after` at least', async () => {
    const full = () => new Response('{"errors":[]}', { status: 503, headers: { 'retry-after': '5' } })
    const { gql, times } = client(full, () => stream(DONE))
    const seen = all(gql.subscription({ count: true }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(await seen).toEqual([])
    expect(times).toEqual([0, 5000])
  })

  test('a stream that breaks is asked for again', async () => {
    const broken = () => {
      let pulled = false
      const body = new ReadableStream({
        pull(controller) {
          if (pulled) return controller.error(new TypeError('terminated'))
          pulled = true
          controller.enqueue(new TextEncoder().encode(event(1)))
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    }
    const { gql } = client(broken, () => stream(event(2) + DONE), broken)
    const seen = all(gql.subscription({ count: true }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await seen).toEqual([{ count: 1 }, { count: 2 }])
    await expect(all(gql.subscription({ count: true }, { retry: false }))).rejects.toThrow('terminated')
  })

  test('with `retry: false` a rejection and a 503 are thrown', async () => {
    const full = () =>
      Response.json({ errors: [{ message: 'Full', extensions: { code: 'UNAVAILABLE' } }] }, { status: 503 })
    const { gql, times } = client(lost, full)
    const once = () => all(gql.subscription({ count: true }, { retry: false }))
    expect((await thrownBy(once)).message).toBe('fetch failed')
    expect(await thrownBy(once)).toMatchObject({ status: 503, code: 'UNAVAILABLE' })
    expect(times).toHaveLength(2)
  })

  test('a signal ends the wait at once, with its reason', async () => {
    const { gql, times } = client(() => stream(''))
    const aborter = new AbortController()
    const error = thrownBy(() => all(gql.subscription({ count: true }, { signal: aborter.signal })))
    await vi.advanceTimersByTimeAsync(500)
    aborter.abort(new Error('The page was left'))
    expect((await error).message).toBe('The page was left')
    expect(vi.getTimerCount()).toBe(0)
    expect(times).toHaveLength(1)
    // And before the first request.
    expect(
      (await thrownBy(() => all(gql.subscription({ count: true }, { signal: aborter.signal })))).message,
    ).toBe('The page was left')
    expect(times).toHaveLength(1)
  })

  test('an event that is not a GraphQL answer is thrown', async () => {
    const { gql } = client(() => stream('event: other\ndata: 1\n\nevent: next\ndata: {"da\n\n'))
    await expect(all(gql.subscription({ count: true }))).rejects.toThrow('The answer is not a GraphQL answer')
  })
})

// What an application writes to type the fields of its own, here under a name that no other test uses.
declare module '../../src/client/index.js' {
  interface GraphqlExtensions {
    quotaLeft?: number
  }
}

test('the fields that an application adds to `extensions` have their types, beside those of Hino', () => {
  const error = new GraphqlError(
    [{ message: 'No', extensions: { quotaLeft: 0, code: 'FORBIDDEN' } }],
    null,
    new Response(),
  )
  const [fault] = error.errors
  const left: number | undefined = fault?.extensions?.quotaLeft
  // @ts-expect-error it is a number
  const wrong: string | undefined = fault?.extensions?.quotaLeft
  expect([left, wrong, error.code]).toEqual([0, 0, 'FORBIDDEN'])
})
