import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import { decode, verify, verifyWithJwks } from 'hono/jwt'
import type { JWTPayload } from 'hono/utils/jwt/types'
import type { Plugin } from '../app.js'
import { background, onePerInvocation } from '../background.js'
import { inject } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import { ServiceUnavailableException } from '../http/exceptions.js'
import { alreadyLogged } from '../http/logged.js'
import { Logger } from '../logger.js'
import { type AuthOptions, auth, type SelectiveAuthenticator } from './index.js'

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
   * It has to be `https:`, except on this machine: whoever can change the answer signs in as
   * anybody. A function runs once at boot in an injection context.
   */
  url?: string | (() => string)
  /**
   * Take a `url` with `http:` from another machine, for a provider inside your own network that
   * has no certificate. The boot logs a warning with its host.
   */
  allowHttp?: boolean
  /** Keys that are known already, beside those of `url` or in their place. */
  keys?: Jwk[]
  /** The algorithms a token may be signed with: `['RS256']`. A token of another one is refused. */
  algorithms: readonly AsymmetricAlgorithm[]
  /**
   * Milliseconds the fetched keys are used before they are fetched again. Default 10 minutes. When
   * that fails they are still used, and it is tried again after `cooldown`.
   */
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

interface JwtCommon {
  cookie?: string
  /**
   * The other checks of Hono's `verify()`: `iss`, `aud`, `typ` and the rest. `iat` and `nbf` may be 30
   * seconds ahead of this clock; `exp` is exact.
   */
  verify?: Checks
  /**
   * Refuse a token that has no `exp`. Without this such a token is taken for as long as its key is: Hono
   * checks the time only when the token says one. Turn it on when your tokens always have an `exp`.
   */
  requireExp?: boolean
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
export type JwtOptions = JwtCommon & (WithSecret | WithJwks)

/** {@link JwtOptions}, with the `roles` and `permissions` of `auth()`: `roles: (claims) => [claims.role]`. */
export type JwtAuthOptions<T> = JwtOptions & Pick<AuthOptions<T>, 'roles' | 'permissions'>

/** What a key says of itself, which the type of Hono's key leaves out. */
interface KeyParts {
  kty?: string
  crv?: string
  alg?: string
  use?: string
  key_ops?: string[]
}

/** The algorithms of a public key, each with the kind of key and the curve it needs. */
const KINDS: Record<AsymmetricAlgorithm, readonly [kty: string, crv?: string]> = {
  RS256: ['RSA'],
  RS384: ['RSA'],
  RS512: ['RSA'],
  PS256: ['RSA'],
  PS384: ['RSA'],
  PS512: ['RSA'],
  ES256: ['EC', 'P-256'],
  ES384: ['EC', 'P-384'],
  ES512: ['EC', 'P-521'],
  EdDSA: ['OKP', 'Ed25519'],
}

/**
 * Whether a key is one to check signatures of the algorithm with. A provider also publishes keys
 * for encryption, and keys of other kinds: a token that names one of those is a wrong token, and
 * the key would be an error in Hono, not a refusal.
 */
function fits(key: KeyParts, alg: AsymmetricAlgorithm): boolean {
  const [kty, crv] = KINDS[alg]
  return (
    key.kty === kty &&
    (crv === undefined || key.crv === crv) &&
    (key.alg === undefined || key.alg === alg) &&
    (key.use === undefined || key.use === 'sig') &&
    (!Array.isArray(key.key_ops) || key.key_ops.includes('verify'))
  )
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

function checkUrl(url: string, allowHttp: boolean, logger: Logger): void {
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  if (parsed?.protocol === 'https:') return
  if (parsed?.protocol === 'http:') {
    if (LOCAL.has(parsed.hostname)) return
    if (allowHttp) {
      logger.warn(
        `jwtAuth: the keys come from ${parsed.host} over http. Whoever can change them on their way signs ` +
          'in as anybody.',
      )
      return
    }
  }
  throw new Error(
    `hino: jwtAuth({ jwks }) needs a \`url\` that begins with https://, and got ${JSON.stringify(url)}. ` +
      'Whoever can change the keys on their way signs in as anybody. http:// is for localhost, and for ' +
      'another machine with `allowHttp: true`.',
  )
}

/** Seconds that the clock of whoever signed a token may be ahead of this one, for `iat` and `nbf`. */
const LEEWAY = 30

/** Hono's checks of `iat` and `nbf` have no leeway, so they are made here, once the signature is right. */
function hasBegun(payload: object, checks: Checks | undefined): boolean {
  const latest = Date.now() / 1000 + LEEWAY
  return (['iat', 'nbf'] as const).every((name) => {
    const value = (payload as Record<string, unknown>)[name]
    if (checks?.[name] === false || value === undefined) return true
    return typeof value === 'number' && Number.isFinite(value) && value <= latest
  })
}

/** Milliseconds without another fetch after one that failed, while there are no keys at all. */
const PAUSE = 1_000

/** Milliseconds for which a provider that was away is taken to be away still, if `cacheFor` is shorter. */
const STILL_AWAY = 60_000

/** Not a 401: the token may be right. In the log already. */
const away = () =>
  alreadyLogged(
    new ServiceUnavailableException('Sign-in is not available at the moment', {
      headers: { 'retry-after': '1' },
    }),
  )

/** The keys of a JWKS URL, kept for a while and fetched again when they are old or lack a `kid`. */
function keySet(options: JwksOptions, logger: Logger) {
  const url = typeof options.url === 'function' ? options.url() : options.url
  const { cacheFor = 10 * 60_000, cooldown = 30_000, timeout = 5_000 } = options
  if (url !== undefined) checkUrl(url, options.allowHttp === true, logger)
  const get = options.fetch ?? ((input: string, init: RequestInit) => fetch(input, init))
  let fetched: Jwk[] | undefined
  let fetchedAt = Number.NEGATIVE_INFINITY
  // For each invocation its own: one that is ended in the middle would leave the others waiting for ever.
  const loads = onePerInvocation<{ running?: Promise<void> | undefined }>(() => ({}))
  /** When the last fetch began, while it runs. */
  let beganAt: number | undefined
  /** When the last fetch failed; nothing when it did not. */
  let failedAt: number | undefined

  const load = (): Promise<void> => {
    const mine = loads.get()
    mine.running ??= (async () => {
      const began = Date.now()
      beganAt = began
      try {
        // A redirect could lead to http. It is an answer that is not `ok` then: Workers know no 'error' here.
        const response = await get(url!, { signal: AbortSignal.timeout(timeout), redirect: 'manual' })
        if (!response.ok) throw new Error(`the answer was ${response.status}`)
        const body = (await response.json()) as { keys?: unknown }
        if (!Array.isArray(body?.keys)) throw new Error('the answer has no list of `keys`')
        fetched = body.keys.filter((key): key is Jwk => typeof key === 'object' && key !== null)
        fetchedAt = Date.now()
        failedAt = undefined
      } catch (error) {
        failedAt = Date.now()
        // Keys that were good a while ago are better than no sign-in at all.
        if (!fetched) {
          // Once for each fetch: the requests in the pause are answered without a line of their own.
          logger.error('The JWKS could not be fetched, and there are no keys yet: nobody can sign in', {
            url,
            error: forLog(error),
          })
          throw away()
        }
        logger.warn('The JWKS could not be fetched; the keys it had are still used', {
          url,
          error: forLog(error),
        })
      } finally {
        mine.running = undefined
        if (beganAt === began) beganAt = undefined
      }
    })()
    return mine.running
  }

  return async (kid: string, alg: AsymmetricAlgorithm): Promise<Jwk[]> => {
    const fitting = (keys: readonly Jwk[] = []) =>
      keys.filter((key) => key.kid === kid && fits(key as KeyParts, alg))
    // A key that the application has already needs no provider.
    const given = fitting(options.keys)
    if (given.length > 0) return given
    if (url !== undefined) {
      const now = Date.now()
      // A provider that is away is not asked again for each request.
      if (!fetched && failedAt !== undefined && now - failedAt < Math.min(cooldown, PAUSE)) throw away()
      const known = fitting(fetched).length > 0
      const pause = now - fetchedAt > cacheFor ? Math.min(cooldown, cacheFor) : known ? undefined : cooldown
      if (!fetched || (pause !== undefined && now - (failedAt ?? fetchedAt) > pause)) {
        const again = known && failedAt !== undefined && now - failedAt <= Math.max(cacheFor, STILL_AWAY)
        // With a provider that was away just now, a request that has its key does not wait. After a
        // longer time it does: the provider may be back, and have taken the key away.
        if (!again) await load()
        // One is enough for all. One that takes longer than it may was ended together with its request.
        else if (beganAt === undefined || now - beganAt > timeout) void background(load())
      }
    }
    return fitting(fetched)
  }
}

/** Hono's errors about the `alg` option and not about a token. */
const CONFIGURATION = new Set(['JwtAlgorithmNotImplemented', 'JwtAlgorithmRequired'])

const SYMMETRIC = ['HS256', 'HS384', 'HS512']

/** The longest time of a timer: a longer one ends at once. */
const LONGEST = 2_147_483_647

/** An empty key, as from a missing variable, is an error of the crypto API with each token. */
function checkSecret(secret: unknown): void {
  if (secret !== undefined && secret !== null && secret !== '') return
  throw new Error(
    'hino: jwtAuth() has a `secret` without a value, so no token could be checked. Is the variable set ' +
      'that it comes from?',
  )
}

/** A time that is no number makes every comparison false: the keys would never be fetched again. */
function checkTimes({ cacheFor, cooldown, timeout }: JwksOptions): void {
  for (const [name, value] of Object.entries({ cacheFor, cooldown })) {
    if (value === undefined || (typeof value === 'number' && value >= 0)) continue
    throw new Error(
      `hino: jwtAuth({ jwks }) has \`${name}\`: ${String(value)}. It is a number of milliseconds, 0 or more.`,
    )
  }
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout >= 1 && timeout <= LONGEST)) {
    throw new Error(
      `hino: jwtAuth({ jwks }) has \`timeout\`: ${String(timeout)}. It is a whole number of milliseconds, ` +
        `from 1 to ${LONGEST}.`,
    )
  }
}

