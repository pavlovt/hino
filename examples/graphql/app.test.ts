import { readFileSync } from 'node:fs'
import type { AppOptions } from 'hinojs'
import { createGraphqlClient, GraphqlError } from 'hinojs/client'
import { graphqlCost, graphqlFields } from 'hinojs/graphql'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { AuthGuard, limits, options, optionsFor, RolesGuard, schema as serverSchema } from './app.js'
import { bookPage, signIn } from './web/books.js'
import { schema } from './web/graphql-schema.js'
import { files } from './write-types.js'

async function ask(
  query: string,
  token = 'token-of-ada',
  variables?: Record<string, unknown>,
  appOptions: AppOptions = options,
) {
  const app = await createTestApp(appOptions)
  const response = await app.request('/graphql', {
    method: 'POST',
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  const body = (await response.json()) as { data?: unknown; errors: Array<{ message: string }> }
  return { status: response.status, body }
}

test('a query is answered by the service, with the user of the guard', async () => {
  const { status, body } = await ask('{ me books { title author { name } } }', 'token-of-bob')
  expect(status).toBe(200)
  expect(body).toEqual({
    data: {
      me: 'bob',
      books: [
        { title: 'Emma', author: { name: 'Jane Austen' } },
        { title: 'Persuasion', author: { name: 'Jane Austen' } },
      ],
    },
  })
})

test('without a caller the public fields are answered, and each of the others is refused', async () => {
  const { status, body } = await ask('{ version books { title } }', '')
  expect(status).toBe(200)
  expect(body).toEqual({
    data: { version: '1.4.0', books: null },
    errors: [
      {
        message: 'Sign in first',
        path: ['books'],
        locations: [{ line: 1, column: 11 }],
        extensions: { code: 'UNAUTHENTICATED', status: 401 },
      },
    ],
  })

  const login = await ask('mutation { login(name: "ada", password: "password-of-ada") }', '')
  expect(login.body).toEqual({ data: { login: 'token-of-ada' } })
})

test('only a librarian sees who has a book', async () => {
  const query = '{ books { title borrower } }'
  expect((await ask(query)).body).toEqual({
    data: {
      books: [
        { title: 'Emma', borrower: 'bob' },
        { title: 'Persuasion', borrower: null },
      ],
    },
  })
  const { data, errors } = (await ask(query, 'token-of-bob')).body
  expect(data).toEqual({
    books: [
      { title: 'Emma', borrower: null },
      { title: 'Persuasion', borrower: null },
    ],
  })
  expect(errors).toMatchObject([
    { path: ['books', 0, 'borrower'], extensions: { code: 'FORBIDDEN' } },
    { path: ['books', 1, 'borrower'], extensions: { code: 'FORBIDDEN' } },
  ])
})

test('who may ask for what', async () => {
  const fields = graphqlFields(await createTestApp(options))
  const open = fields.filter((field) => field.public).map(({ type, name }) => `${type}.${name}`)
  expect(open).toEqual(['Query.version', 'Mutation.login'])
  expect(fields.find(({ name }) => name === 'removeBook')?.guards).toEqual([AuthGuard, RolesGuard])
  // A field that may be refused is nullable, or its refusal would take the object around it along.
  expect(fields.filter(({ guards, nullable }) => guards.length > 0 && !nullable)).toEqual([])
})

test('a mutation with variables', async () => {
  const { body } = await ask(
    'mutation ($title: String!) { addBook(title: $title, author: "George Eliot") { id title } }',
    'token-of-ada',
    { title: 'Middlemarch' },
  )
  expect(body).toEqual({ data: { addBook: { id: '3', title: 'Middlemarch' } } })
})

test("one of Hino's exceptions keeps its message and gets a code", async () => {
  const missing = await ask('{ book(id: "9") { title } }')
  expect(missing.status).toBe(200)
  expect(missing.body.data).toEqual({ book: null })
  expect(missing.body.errors[0]).toMatchObject({
    message: 'No book 9',
    path: ['book'],
    extensions: { code: 'NOT_FOUND', status: 404 },
  })

  const refused = await ask('mutation { removeBook(id: "1") }', 'token-of-bob')
  expect(refused.body.errors[0]).toMatchObject({ extensions: { code: 'FORBIDDEN' } })
  expect((await ask('mutation { removeBook(id: "1") }')).body).toEqual({ data: { removeBook: true } })
})

test('any other error is logged and hidden', async () => {
  const error = vi.fn()
  const logger = { debug() {}, info() {}, warn() {}, error }
  const { body } = await ask('{ stock(id: "1") }', 'token-of-ada', undefined, { ...options, logger })
  expect(JSON.stringify(body)).not.toContain('secret')
  expect(body).toMatchObject({
    data: { stock: null },
    errors: [{ message: 'Internal error', path: ['stock'], extensions: { code: 'INTERNAL' } }],
  })
  expect(error).toHaveBeenCalledTimes(1)
  expect(error).toHaveBeenCalledWith(
    'Unhandled error',
    expect.objectContaining({
      field: 'Query.stock',
      error: expect.objectContaining({ message: expect.stringContaining('ECONNREFUSED') }),
    }),
  )
})

test('a query that is too deep, or that asks for the schema, is refused before it runs', async () => {
  const deep = await ask('{ books { author { books { author { books { author { name } } } } } } }')
  expect(deep.status).toBe(422)
  expect(deep.body.errors[0]?.message).toBe('The query is 7 fields deep, and 6 is the most')

  const byFragments = await ask(`
    { books { ...a } }
    fragment a on Book { author { books { ...b } } }
    fragment b on Book { author { books { author { name } } } }
  `)
  expect(byFragments.status).toBe(422)

  expect((await ask('{ __schema { types { name } } }')).status).toBe(422)
})

test('a query that costs too much is refused with its cost, and a list has a largest size', async () => {
  const query = 'query ($first: Int) { books(first: $first) { author { books { title } } } }'
  expect((await ask(query)).status).toBe(200)

  const expensive = await ask(query, 'token-of-ada', { first: 50 })
  expect(expensive.status).toBe(422)
  expect(expensive.body.errors[0]).toMatchObject({
    message: 'The query costs 1101, and 500 is the most',
    extensions: { code: 'COST', cost: 1101, max: 500 },
  })

  const large = await ask(query, 'token-of-ada', { first: 1000 })
  expect(large.body.errors[0]).toMatchObject({ extensions: { code: 'ARGUMENT_TOO_LARGE', most: 50 } })
})

test('what a query costs, without a request', () => {
  const query = 'query ($first: Int) { books(first: $first) { author { books { title } } } }'
  expect(graphqlCost(serverSchema, query, { ...limits, variables: { first: 5 } })).toEqual({
    cost: 111,
    depth: 4,
    rootFields: 1,
    refusals: [],
  })
  const { refusals } = graphqlCost(serverSchema, query, { ...limits, variables: { first: 50 } })
  expect(refusals).toMatchObject([{ limit: 'cost', message: 'The query costs 1101, and 500 is the most' }])
})

test('an argument with a value that the schema of GraphQL allows and the service does not', async () => {
  const { body } = await ask('mutation { addReview(bookId: "1", stars: 9) { stars } }')
  expect(body).toMatchObject({
    data: { addReview: null },
    errors: [{ extensions: { code: 'UNPROCESSABLE', errors: [{ path: 'stars' }] } }],
  })
})

test('the GraphiQL page is there in development only', async () => {
  const development = await createTestApp(optionsFor(true))
  const page = await development.request('/graphiql')
  expect(page.status).toBe(200)
  expect(await page.text()).toContain('graphiql.min.js')
  expect((await (await createTestApp(options)).request('/graphiql')).status).toBe(404)
})

test('a review arrives on the open subscriptions of its book, until the user signs out', async () => {
  const app = await createTestApp(options)
  const send = (query: string, token = 'token-of-ada') =>
    app.request('/graphql', {
      method: 'POST',
      headers: {
        accept: 'text/event-stream, application/json',
        'content-type': 'application/json',
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ query }),
    })
  const listen = 'subscription { reviewAdded(bookId: "1") { stars text } }'
  // A refusal is a result and no stream.
  expect(await (await send(listen, '')).json()).toMatchObject({
    data: null,
    errors: [{ path: ['reviewAdded'], extensions: { code: 'UNAUTHENTICATED' } }],
  })

  const response = await send(listen)
  expect(response.headers.get('content-type')).toBe('text/event-stream')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  expect((await reader.read()).value).toBe(':\n\n')
  // Two events, and between them one of another book.
  const added = [
    ['1', 5, 'Good'],
    ['2', 1, 'Of another book'],
    ['1', 4, 'Good again'],
  ] as const
  // Once the stream asks for its first event, the method runs and listens.
  const first = reader.read()
  await new Promise((resolve) => setTimeout(resolve, 20))
  for (const [bookId, stars, text] of added) {
    await send(
      `mutation { addReview(bookId: "${bookId}", stars: ${stars}, text: "${text}") { stars } }`,
      'token-of-bob',
    )
  }
  const event = (stars: number, text: string) =>
    `event: next\ndata: ${JSON.stringify({ data: { reviewAdded: { stars, text } } })}\n\n`
  expect((await first).value).toBe(event(5, 'Good'))
  expect((await reader.read()).value).toBe(event(4, 'Good again'))

  // Without `complete`: the client comes again, and the guards refuse it.
  await send('mutation { logout }')
  expect((await reader.read()).done).toBe(true)
  expect(await (await send(listen)).json()).toMatchObject({ data: null })
})

test('only JSON is taken, so a form of another site cannot post a mutation', async () => {
  const app = await createTestApp(options)
  const response = await app.request('/graphql', {
    method: 'POST',
    headers: { authorization: 'Bearer token-of-ada', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'query=mutation{removeBook(id:"1")}',
  })
  expect(response.status).toBe(415)
})

test('the files of the front end are those that the schema gives', () => {
  for (const [name, text] of Object.entries(files())) {
    const kept = readFileSync(new URL(`./web/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
    expect(kept, `${name} is old: run pnpm exec tsx examples/graphql/write-types.ts`).toBe(text)
  }
})

test('the front end asks with objects, and its answers have types', async () => {
  const app = await createTestApp(options)
  let token = ''
  const gql = createGraphqlClient(schema, {
    headers: () => ({ authorization: `Bearer ${token}` }),
    fetch: (url, init) => app.request(url, init),
  })
  expect(await signIn(gql, 'bob', 'wrong')).toBeNull()
  token = (await signIn(gql, 'bob', 'password-of-bob')) ?? ''

  // Bob is no librarian, so who has the book is refused, and the page has the rest.
  expect(await bookPage(gql, '1')).toEqual({
    book: { title: 'Emma', author: { name: 'Jane Austen' }, borrower: null },
    others: [
      { title: 'Emma', author: { name: 'Jane Austen' } },
      { title: 'Persuasion', author: { name: 'Jane Austen' } },
    ],
    refused: ['book.borrower'],
  })

  const error = await gql.mutation({ removeBook: { $: { id: '1' } } }).catch((error: unknown) => error)
  expect(error).toBeInstanceOf(GraphqlError)
  expect(error).toMatchObject({ code: 'FORBIDDEN', data: { removeBook: null } })
})
