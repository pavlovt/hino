// What the pages of the admin do with a refusal. The back end decides who is an admin.
import { error } from '@sveltejs/kit'
import { signInFirst } from '#lib/account/urls.ts'
import { refused } from '#lib/gql.ts'

/** For a `load`: `.catch(asAdminPage(url))`. A guest is sent to sign in, a customer sees "forbidden". */
export const asAdminPage =
  (url: URL) =>
  (thrown: unknown): never => {
    const { status, refusal } = refused(thrown)
    if (status === 401) signInFirst(url.pathname + url.search)
    error(status, refusal.message)
  }

/** For the `catch` of a form action. */
export function adminRefusal(thrown: unknown, url: URL) {
  const found = refused(thrown)
  if (found.status === 401) signInFirst(url.pathname)
  return found
}
