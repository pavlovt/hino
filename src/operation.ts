import { createContextKey } from './http/context-key.js'

/**
 * The GraphQL operation of a request, for the span of `hinojs/otel`. Set by `hinojs/graphql`. Here, so
 * that neither entry imports the other.
 */
export const OPERATION = createContextKey<{ type: string; name: string | undefined }>('hino.operation')

/**
 * What the `permissions` rule of `hinojs/auth` answered for the caller of a request, pending or there. Here for the
 * same reason: a mutation of `hinojs/graphql` drops it before each of its fields, as it does with its guards.
 */
export const PERMISSIONS_HELD = createContextKey<Promise<unknown> | undefined>('hino.auth.permissions')
