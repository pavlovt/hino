// The one client for the store's GraphQL endpoint, and what a page does with an error of it.
import { createGraphqlClient, type GraphqlCallOptions, refusalOf } from 'hinojs/client'
import { schema } from './graphql-schema.ts'

export const gql = createGraphqlClient(schema, { path: '/api/graphql' })

/** What a `load` or a form action gives to an operation: `{ fetch }` of its event. */
export type Call = Pick<GraphqlCallOptions, 'fetch' | 'headers' | 'signal'>

/** What a form shows of an error. */
export interface Refusal {
  message: string
  /** Why, as SCHEMA.md of `store-api` lists it: `PAYMENT_REFUSED`. */
  reason?: string
  /** One for each value that is not right. `path` starts at the argument: `input.address.postcode`. */
  issues: { path: string; message: string }[]
}

/**
 * What the store refused, with its status: of what an operation threw, or of the `errors` that one with `partial`
 * gives. Undefined when the fault is the server's.
 */
export function refusedBy(thrown: unknown): { status: number; refusal: Refusal } | undefined {
  const found = refusalOf(thrown)
  if (!found) return undefined
  const { status, message = 'The store did not accept it', reason, issues } = found
  return { status, refusal: { message, reason, issues } }
}

/** The same for a `catch`. Anything else is thrown again. */
export function refused(thrown: unknown) {
  const found = refusedBy(thrown)
  if (!found) throw thrown
  return found
}
