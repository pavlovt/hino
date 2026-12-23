import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import { decode, verify, verifyWithJwks } from 'hono/jwt'
import type { JWTPayload } from 'hono/utils/jwt/types'
import type { Plugin } from '../app.js'
import { inject } from '../di/inject.js'
import { Logger } from '../logger.js'
import { type Authenticator, auth } from './index.js'

type Key = Parameters<typeof verify>[1]
type AlgOrOptions = Parameters<typeof verify>[2]
type Algorithm = Extract<AlgOrOptions, string>
type Checks = Omit<Exclude<AlgOrOptions, string>, 'alg'>
type JwksVerifyOptions = Parameters<typeof verifyWithJwks>[1]
type Jwk = NonNullable<JwksVerifyOptions['keys']>[number]
type AsymmetricAlgorithm = JwksVerifyOptions['allowedAlgorithms'][number]

/** A set of public keys, each with a `kid`, as an identity provider publishes it. */
export interface JwksOptions {
  /**
   * Where the keys are published, such as `https://issuer.example/.well-known/jwks.json`.
   * A function runs once at boot in an injection context.
   */
  url?: string | (() => string)
  /** Keys that are known already, beside those of `url` or in their place. */
  keys?: Jwk[]
  /** The algorithms a token may be signed with: `['RS256']`. A token of another one is refused. */
  algorithms: readonly AsymmetricAlgorithm[]
  /** Milliseconds the fetched keys are used before they are fetched again. Default 10 minutes. */
  cacheFor?: number
  /**
   * Milliseconds between two fetches for a `kid` that the set does not have. A new key is
   * found at once after a rotation, and a stream of made-up tokens does not become a stream
   * of requests to the provider. Default 30 seconds.
   */
  cooldown?: number
  /** Milliseconds a fetch may take. Default 5000. */
  timeout?: number
  /** The `fetch` to get the keys with. Default: the global one. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}

interface JwtAuthCommon<T> {
  cookie?: string
  /** The other checks of Hono's `verify()`: `iss`, `aud`, `typ` and the rest. */
  verify?: Checks
  /** Which roles a caller has, for `RolesGuard` and `@Roles()`: `roles: (claims) => [claims.role]`. */
  roles?: (claims: T) => readonly string[]
}

interface WithSecret {
  /**
   * The key the tokens are verified with. A function runs once at boot in an injection
   * context: `secret: () => inject(Env).JWT_SECRET`.
   */
  secret: Key | (() => Key)
  /** The algorithm the tokens are signed with. Required, as in Hono: a token of another one is refused. */
  alg: Algorithm
  jwks?: never
}

interface WithJwks {
  /**
   * The provider's published keys, in the place of `secret` and `alg`: the key is the one
   * with the token's `kid`. For tokens that an identity provider signs, and for keys that
   * are rotated.
   */
  jwks: JwksOptions
  secret?: never
  alg?: never
}

/** One key and its algorithm, or a set of published keys. */
export type JwtAuthOptions<T> = JwtAuthCommon<T> & (WithSecret | WithJwks)

/** The keys of a JWKS URL, kept for a while and fetched again when they are old or lack a `kid`. */
function keySet(options: JwksOptions, logger: Logger) {
  const url = typeof options.url === 'function' ? options.url() : options.url
  const { cacheFor = 10 * 60_000, cooldown = 30_000, timeout = 5_000 } = options
  const get = options.fetch ?? ((input: string, init: RequestInit) => fetch(input, init))
  let fetched: Jwk[] | undefined
  let fetchedAt = Number.NEGATIVE_INFINITY
  let loading: Promise<void> | undefined

  const load = (): Promise<void> => {
    loading ??= (async () => {
      try {
        const response = await get(url!, { signal: AbortSignal.timeout(timeout) })
        if (!response.ok) throw new Error(`the answer was ${response.status}`)
        const body = (await response.json()) as { keys?: unknown }
        if (!Array.isArray(body?.keys)) throw new Error('the answer has no list of `keys`')
        fetched = body.keys as Jwk[]
      } catch (error) {
        // Keys that were good a while ago are better than no sign-in at all.
        if (!fetched) throw new Error(`hino: jwtAuth() could not get the keys from ${url}`, { cause: error })
        logger.warn('The JWKS could not be fetched; the keys it had are still used', { url, error })
      } finally {
        fetchedAt = Date.now()
        loading = undefined
      }
    })()
    return loading
  }

  return async (kid: string | undefined): Promise<Jwk[]> => {
    if (url !== undefined) {
      const age = Date.now() - fetchedAt
      const known =
        kid !== undefined && [...(options.keys ?? []), ...(fetched ?? [])].some((key) => key.kid === kid)
      if (!fetched || age > cacheFor || (!known && age > cooldown)) await load()
    }
    return [...(options.keys ?? []), ...(fetched ?? [])]
  }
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
  const { secret, alg, cookie, jwks } = options
  if (jwks ? secret !== undefined || alg !== undefined : secret === undefined || alg === undefined) {
    throw new Error('hino: jwtAuth() takes `secret` and `alg`, or `jwks`: one way to find the key.')
  }
  if (jwks && jwks.url === undefined && !jwks.keys?.length) {
    throw new Error('hino: jwtAuth({ jwks }) needs a `url`, or `keys`.')
  }
  const authenticator = (): Authenticator<T> => {
    const key = typeof secret === 'function' ? secret() : secret
    const keysFor = jwks ? keySet(jwks, inject(Logger)) : undefined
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
          if (keysFor && jwks) {
            const { header } = decode(token) as { header: { kid?: unknown } }
            const keys = await keysFor(typeof header.kid === 'string' ? header.kid : undefined)
            return (await verifyWithJwks(token, {
              keys,
              allowedAlgorithms: jwks.algorithms,
              ...(options.verify ? { verification: options.verify } : {}),
            })) as T
          }
          return (await verify(token, key as Key, { ...options.verify, alg: alg as Algorithm })) as T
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
