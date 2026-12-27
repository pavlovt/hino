// Sign-up, sign-in and sign-out for a caller that is no route of better-auth, such as a mutation.
import { isAPIError } from 'better-auth/api'
import { Injectable, inject, TooManyRequestsException } from 'hinojs'
import { memoryStore } from 'hinojs/rate-limit'
import { z } from 'zod'
import { type Cart, CartService } from './cart.js'
import { KeptAddresses } from './checkout.js'
import { Repository } from './database.js'
import { check, conflict, unauthenticated } from './errors.js'
import type { Address } from './schema.js'
import { BetterAuth } from './session.js'

export interface Viewer {
  id: string
  name: string
  email: string
  role: 'CUSTOMER' | 'ADMIN'
}

/** What the request says of who asks. */
export interface Visitor {
  headers: Headers
  /** `clientAddress(c)`. The tries are counted by it. */
  address?: string | undefined
  /** The token of the cart's cookie. */
  cartToken?: string | undefined
}

export interface SignedIn {
  viewer: Viewer
  /** Undefined when both carts were empty. */
  cart: Cart | undefined
  /**
   * Values for `Set-Cookie`: the caller of this service has to send each of them. The cart's cookie is not
   * among them. Its cart is gone, so the caller removes it too.
   */
  cookies: string[]
}

const email = z.email('Enter an email address').max(200).trim().toLowerCase()
const SignUpInput = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100, '100 characters at most'),
  email,
  // better-auth has the same limits, but says only one thing at a time.
  password: z.string().min(8, '8 characters at least').max(128, '128 characters at most'),
})

const MINUTE = 60_000
/** Tries in a minute. better-auth's own limit does not count here: see FOUND.md. */
export const TRIES = { forOneEmail: 5, fromOneAddress: 20 }

const codeOf = (error: unknown) =>
  isAPIError(error) ? (error.body as { code?: string } | undefined)?.code : undefined

@Injectable()
export class AccountService extends Repository('user') {
  private auth = inject(BetterAuth)
  private carts = inject(CartService)
  private addresses = inject(KeptAddresses)
  // In the memory of this process. With more than one, take `redisStore()`.
  private tries = memoryStore()

  async signUp(input: z.input<typeof SignUpInput>, visitor: Visitor): Promise<SignedIn> {
    const body = check(SignUpInput, input, 'input')
    await this.countTry(`address:${visitor.address}`, TRIES.fromOneAddress)
    try {
      const { headers, response } = await this.auth.api.signUpEmail({
        body,
        headers: visitor.headers,
        returnHeaders: true,
      })
      return await this.enter(response.user.id, headers, visitor)
    } catch (error) {
      if (codeOf(error)?.startsWith('USER_ALREADY_EXISTS')) {
        throw conflict('EMAIL_TAKEN', 'There is an account with this email')
      }
      throw error
    }
  }

  async signIn(typed: string, password: string, visitor: Visitor): Promise<SignedIn> {
    await this.countTry(`address:${visitor.address}`, TRIES.fromOneAddress)
    const wrong = () => unauthenticated('WRONG_PASSWORD', 'The email or the password is wrong')
    const { success, data } = email.safeParse(typed)
    if (!success) throw wrong()
    // With the address, so that nobody can lock somebody else out.
    await this.countTry(`email:${visitor.address}:${data}`, TRIES.forOneEmail)
    try {
      const { headers, response } = await this.auth.api.signInEmail({
        body: { email: data, password },
        headers: visitor.headers,
        returnHeaders: true,
      })
      return await this.enter(response.user.id, headers, visitor)
    } catch (error) {
      if (codeOf(error) === 'INVALID_EMAIL_OR_PASSWORD') throw wrong()
      throw error
    }
  }

  /** The cookies that remove the session. The cart stays with the account. */
  async signOut(headers: Headers): Promise<{ cookies: string[] }> {
    const answer = await this.auth.api.signOut({ headers, returnHeaders: true })
    return { cookies: answer.headers.getSetCookie() }
  }

  viewer(id: string): Promise<Viewer> {
    return this.findOrThrow({ where: { id }, columns: { id: true, name: true, email: true, role: true } })
  }

  /** The address that was kept at the last checkout. */
  lastAddress(userId: string): Promise<Address | undefined> {
    return this.addresses.of(userId)
  }

  private async enter(userId: string, headers: Headers, { cartToken }: Visitor): Promise<SignedIn> {
    const cart = await this.carts.join(userId, cartToken)
    return { viewer: await this.viewer(userId), cart, cookies: headers.getSetCookie() }
  }

  private async countTry(key: string, limit: number) {
    const { count, resetIn } = await this.tries.hit(key, MINUTE, limit)
    if (count > limit) {
      const seconds = Math.ceil(resetIn / 1000)
      throw new TooManyRequestsException(`Try again in ${seconds} seconds`, {
        headers: { 'retry-after': String(seconds) },
      })
    }
  }
}
