// What SvelteKit does with an error of the endpoint, in a `load` and in a form action.

import { error, fail } from '@sveltejs/kit'
import { refused } from '#lib/gql.ts'

/**
 * For a `load`: `await home({ fetch }).catch(asPage)`. What the store refused becomes the error page with its
 * status, such as 403 for a customer on a page of the admin. Any other error stays what it is: a 500.
 */
export function asPage(thrown: unknown): never {
  const { status, refusal } = refused(thrown)
  error(status, refusal.message)
}

/** For a form action: `return asForm(thrown)` in its `catch`. The page gets `form.message`, `form.issues`, ... */
export function asForm(thrown: unknown) {
  const { status, refusal } = refused(thrown)
  return fail(status, refusal)
}
