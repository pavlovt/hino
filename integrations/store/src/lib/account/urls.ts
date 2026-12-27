// The addresses that the pages of the account and of the admin send a visitor to.
import { redirect } from '@sveltejs/kit'

/** Where to go after a sign-in: a path of this site only, so that a link cannot send the visitor elsewhere. */
export function safeNext(next: string | null, fallback = '/') {
  const base = 'http://store.invalid'
  const url = next && URL.canParse(next, base) ? new URL(next, base) : undefined
  if (url?.origin !== base) return fallback
  const path = url.pathname + url.search + url.hash
  // `/.//host` becomes the path `//host`, which a browser reads as another site.
  return path.startsWith('//') ? fallback : path
}

/** Sends a guest to the sign-in, and from there back to `path`. */
export function signInFirst(path: string): never {
  redirect(303, `/sign-in?next=${encodeURIComponent(path)}`)
}

/** The query of a page, without what a form action and its redirect have put there. */
export function queryOf(url: URL) {
  const query = new URLSearchParams(url.search)
  for (const key of [...query.keys()]) {
    if (key.startsWith('/') || key === 'done') query.delete(key)
  }
  return query
}

/** The link to the next page of a list, with the same filter. Undefined at the end. */
export function moreAfter(url: URL, after: string | null | undefined) {
  if (!after) return undefined
  const query = queryOf(url)
  query.set('after', after)
  return `?${query}`
}
