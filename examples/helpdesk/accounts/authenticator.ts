import { inject } from 'hinojs'
import { type Authenticator, firstOf, type SelectiveAuthenticator } from 'hinojs/auth'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { User } from '../access.js'
import { DAYS, SessionService } from './sessions.service.js'

const COOKIE = 'helpdesk_session'

/** A token in the header, or the cookie. A request with both is the one of the token. */
export function authenticator(): Authenticator<User> {
  const sessions = inject(SessionService)
  const token: SelectiveAuthenticator<User> = {
    has: (c) => c.req.header('authorization') !== undefined,
    authenticate: (c) =>
      sessions.userOf(/^Bearer (.+)$/i.exec(c.req.header('authorization') ?? '')?.[1], 'agent'),
  }
  return firstOf(token, { authenticate: (c) => sessions.userOf(getCookie(c, COOKIE), 'browser') })
}

export const giveCookie = (c: Context, token: string, secure: boolean) =>
  setCookie(c, COOKIE, token, {
    httpOnly: true, // no script reads it
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: DAYS.browser * 86_400,
  })
export const takeCookie = (c: Context) => deleteCookie(c, COOKIE, { path: '/' })