/** What is wrong with the options, said when they are given and not with the first token. */
function checkOptions({ secret, alg, jwks, verify: checks, requireExp }: JwtOptions): void {
  if (requireExp !== undefined && typeof requireExp !== 'boolean') {
    throw new Error('hino: jwtAuth() has a `requireExp` that is not true or false.')
  }
  if (requireExp && checks?.exp === false) {
    throw new Error(
      'hino: jwtAuth() has `requireExp` and `verify: { exp: false }`: the time that a token must have would ' +
        'not be checked. Leave one of them out.',
    )
  }
  if (jwks ? secret !== undefined || alg !== undefined : secret === undefined || alg === undefined) {
    throw new Error('hino: jwtAuth() takes `secret` and `alg`, or `jwks`: one way to find the key.')
  }
  if (!jwks) {
    if (typeof secret !== 'function') checkSecret(secret)
    const names = [...SYMMETRIC, ...Object.keys(KINDS)]
    if (!names.includes(alg as string)) {
      throw new Error(
        `hino: jwtAuth() has \`alg\`: ${JSON.stringify(alg)}, and it is one of ${names.join(', ')}.`,
      )
    }
  }
  if (jwks) checkTimes(jwks)
  if (jwks && jwks.url === undefined && !jwks.keys?.length) {
    throw new Error('hino: jwtAuth({ jwks }) needs a `url`, or `keys`.')
  }
  if (jwks && !(jwks.algorithms?.length > 0 && jwks.algorithms.every((name) => Object.hasOwn(KINDS, name)))) {
    throw new Error(
      `hino: jwtAuth({ jwks }) needs \`algorithms\`: one or more of ${Object.keys(KINDS).join(', ')}.`,
    )
  }
  // Hono leaves out a check whose value is empty, as that of a missing variable is.
  for (const name of ['iss', 'aud'] as const) {
    if (checks && name in checks && !checks[name]) {
      throw new Error(
        `hino: jwtAuth({ verify }) has \`${name}\` without a value, so it would not be checked.`,
      )
    }
  }
  const { iss, aud } = checks ?? {}
  // Hono passes over an `iss` of another type.
  if (iss !== undefined && typeof iss !== 'string' && !(iss instanceof RegExp)) {
    throw new Error(
      'hino: jwtAuth({ verify }) has an `iss` that is no string and no regular expression, so it would not ' +
        'be checked. For several issuers write a regular expression.',
    )
  }
  if (Array.isArray(aud) && !aud.some((name) => typeof name === 'string' && name !== '')) {
    throw new Error(
      'hino: jwtAuth({ verify }) has an `aud` list without a name in it, so every token would be refused.',
    )
  }
}

