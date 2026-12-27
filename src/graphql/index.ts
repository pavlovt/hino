// GraphQL: an endpoint behind Hino's guards, whose resolvers are services. It calls the package `graphql`
// itself: with `@hono/graphql-server` a field that is not nullable and fails is a 500, and refused queries
// go to `console.error`, and no code around the middleware changes that.
import type { GraphQLSchema, ValidationRule } from 'graphql'
import type { Plugin } from '../app.js'
import { checkBodyLimit } from '../http/body-limit.js'
import type { GuardLike } from '../http/guards.js'
import type { Class } from '../metadata.js'
import { checkLimit } from './limits.js'
import { createRouter } from './request.js'

export type { GraphqlCode } from './errors.js'
export { depthLimit } from './limits.js'

export interface GraphqlOptions {
  /** Where the endpoint is, under the app's prefix. Default `graphql`. */
  path?: string
  /** GraphQL's own: from `buildSchema` or from any library. It is not changed. */
  schema: GraphQLSchema
  /**
   * Injectable classes. A method or a property that is a function, and whose name is a field of
   * `Query`, `Mutation` or `Subscription`, answers that field: `(args, c, info)`. `c` is the Hono context.
   */
  resolvers?: Class[]
  /** Guards in front of the endpoint, after the app's `guards`. As `guards` of a mounted router. */
  guards?: GuardLike[]
  /** No guard runs, the app's included. As `public` of a mounted router. */
  public?: boolean
  /** Largest body in bytes. Default 102400 (100 KiB). `false` for none. */
  bodyLimit?: number | false
  /** Deepest nesting of fields. Default 8. `false` for none. */
  maxDepth?: number | false
  /**
   * Most fields of `Query` or `Mutation` that one operation may ask for, each alias counted. Default 10.
   * `false` for none.
   */
  maxRootFields?: number | false
  /** Most tokens in the text of a query. Default 2000. `false` for none. */
  maxTokens?: number | false
  /** Lets a caller read the schema. Default `false`. */
  introspection?: boolean
  /** More rules of GraphQL's `validate`, after the specified ones and Hino's. */
  validationRules?: ValidationRule[]
  /** How many validated queries are kept by their text, up to 8 KiB each. Default 200. `false` for none. */
  cache?: number | false
}

/**
 * A GraphQL endpoint: `createApp({ plugins: [graphql({ schema, resolvers: [Resolvers] })] })`. It takes
 * `POST` with JSON, limits the size and the depth of a query, and gives an error of a resolver the way of
 * an error in a route: logged, and hidden from the client unless it is for them. Needs `graphql` 16.
 */
export function graphql(options: GraphqlOptions): Plugin {
  checkBodyLimit(options.bodyLimit, 'graphql({ bodyLimit })')
  checkLimit(options.maxDepth, 'maxDepth')
  checkLimit(options.maxRootFields, 'maxRootFields')
  checkLimit(options.maxTokens, 'maxTokens')
  checkLimit(options.cache, 'cache')
  const path = options.path ?? 'graphql'
  return {
    name: `graphql:${path}`,
    mount: [{ path, router: () => createRouter(options), guards: options.guards, public: options.public }],
  }
}
