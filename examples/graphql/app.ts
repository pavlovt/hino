/**
 * GraphQL with a guard for each field, resolvers that are methods of a class, errors that do not leak, limits
 * on how deep a query may go and on what it may cost, and a subscription. `web/` is a front end whose queries
 * have their types from the schema, by the file that `write-types.ts` makes.
 *
 * Guide: docs/graphql.md
 *
 * Not like Nest: there is no `GraphQLModule`, `@Args()` or `@Context()`. The schema is GraphQL's own, a
 * method gets `(args, c, info)`, and a `@ResolveField()` method the object in front of them. A guard on a
 * field runs once for a request, not for each row. What a `@Subscription()` method yields is the value of the
 * field, and not `{ reviewAdded: review }`.
 */
import { buildSchema } from 'graphql'
import {
  type AppOptions,
  type CanActivate,
  checkValue,
  createApp,
  createContextKey,
  type ExecutionContext,
  Injectable,
  inject,
  NotFoundException,
  Public,
  ROLES_KEY,
  Roles,
  UnauthorizedException,
  UseGuards,
} from 'hinojs'
import { createEvent, EventBus, events, memoryTransport } from 'hinojs/events'
import {
  feed,
  type GraphqlCostOptions,
  graphql,
  Mutation,
  Query,
  ResolveField,
  Resolver,
  Subscription,
  Subscriptions,
} from 'hinojs/graphql'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  name: string
  roles: string[]
}

export const CurrentUser = createContextKey<User>('user')

@Injectable()
export class Sessions {
  private users = new Map<string, User>([
    ['token-of-ada', { name: 'ada', roles: ['librarian'] }],
    ['token-of-bob', { name: 'bob', roles: [] }],
  ])

  private ended = new Set<string>()

  find = (token = '') => (this.ended.has(token) ? undefined : this.users.get(token))

  end = (name: string) => this.ended.add(`token-of-${name}`)

  open(name: string, password: string) {
    const token = `token-of-${name}`
    if (!this.users.has(token) || password !== `password-of-${name}`) {
      throw new UnauthorizedException('Wrong name or password')
    }
    this.ended.delete(token)
    return token
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  private sessions = inject(Sessions)

  canActivate({ c }: ExecutionContext) {
    const user = this.sessions.find(c.req.header('authorization')?.replace(/^Bearer /, ''))
    if (!user) throw new UnauthorizedException('Sign in first')
    CurrentUser.set(c, user)
    return true
  }
}

/** The same guard as for a route. `RolesGuard` of `hinojs/auth` is one that is ready. */
@Injectable()
export class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const needed = context.getMetadata<string[]>(ROLES_KEY)
    return !needed || needed.some((role) => CurrentUser.get(context.c).roles.includes(role))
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
    borrower: String
  }

  type Review {
    bookId: ID!
    stars: Int!
    text: String
  }

  type Query {
    version: String
    me: String
    books(first: Int = 10): [Book!]
    book(id: ID!): Book
    stock(id: ID!): Int
  }

  type Mutation {
    login(name: String!, password: String!): String
    logout: Boolean
    addReview(bookId: ID!, stars: Int!, text: String): Review
    addBook(title: String!, author: String!): Book
    removeBook(id: ID!): Boolean
  }

  type Subscription {
    reviewAdded(bookId: ID!): Review
  }