/**
 * An authenticator for JSON Web Tokens, over `verify()` of `hono/jwt`, for {@link firstOf} and
 * `auth()`. Most applications want {@link jwtAuth}, the plugin with it. Call it in the
 * `authenticator` function, which runs at boot in an injection context.
 */
export function jwtAuthenticator<T = JWTPayload>(options: JwtOptions): SelectiveAuthenticator<T> {
  checkOptions(options)
  const { secret, alg, cookie, jwks } = options
  const key = typeof secret === 'function' ? secret() : secret
  if (!jwks) checkSecret(key)
  const logger = jwks ? inject(Logger) : undefined
  const keysFor = jwks && logger ? keySet(jwks, logger) : undefined
  const unchecked = (['iss', 'aud'] as const).filter((name) => !options.verify?.[name])
  if (jwks && unchecked.length > 0) {
    logger?.warn(
      `jwtAuth: \`verify\` has no ${unchecked.map((name) => `\`${name}\``).join(' and no ')}. A token that ` +
        'the provider signed for another application may be taken here.',
    )
  }
  // Hono's own checks of these two are off: see `hasBegun`.
  const checks: Checks = { ...options.verify, iat: false, nbf: false }
  const ends = (payload: object) => {
    const { exp } = payload as { exp?: unknown }
    return typeof exp === 'number' && Number.isFinite(exp)
  }
  const begun = (payload: object) =>
    hasBegun(payload, options.verify) && (!options.requireExp || ends(payload)) ? (payload as T) : null
  const cookieOf = (c: Context) => (cookie ? getCookie(c, cookie) || undefined : undefined)
  /** What stands behind `Bearer`, right or not, and `undefined` without such a header. */
  const sentOf = (c: Context) => {
    const header = c.req.header('authorization')?.match(/^Bearer(?:\s+(.*))?$/i)
    return header ? (header[1] ?? '') : undefined
  }
  const isToken = (sent: string | undefined) => sent !== undefined && /^\S+$/.test(sent)
  return {
    challenge: 'Bearer',
    // The token of a cookie is one that a browser sends by itself.
    crossSiteSafe: (c) => isToken(sentOf(c)),
    // The header before the cookie, as below. One with another kind of token, such as a session's,
    // is not of this authenticator: a JSON Web Token has three parts. With more behind it the header is
    // still its own, and a wrong one.
    has: (c) => {
      const sent = sentOf(c)
      return sent === undefined ? cookieOf(c) !== undefined : sent.split(/\s/)[0]!.split('.').length === 3
    },
    async authenticate(c: Context) {
      // A header that is not right is not passed over for the cookie.
      const token = sentOf(c) ?? cookieOf(c)
      if (!token || !isToken(token)) return null
      try {
        // `verify()` reads the claims before it checks the signature, and takes for granted
        // that they are an object: a token whose payload is `null` would be a fault of ours.
        const { header, payload } = decode(token) as { header: unknown; payload: unknown }
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
        if (!keysFor || !jwks) {
          return begun(await verify(token, key as Key, { ...checks, alg: alg as Algorithm }))
        }
        // The algorithm is one of the application's, and the key's. A token that names no key, or
        // another algorithm, is refused before the provider is asked for anything.
        const { kid, alg: named } = (header ?? {}) as { kid?: unknown; alg?: unknown }
        const algorithm = jwks.algorithms.find((name) => name === named)
        if (typeof kid !== 'string' || kid === '' || !algorithm) return null
        const keys = await keysFor(kid, algorithm)
        // Two keys may have one `kid`, and Hono takes the first of them alone.
        for (let at = 0; ; at++) {
          try {
            return begun(
              await verifyWithJwks(token, {
                keys: keys.slice(at, at + 1),
                allowedAlgorithms: [algorithm],
                verification: checks,
              }),
            )
          } catch (error) {
            const another = (error as Error)?.name === 'JwtTokenSignatureMismatched' && at + 1 < keys.length
            if (!another) throw error
          }
        }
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

/**
 * The plugin for JSON Web Tokens: `auth()` with a {@link jwtAuthenticator}. The caller is the
 * token's payload. It reads tokens and issues none: sign them with `sign()` of `hono/jwt` in
 * your own login route.
 *
 * `createApp({ plugins: [jwtAuth<Claims>({ secret, alg: 'HS256' })], guards: [SignedIn] })`
 */
export function jwtAuth<T = JWTPayload>(options: JwtAuthOptions<T>): Plugin {
  checkOptions(options)
  return {
    ...auth<T>({
      authenticator: () => jwtAuthenticator<T>(options),
      ...(options.roles ? { roles: options.roles } : {}),
      ...(options.permissions ? { permissions: options.permissions } : {}),
    }),
    name: 'auth/jwt',
  }
}
