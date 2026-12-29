// What happens before a page is shown, on the server and in the browser.
import { isPlatformBrowser } from '@angular/common'
import { inject, makeStateKey, PLATFORM_ID, RESPONSE_INIT, TransferState } from '@angular/core'
import {
  type ActivatedRouteSnapshot,
  type CanActivateFn,
  RedirectCommand,
  type ResolveFn,
  Router,
} from '@angular/router'
import type { ClientRequest } from 'hinojs/client'
import { injectClient } from 'torioki/angular'
import { ClientError } from 'tracker-api/client'
import { api, send } from './api'
import { Session } from './session'

/** The browser takes over a page of the server, which has asked everything already. */
const takesOver = () => isPlatformBrowser(inject(PLATFORM_ID)) && !inject(Router).navigated

/**
 * Sends a visitor to the page that fits. It is for convenience: what a visitor may see is decided by
 * the guards of the API, for each request.
 */
const visitor =
  (wanted: 'user' | 'nobody', otherwise: string): CanActivateFn =>
  async () => {
    if (takesOver()) return true
    const { me } = inject(Session)
    const elsewhere = new RedirectCommand(inject(Router).parseUrl(otherwise))
    const answer = await me.load()
    // Not known: the page's own calls say what is wrong.
    if (me.error) return true
    return (wanted === 'user') === Boolean(answer?.user) ? true : elsewhere
  }
export const signedIn = visitor('user', '/sign-in')
export const signedOut = visitor('nobody', '/projects')

/** 400 is an id in the URL that is none. */
const statusOf = (error: unknown) =>
  error instanceof ClientError ? (error.status === 400 ? 404 : error.status) : undefined

/**
 * The status with which the API refused one of the queries of an open page: what it shows is gone, or is
 * not this visitor's any more. Any other failure to load it again passes, so the page stays, with what
 * is typed into it, and the next change loads it again.
 */
export const refused = (...queries: { error: unknown }[]) =>
  queries.map(({ error }) => statusOf(error)).find((status) => status && [401, 403, 404].includes(status))

const FAILED = makeStateKey<number | undefined>('failed')

/**
 * Loads what a page needs, and gives the status when that failed. The page's queries then find the
 * answers in the client. A query says nothing of an error on the server, so the status of the page's
 * answer is set here, and the browser gets it with the page.
 */
export const failure = (
  load: (ask: <T>(call: ClientRequest<T>) => Promise<T>, route: ActivatedRouteSnapshot) => Promise<unknown>,
): ResolveFn<number | undefined> => {
  return async (route) => {
    const transfer = inject(TransferState)
    const response = inject(RESPONSE_INIT, { optional: true })
    const client = injectClient(api)
    if (takesOver()) return transfer.get(FAILED, undefined)
    try {
      await load((call) => send(client, call), route)
      return undefined
    } catch (error) {
      const status = statusOf(error) ?? 500
      if (status === 500) console.error(error)
      if (response) {
        response.status = status
        transfer.set(FAILED, status)
      }
      return status
    }
  }
}

/** For an address that is no page. */
export const missing: ResolveFn<number> = () => {
  const response = inject(RESPONSE_INIT, { optional: true })
  if (response) response.status = 404
  return 404
}
