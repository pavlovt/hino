import { createContextKey } from './http/context-key.js'

/**
 * The GraphQL operation of a request, for the span of `hinojs/otel`. Set by `hinojs/graphql`. Here, so
 * that neither entry imports the other.
 */
export const OPERATION = createContextKey<{ type: string; name: string | undefined }>('hino.operation')
