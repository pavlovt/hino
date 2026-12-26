/**
 * GraphQL: `@hono/graphql-server` mounted behind a guard, with resolvers that are a service,
 * errors that do not leak, and a limit on how deep a query may go.
 *
 * Guide: docs/graphql.md
 *
 * Not like Nest: there is no `@Resolver()`, `@Query()` or `GraphQLModule`. The schema is
 * GraphQL's own, the endpoint is a Hono router in `mount`, and a resolver is a method that
 * gets the Hono context as its second argument.
 */
import { graphqlServer } from '@hono/graphql-server'
import {
  type ASTVisitor,
  buildSchema,
  defaultFieldResolver,
  type FragmentDefinitionNode,
  GraphQLError,
  GraphQLObjectType,
  type GraphQLSchema,
  Kind,
  NoSchemaIntrospectionCustomRule,
  type SelectionSetNode,
  type ValidationContext,
} from 'graphql'
import {
  type AppOptions,
  type CanActivate,
  createApp,
  createContextKey,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  inject,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from 'hinojs'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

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
 * The fields of `Query` and `Mutation`. GraphQL calls each with the arguments of the field
 * and with the Hono context, which `graphqlServer` passes on.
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

const codes: Record<number, string> = { 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND' }

/**
 * GraphQL sends the message of whatever a resolver throws to the client, and logs nothing.
 * This wraps every resolver of the schema: one of Hino's exceptions below 500 keeps its
 * message and gets a code, anything else is logged and answered as "Internal error".
 */
export function hideErrors(schema: GraphQLSchema, logger: Logger): GraphQLSchema {
  for (const type of Object.values(schema.getTypeMap())) {
    if (!(type instanceof GraphQLObjectType) || type.name.startsWith('__')) continue
    for (const field of Object.values(type.getFields())) {
      const resolve = field.resolve ?? defaultFieldResolver
      field.resolve = async (source, args, context, info) => {
        try {
          return await resolve(source, args, context, info)
        } catch (error) {
          if (error instanceof GraphQLError) throw error
          if (error instanceof HttpException && error.status < 500) {
            throw new GraphQLError(error.message, {
              extensions: { code: codes[error.status] ?? 'BAD_REQUEST', status: error.status },
            })
          }
          logger.error('A GraphQL resolver failed', { field: `${type.name}.${field.name}`, error })
          throw new GraphQLError('Internal error', { extensions: { code: 'INTERNAL' } })
        }
      }
    }
  }
  return schema
}

/** A validation rule: a query whose fields are nested deeper than `most` is refused before it runs. */
export function depthLimit(most: number) {
  return (context: ValidationContext): ASTVisitor => {
    const fragments = new Map<string, FragmentDefinitionNode>()
    for (const definition of context.getDocument().definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition)
    }
    // `inside` holds the fragments on the way down, so a fragment that spreads itself ends.
    const depthOf = (set: SelectionSetNode | undefined, inside: ReadonlySet<string>): number => {
      let depth = 0
      for (const selection of set?.selections ?? []) {
        if (selection.kind === Kind.FIELD) {
          depth = Math.max(depth, 1 + depthOf(selection.selectionSet, inside))
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
          depth = Math.max(depth, depthOf(selection.selectionSet, inside))
        } else if (!inside.has(selection.name.value)) {
          const fragment = fragments.get(selection.name.value)
          depth = Math.max(depth, depthOf(fragment?.selectionSet, new Set(inside).add(selection.name.value)))
        }
      }
      return depth
    }
    return {
      OperationDefinition(node) {
        const depth = depthOf(node.selectionSet, new Set())
        if (depth > most) {
          context.reportError(new GraphQLError(`The query is ${depth} fields deep, and ${most} is the most`))
        }
      },
    }
  }
}

/** A form can be posted from any site with the user's cookies, so only JSON is taken. */
const jsonOnly: MiddlewareHandler = async (c, next) => {
  if (!c.req.header('content-type')?.startsWith('application/json')) {
    return c.json({ errors: [{ message: 'Send the query as application/json' }] }, 415)
  }
  await next()
}

/** The router is made at boot, when the services exist, so it can `inject()`. */
function graphqlRouter(options: { introspection: boolean }) {
  const resolvers = inject(Resolvers)
  const server = graphqlServer({
    // A schema for each app: `hideErrors` changes the one it is given.
    schema: hideErrors(buildSchema(typeDefs), inject(Logger)),
    rootResolver: () => resolvers,
    validationRules: [depthLimit(6), ...(options.introspection ? [] : [NoSchemaIntrospectionCustomRule])],
  })
  // The app's `bodyLimit` does not cover a mounted router. Only POST: a query in the URL is in every log.
  return new Hono().post('/', bodyLimit({ maxSize: 100 * 1024 }), jsonOnly, server)
}

export const options = {
  guards: [AuthGuard],
  mount: [{ path: 'graphql', router: () => graphqlRouter({ introspection: false }) }],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)
