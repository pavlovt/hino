/**
 * GraphQL behind a guard, with resolvers that are a service, errors that do not leak, and a limit on
 * how deep a query may go.
 *
 * Guide: docs/graphql.md
 *
 * Not like Nest: there is no `@Resolver()`, `@Query()` or `GraphQLModule`. The schema is GraphQL's own,
 * and a resolver is a method that gets the Hono context as its second argument.
 */
import { buildSchema } from 'graphql'
import {
  type AppOptions,
  type CanActivate,
  createApp,
  createContextKey,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  inject,
  NotFoundException,
  UnauthorizedException,
} from 'hinojs'
import { graphql } from 'hinojs/graphql'
import type { Context } from 'hono'

interface User {
  name: string
  roles: string[]
}

export const CurrentUser = createContextKey<User>('user')

@Injectable()
export class AuthGuard implements CanActivate {
  private users = new Map<string, User>([
    ['token-of-ada', { name: 'ada', roles: ['admin'] }],
    ['token-of-bob', { name: 'bob', roles: [] }],
  ])

  canActivate(context: ExecutionContext) {
    const token = context.c.req.header('authorization')?.replace(/^Bearer /, '')
    const user = token ? this.users.get(token) : undefined
    if (!user) throw new UnauthorizedException('Sign in first')
    CurrentUser.set(context.c, user)
    return true
  }
}

const typeDefs = `
  type Author {
    name: String!
    books: [Book!]!
  }

  type Book {
    id: ID!
    title: String!
    author: Author!
  }

  type Query {
    me: String!
    books: [Book!]!
    book(id: ID!): Book
    stock(id: ID!): Int
  }

  type Mutation {
    addBook(title: String!, author: String!): Book
    removeBook(id: ID!): Boolean
  }
`

@Injectable()
export class Library {
  private rows = [
    { id: '1', title: 'Emma', author: 'Jane Austen' },
    { id: '2', title: 'Persuasion', author: 'Jane Austen' },
  ]

  all = () => this.rows.map((row) => this.book(row))

  find(id: string) {
    const row = this.rows.find((row) => row.id === id)
    if (!row) throw new NotFoundException(`No book ${id}`)
    return this.book(row)
  }

  add(title: string, author: string) {
    const row = { id: String(this.rows.length + 1), title, author }
    this.rows.push(row)
    return this.book(row)
  }

  remove(id: string) {
    this.find(id)
    this.rows = this.rows.filter((row) => row.id !== id)
  }

  // `books` is a function, so it runs only for a query that asks for it.
  private book(row: { id: string; title: string; author: string }): object {
    return {
      id: row.id,
      title: row.title,
      author: {
        name: row.author,
        books: () =>
          this.rows.filter((other) => other.author === row.author).map((other) => this.book(other)),
      },
    }
  }
}

/**
 * The fields of `Query` and `Mutation`: each is answered by the method of its name, which gets the
 * arguments of the field and the Hono context.
 */
@Injectable()
export class Resolvers {
  private library = inject(Library)

  me = (_: unknown, c: Context) => CurrentUser.get(c).name
  books = () => this.library.all()
  book = ({ id }: { id: string }) => this.library.find(id)

  stock = (): number => {
    throw new Error('connect ECONNREFUSED postgres://shop:secret@10.0.0.5/shop')
  }

  addBook = ({ title, author }: { title: string; author: string }) => this.library.add(title, author)

  removeBook = ({ id }: { id: string }, c: Context) => {
    if (!CurrentUser.get(c).roles.includes('admin'))
      throw new ForbiddenException('Only an admin removes books')
    this.library.remove(id)
    return true
  }
}

export const options = {
  guards: [AuthGuard],
  // The plugin takes JSON by `POST` only, hides what is not for the client, and logs it.
  plugins: [graphql({ schema: buildSchema(typeDefs), resolvers: [Resolvers], maxDepth: 6 })],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)
