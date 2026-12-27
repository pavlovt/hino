// The one client for the store's GraphQL endpoint, and what a page does with an error of it.
import { createGraphqlClient, type GraphqlCallOptions, GraphqlError, type GraphqlFault } from 'hinojs/client'
import { schema } from './graphql-schema.ts'

export const gql = createGraphqlClient(schema, { path: '/api/graphql' })

/** What a `load` or a form action gives to an operation: `{ fetch }` of its event. */
export type Call = Pick<GraphqlCallOptions, 'fetch' | 'headers' | 'signal'>

/** The arguments of a field: `Args<Query, 'products'>`. */
export type Args<T extends { $?: object }, K extends keyof NonNullable<T['$']>> = NonNullable<T['$']>[K]

/** What a form shows of an error. */
export interface Refusal {
  message: string
  /** Why, as SCHEMA.md of `store-api` lists it: `PAYMENT_REFUSED`. */
  reason?: string
  /** One for each value that is not right. `path` starts at the argument: `input.address.postcode`. */
  issues: { path: string; message: string }[]
}

/**
 * What the store refused, with the status of its first error. Undefined when the fault is the server's. For an
 * operation with `partial`, whose errors are not thrown.
 */
export function refusedBy([fault]: GraphqlFault[]): { status: number; refusal: Refusal } | undefined {
  const { status, reason, issues = [] } = (fault?.extensions ?? {}) as { status?: number } & Partial<Refusal>
  if (!fault || status === undefined || status < 400 || status >= 500) return undefined
  return { status, refusal: { message: fault.message, reason, issues } }
}

/** The same for what an operation threw. Anything else is thrown again. */
export function refused(thrown: unknown) {
  const found = thrown instanceof GraphqlError ? refusedBy(thrown.errors) : undefined
  if (!found) throw thrown
  return found
}
