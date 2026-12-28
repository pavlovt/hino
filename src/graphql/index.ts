// GraphQL: an endpoint behind Hino's guards, whose resolvers are services. It calls the package `graphql`
// itself: with `@hono/graphql-server` a field that is not nullable and fails is a 500, and refused queries
// go to `console.error`, and no code around the middleware changes that.
import type { GraphQLSchema, ValidationRule } from 'graphql'
import type { App, Plugin } from '../app.js'
import { checkBodyLimit } from '../http/body-limit.js'
import type { GuardLike } from '../http/guards.js'
import type { Class } from '../metadata.js'
import type { CostOptions } from './cost.js'
import { checkLimit } from './limits.js'
import { addPage } from './page.js'
import { createRouter } from './request.js'
import type { GraphqlScalar } from './scalars.js'
import { openStreams, type SubscriptionOptions, subscriptionSettings } from './subscriptions.js'

export type { GraphqlCode } from './codes.js'
export type { CostOptions, FieldCost } from './cost.js'
export {
  Mutation,
  Query,
  ResolveField,
  Resolver,
  type RootFieldDecorator,
  Subscription,
  type TypeFieldDecorator,
} from './decorators.js'
export { type GraphqlFieldInfo, graphqlFields } from './fields.js'
export { depthLimit } from './limits.js'
export {
  type GraphqlCost,
  type GraphqlCostOptions,
  type GraphqlRefusal,
  graphqlCost,
} from './measure.js'
export type { GraphqlScalar } from './scalars.js'
export { feed, type SubscriptionOptions, Subscriptions, signalOf } from './subscriptions.js'
export { createGraphqlTypes, type GraphqlTypesOptions } from './types.js'

export interface GraphqlOptions {
  /** Where the endpoint is, under the app's prefix. Default `graphql`. */
  path?: string
  /** GraphQL's own: from `buildSchema` or from any library. It is not changed. */
  schema: GraphQLSchema
  /**
   * The functions of the scalars of your own, by the name of the scalar: `{ Money: { parseValue } }`. A schema of
   * `buildSchema` has only their names, and takes any value for them. The endpoint then works with a copy of the
   * schema, so `info.schema` is not the object that you gave. A name that the schema does not have stops the boot.
   */
  scalars?: Readonly<Record<string, GraphqlScalar>>
  /**
   * Classes with `@Resolver()`, whose decorated methods answer fields and may have guards of their own. Or
   * injectable classes without it: there a method or a property that is a function, and whose name is a field
   * of `Query`, `Mutation` or `Subscription`, answers that field: `(args, c, info)`. `c` is the Hono context.
   */
  resolvers?: Class[]
  /** Guards in front of the endpoint, after the app's `guards`. As `guards` of a mounted router. */
  guards?: GuardLike[]
  /** No guard runs in front of the endpoint, the app's included. As `public` of a mounted router. */
  public?: boolean
  /**
   * Guards for each field of `Query`, `Mutation` and `Subscription` that is not `@Public()`, in front of the
   * field's own. They run once for a request and a field, in a mutation again for each of its fields, and a refusal
   * is the error of that field. Not for a field of another type, and not for reading the schema: with `introspection` that is as open as the endpoint.
   */
  fieldGuards?: GuardLike[]
  /** Largest body in bytes. Default 102400 (100 KiB). `false` for none. */
  bodyLimit?: number | false
  /** Deepest nesting of fields. Default 8. `false` for none. Reading the schema may always be 15 deep. */
  maxDepth?: number | false
  /**
   * Most fields of `Query` or `Mutation` that one operation may ask for, each alias counted. Default 10.
   * `false` for none.
   */
  maxRootFields?: number | false
  /**
   * Most fields that one operation may ask for on all its levels, with each alias, and with what a fragment asks for at
   * each place where it is spread. Default 2000. `false` for none. It brings what bounds reading the schema with
   * `introspection`: 250 fields without aliases, whatever the number here is.
   */
  maxFields?: number | false
  /** Most tokens in the text of a query. Default 2000. `false` for none. */
  maxTokens?: number | false
  /** What a query may cost, by the fields and the sizes of the lists that it asks for. Default: no limit. */
  cost?: CostOptions
  /**
   * Runs the subscriptions of the schema, as server-sent events in the way of the package `graphql-sse`: one
   * `POST` with `Accept: text/event-stream` is one subscription. Default `false`: each is refused with a 400.
   */
  subscriptions?: boolean | SubscriptionOptions
  /** Lets a caller read the schema. Default `false`. */
  introspection?: boolean
  /** More rules of GraphQL's `validate`, after the specified ones and Hino's. */
  validationRules?: ValidationRule[]
  /** How many validated queries are kept by their text, up to 8 KiB each. Default 200. `false` for none. */
  cache?: number | false
  /**
   * Path of a GraphiQL page to try queries in, for example `graphiql`. It is outside the app's prefix and
   * its guards, and needs `introspection: true`. Default: no page.
   */
  ui?: string | false
  /**
   * Where the page gets `react.production.min.js`, `react-dom.production.min.js`, `graphiql.min.js` and
   * `graphiql.min.css` from: a path or URL without the names, for example `/graphiql-files`. Default: one
   * fixed version of each from jsDelivr, which the browser runs only when it is unchanged.
   */
  uiAssets?: string
  /**
   * Allows `ui` where `NODE_ENV` is exactly `production`. Without it the boot stops there. Where the variable
   * is not set, as on Workers, nothing stops: set `ui` in development only.
   */
  uiInProduction?: boolean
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
  checkLimit(options.maxFields, 'maxFields')
  checkLimit(options.maxTokens, 'maxTokens')
  checkLimit(options.cache, 'cache')
  const events = subscriptionSettings(options.subscriptions)
  const path = options.path ?? 'graphql'
  return {
    name: `graphql:${path}`,
    mount: [{ path, router: () => createRouter(options), guards: options.guards, public: options.public }],
    setup: (app) => addPage(app, path, options),
    ...(events && {
      // For the streams that are counted by address.
      readsAddress: true,
      start: (app: App) => openStreams(app).connect(),
      startOnDemand: (app: App) => openStreams(app).connectOnDemand(),
      stop: (app: App) => openStreams(app).leave(),
    }),
  }
}
