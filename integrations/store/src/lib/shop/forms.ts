// What the forms of the shop share.
import type { SubmitFunction } from '$app/forms'
import type { Refusal } from '../gql.ts'

/** A number field as a whole number, 0 or more. GraphQL refuses all of a request for a value that is none. */
export function whole(value: string): number | undefined {
  return /^\s*\d{1,9}\s*$/.test(value) ? Number(value) : undefined
}

/** The text of the store about one value of a form: `input.address.postcode`. */
export const issueAt = (issues: Refusal['issues'] | undefined, path: string) =>
  issues?.find((issue) => issue.path === path)?.message

/**
 * For `{@attach enhance(keepTyped)}`: what was typed stays, and the data is asked for again also after a
 * refusal, since the cart may be another one by then.
 */
export const keepTyped: SubmitFunction =
  () =>
  ({ update }) =>
    update({ reset: false, refreshAll: true })
