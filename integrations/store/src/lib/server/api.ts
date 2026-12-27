// A stand-in for the API of the store: the real schema comes with step 2 of M49. Vite
// compiles this file as a part of the app, decorators included.
import { buildSchema } from 'graphql'
import { createApp, Injectable } from 'hinojs'
import { graphql } from 'hinojs/graphql'
import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'

const schema = buildSchema(`
  type Product {
    id: ID!
    name: String!
  }

  type Query {
    viewer: String
    products: [Product!]!
  }
`)

@Injectable()
class Resolvers {
  viewer = (_: unknown, c: Context) => getCookie(c, 'session') ?? null

  products = () => [
    { id: '1', name: 'Kettle' },
    { id: '2', name: 'Teapot' },
  ]
}

const start = () =>
  createApp({
    prefix: 'api',
    plugins: [graphql({ schema, resolvers: [Resolvers], public: true })],
  })

let app: ReturnType<typeof start> | undefined

export const api = () => (app ??= start())
