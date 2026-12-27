// Who sends the request: the account of the session, and the cart of the cookie.
import { createContextKey, Injectable, inject, UnauthorizedException } from 'hinojs'
import { Auth } from 'hinojs/auth'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { SignedIn, Visitor } from './account.js'
import { CART_COOKIE_AGE, type CartOwner } from './cart.js'
import { Session } from './session.js'

const CART_COOKIE = 'cart'
const cookie = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' } as const

/**
 * What a mutation has changed since the request came. The next mutation of the same operation has the same
 * request, with the cookies of before: see FOUND.md, "Several mutations in one operation".
 */
interface Changed {
  /** Null after a sign-out. */
  userId?: string | null
  /** Null when the cookie was removed. */
  cartToken?: string | null
}
const Changes = createContextKey<Changed>('store.caller')

@Injectable()
export class Caller {
  private auth = inject(Auth)

  async userId(c: Context): Promise<string | undefined> {
    const changed = Changes.find(c)?.userId
    if (changed !== undefined) return changed ?? undefined
    return (await this.auth.find(c, Session))?.user.id
  }

  /** For a field that `SignedIn` guards. The guard has read the session as it came with the request. */
  async require(c: Context): Promise<string> {
    const id = await this.userId(c)
    if (id === undefined) throw new UnauthorizedException('Sign in first')
    return id
  }

  async cartOwner(c: Context): Promise<CartOwner> {
    return { userId: await this.userId(c), token: this.cartToken(c) }
  }

  visitor(c: Context, address: string | undefined): Visitor {
    return { headers: c.req.raw.headers, address, cartToken: this.cartToken(c) }
  }

  keepCart(c: Context, token: string) {
    setCookie(c, CART_COOKIE, token, { ...cookie, maxAge: CART_COOKIE_AGE })
    this.change(c, { cartToken: token })
  }

  /** Sends the cookies of the session, and removes the one of the cart: that cart has been joined. */
  entered(c: Context, { viewer, cookies }: SignedIn) {
    this.send(c, cookies)
    if (this.cartToken(c) !== undefined) deleteCookie(c, CART_COOKIE, cookie)
    this.change(c, { userId: viewer.id, cartToken: null })
  }

  left(c: Context, cookies: string[]) {
    this.send(c, cookies)
    this.change(c, { userId: null })
  }

  private cartToken(c: Context): string | undefined {
    const changed = Changes.find(c)?.cartToken
    return changed === undefined ? getCookie(c, CART_COOKIE) : (changed ?? undefined)
  }

  private send(c: Context, cookies: string[]) {
    for (const each of cookies) c.header('set-cookie', each, { append: true })
  }

  private change(c: Context, changed: Changed) {
    Changes.set(c, { ...Changes.find(c), ...changed })
  }
}