`

export const schema = buildSchema(typeDefs)

interface Book {
  id: string
  title: string
  writer: string
  borrower: string | null
}

@Injectable()
export class Library {
  private rows: Book[] = [
    { id: '1', title: 'Emma', writer: 'Jane Austen', borrower: 'bob' },
    { id: '2', title: 'Persuasion', writer: 'Jane Austen', borrower: null },
  ]

  page = (first: number) => this.rows.slice(0, first)
  by = (writer: string) => this.rows.filter((row) => row.writer === writer)

  find(id: string) {
    const row = this.rows.find((row) => row.id === id)
    if (!row) throw new NotFoundException(`No book ${id}`)
    return row
  }

  add(title: string, writer: string) {
    const row = { id: String(this.rows.length + 1), title, writer, borrower: null }
    this.rows.push(row)
    return row
  }

  remove(id: string) {
    this.find(id)
    this.rows = this.rows.filter((row) => row.id !== id)
  }
}

/** Fields of `Query` and `Mutation`, and those of `Book` that are not in the row. */
@Resolver('Book')
export class BookResolvers {
  private library = inject(Library)

  @Query('me')
  whoAmI(_args: unknown, c: Context) {
    return CurrentUser.get(c).name
  }

  @Query()
  books({ first }: { first: number }) {
    return this.library.page(first)
  }

  @Query()
  book({ id }: { id: string }) {
    return this.library.find(id)
  }

  @Query()
  stock(): number {
    throw new Error('connect ECONNREFUSED postgres://shop:secret@10.0.0.5/shop')
  }

  @Mutation()
  addBook({ title, author }: { title: string; author: string }) {
    return this.library.add(title, author)
  }

  @Mutation()
  @Roles('librarian')
  removeBook({ id }: { id: string }) {
    this.library.remove(id)
    return true
  }

  // For a query with many books this runs for each: see examples/batching for one call.
  @ResolveField()
  author(book: Book) {
    return { name: book.writer }
  }

  // `fieldGuards` are for the fields of Query and Mutation, so this one names the guard that reads the role.
  @ResolveField()
  @UseGuards(RolesGuard)
  @Roles('librarian')
  borrower(book: Book) {
    return book.borrower
  }
}

@Resolver('Author')
export class AuthorResolvers {
  private library = inject(Library)

  @ResolveField()
  books(author: { name: string }) {
    return this.library.by(author.name)
  }
}

interface Review {
  bookId: string
  stars: number
  text?: string | null
}

const ReviewAdded = createEvent<Review>('review.added')

/** What the schema of GraphQL cannot say. */
const NewReview = z.object({
  bookId: z.string(),
  stars: z.number().min(1).max(5),
  text: z.string().max(500).nullish(),
})

@Resolver()
export class ReviewResolvers {
  private bus = inject(EventBus)
  private library = inject(Library)

  @Mutation()
  async addReview(args: Review) {
    // The client gets each issue in `extensions.errors`.
    const review = checkValue(NewReview, args, { status: 422 })
    this.library.find(review.bookId)
    // With `events({ transport })` every instance hears it, and so do the subscriptions that it has open.
    await this.bus.broadcast(ReviewAdded, review)
    return review
  }

  // The guards of the field run once, at the start. `feed()` stops listening when the stream ends.
  @Subscription()
  async *reviewAdded({ bookId }: { bookId: string }, c: Context) {
    for await (const review of feed<Review>(c, (push) => this.bus.on(ReviewAdded, push))) {
      if (review.bookId === bookId) yield review
    }
  }
}

@Resolver()
export class SessionResolvers {
  private sessions = inject(Sessions)
  private subscriptions = inject(Subscriptions)

  /** No guard runs for an event, so what the user still has open is cut here. */
  @Mutation()
  async logout(_args: unknown, c: Context) {
    const { name } = CurrentUser.get(c)
    this.sessions.end(name)
    await this.subscriptions.disconnect(name)
    return true
  }
}

/** What everybody may ask for. */
@Resolver()
@Public()
export class OpenResolvers {
  private sessions = inject(Sessions)

  @Query()
  version() {
    return '1.4.0'
  }

  @Mutation()
  login({ name, password }: { name: string; password: string }) {
    return this.sessions.open(name, password)
  }
}

/** In a constant of their own, so that a test can measure the queries of the front end with `graphqlCost()`. */
export const limits = {
  maxDepth: 6,
  // A field costs 1, and a list what is asked of each item, as many times as it has items.
  cost: {
    max: 500,
    fields: { 'Query.books': { size: 'first', most: 50 }, 'Author.books': { size: 20 } },
  },
} satisfies GraphqlCostOptions

export const optionsFor = (development: boolean) =>
  ({
    plugins: [
      events(),
      // It takes JSON by `POST` only, hides what is not for the client, and logs it.
      graphql({
        schema,
        resolvers: [BookResolvers, AuthorResolvers, ReviewResolvers, SessionResolvers, OpenResolvers],
        // No guard in front of the endpoint, since `login` is behind it: each field has its own.
        public: true,
        fieldGuards: [AuthGuard, RolesGuard],
        // For one instance. With more, `redisTransport()` carries `disconnect()` and the events to all.
        subscriptions: { caller: (c) => CurrentUser.get(c).name, transport: memoryTransport() },
        ...limits,
        // GraphiQL at `/graphiql`: type {"authorization": "Bearer token-of-ada"} under "Headers".
        introspection: development,
        ui: development && 'graphiql',
      }),
    ],
    // Every field of Query, Mutation and Subscription has a guard or `@Public()`, or the app does not start.
    requireGuards: true,
  }) satisfies AppOptions

export const options = optionsFor(process.env.NODE_ENV === 'development')

export const buildApp = () => createApp(options)
