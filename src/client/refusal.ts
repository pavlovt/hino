// One reader for every way that Hino refuses a call: a problem document, and the `errors` of GraphQL.

import type { GraphqlFault } from './graphql.js'
import { ClientError, problemIn } from './shared.js'

/** What is wrong with one value. */
export interface RefusalIssue {
  /** Dotted path of the value: inside its part of the request, or as the application gave it. */
  path: string
  message: string
  /** Which part of the request, in an answer to one that failed its schemas: `body`, `query`. */
  in?: string
}

/** A call that the server refused, with a status from 400 to 499. */
export interface Refusal {
  status: number
  /**
   * What the server said for a person: the `detail` of the problem document, else its `title`, or the message
   * of the GraphQL error. `undefined` when it said nothing, as with a proxy's own `413`: show a text of your own.
   */
  message: string | undefined
  /** The `reason` that the application put beside the message: `PAYMENT_REFUSED`. */
  reason?: string
  /** One for each value that is not right: the `issues` of the answer, else the `errors` of a validation. */
  issues: RefusalIssue[]
}

const isRefusal = (status: unknown): status is number =>
  typeof status === 'number' && status >= 400 && status < 500

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

const isIssue = (issue: unknown): issue is RefusalIssue => {
  const { path, message } = (issue ?? {}) as Partial<RefusalIssue>
  return typeof path === 'string' && typeof message === 'string'
}

/** A problem document and the `extensions` of a GraphQL error keep the same things under the same names. */
function refusal(status: number, message: string | undefined, kept: Record<string, unknown>): Refusal {
  const { reason, issues, errors } = kept
  const list = Array.isArray(issues) ? issues : Array.isArray(errors) ? errors : []
  return {
    status,
    message,
    ...(typeof reason === 'string' ? { reason } : {}),
    issues: list.filter(isIssue),
  }
}

function ofProblem(status: number, problem: ClientError['problem']): Refusal | undefined {
  if (!isRefusal(status)) return undefined
  const message = textOf(problem?.detail) ?? textOf(problem?.title)
  return refusal(status, message, problem ?? {})
}

/** By the first error, as the `message` and the `code` of a `GraphqlError` are. */
function ofFaults(faults: unknown[]): Refusal | undefined {
  const { message, extensions } = (faults[0] ?? {}) as Partial<GraphqlFault>
  // The endpoint refuses too many open subscriptions before there is a resolver to give a status.
  const status = extensions?.status ?? (extensions?.code === 'TOO_MANY_REQUESTS' ? 429 : undefined)
  if (!isRefusal(status)) return undefined
  return refusal(status, textOf(message), extensions ?? {})
}

/**
 * What the server refused: its status, its message for a person, its `reason` and the `issues` of the values.
 * `undefined` for everything else, which is nothing to show as it is: an answer of 500 or more, a network error,
 * an abort, a `GraphQLError` without a status, and whatever else was thrown.
 *
 * It takes what `createClient()` and `createGraphqlClient()` throw, and the `errors` that a call with `partial`
 * gives. A `Response` is no refusal here: read one with `refusalIn()`.
 *
 *     catch (thrown) {
 *       const refusal = refusalOf(thrown)
 *       if (!refusal) throw thrown
 *       show(refusal.message ?? 'That was not accepted')
 *     }
 */
export function refusalOf(thrown: unknown): Refusal | undefined {
  if (Array.isArray(thrown)) return ofFaults(thrown)
  if (!(thrown instanceof ClientError)) return undefined
  // A `GraphqlError`: its own status is that of the HTTP answer, which is 200 for a field that was refused.
  const { errors } = thrown as { errors?: unknown }
  return Array.isArray(errors) ? ofFaults(errors) : ofProblem(thrown.status, thrown.problem)
}

/**
 * The same for a `Response` with a problem document, of a call that was sent with `fetch`, such as an upload.
 * `undefined` for a status that is no refusal, a 2xx and a 5xx alike: look at `ok` first. It reads a copy of
 * the body, so the response can still be read after it; one whose body was read before has no message left.
 *
 *     if (!response.ok) {
 *       const refusal = await refusalIn(response)
 *       if (!refusal) throw new Error(`The upload failed with status ${response.status}`)
 *       return show(refusal.message ?? 'The photo was not accepted')
 *     }
 */
export async function refusalIn(response: Response): Promise<Refusal | undefined> {
  const problem = await problemIn(response).catch(() => undefined)
  return ofProblem(response.status, problem)
}
