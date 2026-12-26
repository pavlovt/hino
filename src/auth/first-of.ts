import type { Context } from 'hono'
import type { Authenticator } from './index.js'

/** An authenticator that can tell a request with credentials of its kind from any other: it has `has(c)`. */
export type SelectiveAuthenticator<T> = Authenticator<T> & { has(c: Context): boolean }

/** The caller that an authenticator finds. */
export type CallerOf<A> = A extends Authenticator<infer T> ? T : never

/**
 * One authenticator of several, for an application with more than one kind of credentials:
 * `auth({ authenticator: () => firstOf(apiKeys, jwtAuthenticator<Claims>({ … })) })`.
 *
 * The first whose credentials the request has decides alone. When they are wrong there is no
 * caller: the next is not asked, since a request with a wrong key would else be somebody else's.
 * Each but the last needs `has(c)`; the last is asked when none of the others has any.
 */
export function firstOf<
  const A extends readonly [
    SelectiveAuthenticator<any>,
    ...SelectiveAuthenticator<any>[],
    Authenticator<any>,
  ],
>(...authenticators: A): Authenticator<CallerOf<A[number]>> {
  const last = authenticators.at(-1)
  const others = authenticators.slice(0, -1) as SelectiveAuthenticator<CallerOf<A[number]>>[]
  if (!last || others.length === 0) throw new Error('hinojs/auth: firstOf() needs two authenticators.')
  if (others.some((one) => typeof one.has !== 'function')) {
    throw new Error(
      'hinojs/auth: every authenticator of firstOf() but the last needs `has(c)`, which says whether ' +
        'the request has credentials of its kind.',
    )
  }
  // One header names every scheme, as RFC 9110 has it.
  const challenges = new Set(authenticators.flatMap(({ challenge }) => challenge || []))
  const chosen = (c: Context): Authenticator<CallerOf<A[number]>> => others.find((one) => one.has(c)) ?? last
  return {
    authenticate: (c) => chosen(c).authenticate(c),
    crossSiteSafe: (c) => chosen(c).crossSiteSafe?.(c) === true,
    once: (c) => chosen(c).once?.(c) === true,
    ...(challenges.size > 0 ? { challenge: [...challenges].join(', ') } : {}),
  }
}
