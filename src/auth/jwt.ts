import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import { decode, verify } from 'hono/jwt'
import type { JWTPayload } from 'hono/utils/jwt/types'
import type { Plugin } from '../app.js'
import { type Authenticator, auth } from './index.js'

type Key = Parameters<typeof verify>[1]
type AlgOrOptions = Parameters<typeof verify>[2]
type Algorithm = Extract<AlgOrOptions, string>
type Checks = Omit<Exclude<AlgOrOptions, string>, 'alg'>

export interface JwtAuthOptions<T> {
  /**
   * The key the tokens are verified with. A function runs once at boot in an injection
   * context: `secret: () => inject(Env).JWT_SECRET`.
   */
  secret: Key | (() => Key)
  /** The algorithm the tokens are signed with. Required, as in Hono: a token of another one is refused. */
  alg: Algorithm
  /** Also read the token from this cookie, when the request has no `Authorization` header. */
  cookie?: string
  /** The other checks of Hono's `verify()`: `iss`, `aud`, `typ` and the rest. */
  verify?: Checks
  /** Which roles a caller has, for `RolesGuard` and `@Roles()`: `roles: (claims) => [claims.role]`. */
  roles?: (claims: T) => readonly string[]
}

/** Hono's errors about the `alg` option and not about a token. */
const CONFIGURATION = new Set(['JwtAlgorithmNotImplemented', 'JwtAlgorithmRequired'])

/**
 * An authenticator for JSON Web Tokens, over `verify()` of `hono/jwt`. The caller is the
 * token's payload. It reads tokens and issues none: sign them with `sign()` of `hono/jwt` in
 * your own login route.
 *
 * `createApp({ plugins: [jwtAuth<Claims>({ secret, alg: 'HS256' })], guards: [SignedIn] })`
 */
export function jwtAuth<T = JWTPayload>(options: JwtAuthOptions<T>): Plugin {
  const { secret, alg, cookie } = options
  const authenticator = (): Authenticator<T> => {
    const key = typeof secret === 'function' ? secret() : secret
    return {
      challenge: 'Bearer',
      async authenticate(c: Context) {
        const header = c.req.header('authorization')?.match(/^Bearer +(\S+)$/i)?.[1]
        const token = header ?? (cookie ? getCookie(c, cookie) : undefined)
        if (!token) return null
        try {
          // `verify()` reads the claims before it checks the signature, and takes for granted
          // that they are an object: a token whose payload is `null` would be a fault of ours.
          const { payload } = decode(token) as { payload: unknown }
          if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
          return (await verify(token, key, { ...options.verify, alg })) as T
        } catch (error) {
          // What Hono says about the token (malformed, expired, another algorithm, a wrong
          // signature) means there is no caller. Anything else is a fault, and is not hidden:
          // so is an algorithm that Hono does not have, which no token can be blamed for.
          if (error instanceof Error && error.name.startsWith('Jwt') && !CONFIGURATION.has(error.name)) {
            return null
          }
          throw error
        }
      },
    }
  }
  return {
    ...auth<T>({ authenticator, ...(options.roles ? { roles: options.roles } : {}) }),
    name: 'auth/jwt',
  }
}
