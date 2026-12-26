# GraphQL

Hino has no GraphQL module, and does not plan one. Hono has a middleware for it,
[`@hono/graphql-server`](https://github.com/honojs/middleware/tree/main/packages/graphql-server),
and Hino mounts it behind its guards, with resolvers that use its services. This page shows
how, says what the middleware leaves open, and has the few functions that close it.

It was tried with `@hono/graphql-server` 0.7.4 and `graphql` 16.15 on 2026-12-26. The
[graphql example](../examples/graphql/app.ts) is everything on this page as one app with a
test.

```sh
pnpm add @hono/graphql-server graphql@16
```

Install the major version of `graphql` that the middleware depends on, which is 16 for 0.7.
`graphql` refuses a schema that another copy of itself has made, so the application and the
middleware must load the same one.

## What works as it is, and what does not

| | |
|---|---|
| The endpoint behind Hino's guards | works, with `mount` |
| Services in resolvers | work: the router is made at boot and can `inject()` |
| The signed-in user in a resolver | works: a resolver gets the Hono context |
| A refusal by a guard | a problem document with `401` or `403`, before GraphQL runs |
| An error thrown in a resolver | **its message goes to the client, and nothing is logged** |
| A field that is not nullable and fails | **the whole answer is a `500`** |
| A query sent as an HTML form | **accepted**, so another site can post one with the user's cookies |
| Depth or cost of a query | **no limit** |
| Reading the schema (introspection) | **open** |
| Subscriptions | not there; use [`@Sse()`](streaming.md) or [`@Socket()`](websockets.md) |
| The OpenAPI document, MCP tools, the typed client | do not see it: they are made from controllers |

So it needs no wrapper to run, and it needs four small pieces of your own before it meets
the public: errors, forms, limits and the body size. They are below, about 60 lines together.

## Mount it

A Hono router goes in [`mount`](controllers.md#a-router-behind-guards), where guards run
before it. Give `router` as a function: it runs once at boot, when the services exist.

```ts
import { graphqlServer } from '@hono/graphql-server'
import { buildSchema } from 'graphql'

const typeDefs = `
  type Book {
    id: ID!
    title: String!
  }

  type Query {
    me: String!
    books: [Book!]!
    book(id: ID!): Book
  }

  type Mutation {
    removeBook(id: ID!): Boolean
  }
`

function graphqlRouter() {
  const resolvers = inject(Resolvers)
  const server = graphqlServer({
    schema: buildSchema(typeDefs),
    rootResolver: () => resolvers,
  })
  return new Hono().post('/', server)
}

const app = await createApp({
  controllers,
  guards: [AuthGuard],
  mount: [{ path: 'graphql', router: graphqlRouter }],
  requireGuards: true,
})
```

The app's guards run first, then those of the mount (`guards: [AdminGuard]`), and
`public: true` runs none. `app.mounts()` lists the endpoint with its guards; `app.routes()`
does not, since it is no controller route.

Only `POST` is registered. The middleware also answers `GET` with the query in the URL, where
every log and proxy keeps it.

## Resolvers are a service

`rootResolver` returns the object whose methods answer the fields of `Query` and `Mutation`.
Make it a class, and it injects like any other. GraphQL calls a method with the arguments of
the field, and then with the Hono context:

```ts
import type { Context } from 'hono'

@Injectable()
class Resolvers {
  private library = inject(Library)

  me = (_: unknown, c: Context) => CurrentUser.get(c).name
  books = () => this.library.all()
  book = ({ id }: { id: string }) => this.library.find(id)

  removeBook = ({ id }: { id: string }, c: Context) => {
    if (!CurrentUser.get(c).roles.includes('admin')) {
      throw new ForbiddenException('Only an admin removes books')
    }
    this.library.remove(id)
    return true
  }
}
```

- **Who the caller is:** a guard of the mount sets it with a key from `createContextKey`, as
  for a controller, and the resolver reads it from the context. See
  [Guards](guards.md).
- **Who may do what:** guards decide for the endpoint as a whole. `@Roles()` and `@Public()`
  belong to controller routes and do not reach a field, so a field that not everybody may
  ask for checks in its resolver, as `removeBook` does.
- **Arguments** are checked by GraphQL against the schema. Hino's schemas are not involved.
- **Fields of other types**, such as `Book.author`, are read from the object that the
  resolver returned. Where one is a function, GraphQL calls it, and only for a query that
  asks for it.

## Errors

GraphQL catches what a resolver throws and answers `200` with the error's message in
`errors`. Hino never sees the error: it is not logged, and a message of a driver, with a
host name or a password in it, reaches the client as it is.

`hideErrors` wraps every resolver of the schema. One of Hino's exceptions below `500` keeps
its message and gets a code that a client can test. Anything else is logged and answered as
"Internal error":

```ts
import { defaultFieldResolver, GraphQLError, GraphQLObjectType, type GraphQLSchema } from 'graphql'

const codes: Record<number, string> = { 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND' }

function hideErrors(schema: GraphQLSchema, logger: Logger): GraphQLSchema {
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
```

```ts no-check
schema: hideErrors(buildSchema(typeDefs), inject(Logger)),
```

It changes the schema it is given, so build a schema for each app, as above, and not one for
the module.

A `NotFoundException` in `book` is then answered so:

```json
{
  "data": { "book": null },
  "errors": [
    { "message": "No book 9", "path": ["book"], "extensions": { "code": "NOT_FOUND", "status": 404 } }
  ]
}
```

**Make a field that can fail nullable.** When a field marked `!` fails, GraphQL has nothing
to put in its place and gives up its parent, up to `data` itself, and the middleware answers
an answer without `data` with a `500`. A missing book would then look like a broken server
to every monitor. That is why the schema above has `book(id: ID!): Book` and not `Book!`.

What the middleware refuses itself (a query with a syntax error, an unknown field) is a
`400` with `errors`, and it writes the error to `console.error`, not to Hino's logger. That
cannot be switched off.

## Only JSON, and a body limit

The middleware reads a query from `application/x-www-form-urlencoded` too. A form on any
site can post that with the user's cookies, and a mutation would run. With tokens in a header
this does no harm; with cookies it is CSRF. Take JSON only, which a form cannot send:

```ts
import type { MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

const jsonOnly: MiddlewareHandler = async (c, next) => {
  if (!c.req.header('content-type')?.startsWith('application/json')) {
    return c.json({ errors: [{ message: 'Send the query as application/json' }] }, 415)
  }
  await next()
}

const router = new Hono().post('/', bodyLimit({ maxSize: 100 * 1024 }), jsonOnly, server)
```

The app's `bodyLimit` does not cover a mounted router, so the router has Hono's.

## Limits on a query

One request can ask for books, their authors, the authors' books, and so on, as deep as it
likes. `validationRules` takes rules that refuse a query before it runs. This one counts how
deep the fields are nested, through fragments too:

```ts
import {
  type ASTVisitor,
  type FragmentDefinitionNode,
  GraphQLError,
  Kind,
  type SelectionSetNode,
  type ValidationContext,
} from 'graphql'

function depthLimit(most: number) {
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
```

```ts no-check
import { NoSchemaIntrospectionCustomRule } from 'graphql'

graphqlServer({
  schema,
  rootResolver: () => resolvers,
  // In production nobody reads the schema from the endpoint.
  validationRules: [depthLimit(6), ...(production ? [NoSchemaIntrospectionCustomRule] : [])],
})
```

Depth is not cost: a flat query for a list of a million rows passes. Limit lists in the
resolvers, with a `first` argument that has a largest value. A
[rate limit](rate-limiting.md) on the endpoint counts requests, and each may hold many
operations' worth of work.

## Testing

Through `createTestApp`, like any route:

```ts
const app = await createTestApp(options)
const response = await app.request('/graphql', {
  method: 'POST',
  headers: { authorization: 'Bearer token-of-ada', 'content-type': 'application/json' },
  body: JSON.stringify({ query: '{ books { title } }' }),
})
expect(await response.json()).toEqual({ data: { books: [{ title: 'Emma' }] } })
```

**Vitest needs one line.** `graphql` 16 has a CommonJS build and an ES build. Vite gives your
test the ES one and Node gives the middleware the other, and the first query fails with
"Cannot use GraphQLSchema from another module or realm". Let Vite load the middleware as
well:

```ts no-check
// vitest.config.ts
export default defineConfig({
  test: { server: { deps: { inline: ['@hono/graphql-server'] } } },
})
```

Started with `node` or `tsx`, both get the same build and nothing is needed.

## What stays different from a controller

- **One route for everything.** The access log, a trace and a rate limit see
  `POST /graphql`, whatever the operation was.
- **Errors are not problem documents.** A refusal by a guard is one, since it comes before
  GraphQL. Everything after is `{ "errors": [...] }`, mostly with `200`.
- **No contract in Hino.** The schema is GraphQL's, so the OpenAPI document, the MCP tools
  and the typed client do not have these operations. A client uses the schema itself.
- **`@Idempotent()`, `@RateLimit()`, `@Use()` and `@Roles()`** are for controller routes.
  What they do for a route is done here on the router as middleware, or in the resolver.

When an application has a handful of operations for its own front end, controllers with the
[typed client](client.md) give the same types with all of Hino around them. GraphQL earns
its place where clients you do not write choose their own fields.

## Example

The [graphql example](../examples/graphql/app.ts) has the endpoint behind a guard, the
resolvers as a service, `hideErrors`, `depthLimit` and the JSON check, with a test for each.

All the examples are described in [Examples](examples.md).
