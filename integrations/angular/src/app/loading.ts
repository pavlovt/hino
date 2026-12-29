// What happens before a page is shown, on the server and in the browser.
import { inject, RESPONSE_INIT } from '@angular/core'
import { type CanActivateFn, RedirectCommand, type ResolveFn, Router } from '@angular/router'
import { Session } from './session'

/**
 * Sends a visitor to the page that fits. It is for convenience: what a visitor may see is decided by
 * the guards of the API, for each request.
 */
const visitor =
  (wanted: 'user' | 'nobody', otherwise: string): CanActivateFn =>
  async () => {
    const { me } = inject(Session)
    const elsewhere = new RedirectCommand(inject(Router).parseUrl(otherwise))
    // Known from the page of the server, or from a guard before. A sign-in and a sign-out ask again, and so does
    // a call that the API refuses: see `failureOf` in page.ts.
    const answer = me.current && !me.loading ? me.current : await me.load()
    // Not known: the page's own calls say what is wrong.
    if (me.error) return true
    return (wanted === 'user') === Boolean(answer?.user) ? true : elsewhere
  }
export const signedIn = visitor('user', '/sign-in')
export const signedOut = visitor('nobody', '/projects')

/** For an address that is no page. */
export const missing: ResolveFn<number> = () => {
  const response = inject(RESPONSE_INIT, { optional: true })
  if (response) response.status = 404
  return 404
}
