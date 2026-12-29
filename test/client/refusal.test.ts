import { buildSchema, GraphQLError } from 'graphql'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  createClient,
  createGraphqlClient,
  GraphqlError,
  refusalIn,
  refusalOf,
} from '../../src/client/index.js'
import { graphql } from '../../src/graphql/index.js'
import {
  ConflictException,
  Controller,
  createApp,
  Get,
  InternalServerErrorException,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '../../src/index.js'

const issues = [{ path: 'input.title', message: 'Too short' }]
const add = { body: z.object({ title: z.string() }) }

@Controller('books')
class Books {
  @Post('sold', add)
  sold() {
    throw new ConflictException({ reason: 'SOLD_OUT', detail: 'No copy is left' })
  }

  @Get('wrong')
  wrong() {
    throw new UnprocessableEntityException({ detail: 'Some of the values are not right', issues })
  }

  @Get('broken')
  broken() {
    throw new InternalServerErrorException('the password of the database is wrong')
  }

  @Get('busy')
  busy() {
    throw new ServiceUnavailableException('Try later')
  }
}

const schema = buildSchema('type Query { sold: String broken: String own: String ok: String }')

const build = () =>
  createApp({
    controllers: [Books],
    logger: false,
    plugins: [
      graphql({
        schema,
      }),
    ],
  })

const query = schema.getQueryType()!.getFields()
query.sold!.resolve = () => {
  throw new ConflictException({ reason: 'SOLD_OUT', detail: 'No copy is left', issues })
}
query.broken!.resolve = () => {
  throw new Error('the password of the database is wrong')
}
query.own!.resolve = () => {
  throw new GraphQLError('a message with no status')
}
query.ok!.resolve = () => 'yes'

async function clients() {
  const app = await build()
  const send = (url: string, init: RequestInit) => app.hono.request(url, init)
  const routes = createClient<any>(
    {
      books: {
        sold: { method: 'POST', path: '/books/sold' },
        wrong: { method: 'GET', path: '/books/wrong' },
        broken: { method: 'GET', path: '/books/broken' },
        busy: { method: 'GET', path: '/books/busy' },
      },
    },
    { fetch: send },
  ) as any
  return { app, routes, gql: createGraphqlClient({ fetch: send }) }
}

const thrownBy = (call: Promise<unknown>) =>
  call.then(
    () => {
      throw new Error('it did not fail')
    },
    (error: unknown) => error,
  )

describe('refusalOf', () => {
  test('reads what the typed client throws', async () => {
    const { routes } = await clients()
    const sold = await thrownBy(routes.books.sold({ body: { title: 'Dune' } }))
    expect(refusalOf(sold)).toEqual({
      status: 409,
      message: 'No copy is left',
      reason: 'SOLD_OUT',
      issues: [],
    })
    expect(refusalOf(await thrownBy(routes.books.wrong()))).toEqual({
      status: 422,
      message: 'Some of the values are not right',
      issues,
    })
  })

  test('takes the errors of a validation for the issues', async () => {
    const { routes } = await clients()
    const refusal = refusalOf(await thrownBy(routes.books.sold({ body: {} })))
    expect(refusal).toMatchObject({ status: 400, message: 'Request validation failed' })
    expect(refusal?.issues).toEqual([{ in: 'body', path: 'title', message: expect.any(String) }])
  })

  test('reads a response, which can still be read after it', async () => {
    const { app } = await clients()
    const response = await app.hono.request('/books/wrong')
    expect(await refusalIn(response)).toMatchObject({ status: 422, issues })
    expect(await response.json()).toMatchObject({ detail: 'Some of the values are not right' })
    // One that was read before has only its status left.
    expect(await refusalIn(response)).toEqual({ status: 422, message: undefined, issues: [] })
    expect(await refusalIn(new Response('fine'))).toBeUndefined()
    expect(await refusalIn(new Response('down', { status: 502 }))).toBeUndefined()
  })

  test('takes a response that was thrown for no refusal, at once', async () => {
    const { app } = await clients()
    const thrown: unknown = await app.hono.request('/books/wrong')
    expect(refusalOf(thrown)).toBeUndefined()
  })

  test('makes up no message where the server said nothing for a person', async () => {
    const proxy = () =>
      new Response('<h1>413</h1>', { status: 413, headers: { 'content-type': 'text/html' } })
    const bare = { status: 413, message: undefined, issues: [] }
    expect(await refusalIn(proxy())).toEqual(bare)
    const routes = createClient<any>(
      { books: { add: { method: 'POST', path: '/books' } } },
      { fetch: async () => proxy() },
    ) as any
    expect(refusalOf(await thrownBy(routes.books.add()))).toEqual(bare)
    const gql = createGraphqlClient({ fetch: async () => proxy() })
    expect(refusalOf(await thrownBy(gql.send('{ ok }')))).toEqual(bare)
    const faults = [{ message: '', extensions: { status: 400 } }]
    expect(refusalOf(faults)).toEqual({ status: 400, message: undefined, issues: [] })
  })

  test('reads what the GraphQL client throws and gives', async () => {
    const { gql } = await clients()
    const expected = { status: 409, message: 'No copy is left', reason: 'SOLD_OUT', issues }
    const thrown = await thrownBy(gql.send('{ sold }'))
    expect(thrown).toBeInstanceOf(GraphqlError)
    expect(refusalOf(thrown)).toEqual(expected)
    const { errors } = (await gql.send('{ ok sold }', {}, { partial: true })) as any
    expect(refusalOf(errors)).toEqual(expected)
    expect(refusalOf([])).toBeUndefined()
  })

  test('takes the endpoint that has too many subscriptions for a refusal', () => {
    const errors = [{ message: 'Too many open subscriptions', extensions: { code: 'TOO_MANY_REQUESTS' } }]
    expect(refusalOf(errors)).toMatchObject({ status: 429 })
  })

  test('shows nothing of a fault of the server', async () => {
    const { app, routes, gql } = await clients()
    for (const call of [routes.books.broken(), routes.books.busy(), gql.send('{ broken }')]) {
      expect(refusalOf(await thrownBy(call))).toBeUndefined()
    }
    expect(await refusalIn(await app.hono.request('/books/broken'))).toBeUndefined()
  })

  test('says of everything else that it is no refusal', async () => {
    const { gql } = await clients()
    // An error without a status, and a query that could not run.
    for (const call of [gql.send('{ own }'), gql.send('{ nothing }')]) {
      expect(refusalOf(await thrownBy(call))).toBeUndefined()
    }
    for (const thrown of [
      new TypeError('fetch failed'),
      new DOMException('aborted', 'AbortError'),
      undefined,
      null,
      'no',
      { status: 404, detail: 'x' },
    ]) {
      expect(refusalOf(thrown)).toBeUndefined()
    }
  })
})
