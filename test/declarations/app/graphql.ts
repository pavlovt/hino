// The GraphQL entries and the clients. `schema` is as `createGraphqlTypes` writes it.
import type { App } from 'hinojs'
import { createClient, createGraphqlClient, type GraphqlSchema } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import {
  createGraphqlTypes,
  depthLimit,
  feed,
  graphql,
  graphqlFields,
  Mutation,
  Query,
  ResolveField,
  Subscription,
  signalOf,
} from 'hinojs/graphql'
import { createOpenApiDocument } from 'hinojs/openapi'
import type { Context } from 'hono'

export interface QueryType {
  __typename: 'Query'
  books: Book[]
}
export interface Book {
  __typename: 'Book'
  title: string
}
export interface Schema {
  query: QueryType
}
export const schema: GraphqlSchema<Schema> = {
  query: 'Query',
  types: { Query: { books: ['Book'] } },
}

export const gql = createGraphqlClient(schema, { baseUrl: 'https://api.example.com' })
export const answer = () => gql.query({ books: { title: true } })
export const client = createClient({} as never)
export const manifest = (app: App) => createClientManifest(app, {})
export const types = createGraphqlTypes(undefined as never)
export const document = (app: App) => createOpenApiDocument(app, { info: { title: 'app', version: '1' } })
export const plugin = graphql({ schema: undefined as never })
export const limit = depthLimit(5)
export const fields = (app: App) => graphqlFields(app)
export const query = Query()
export const mutation = Mutation()
export const subscription = Subscription()
export const resolve = ResolveField()
export const events = (c: Context) => feed<{ id: string }>(c, () => () => {})
export const signal = (c: Context) => signalOf(c)
