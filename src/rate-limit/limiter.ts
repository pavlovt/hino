import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from 'hono'
import type { App } from '../app.js'
import { forLog } from '../error-for-log.js'
import { clientAddress, networkOf, originOf } from '../http/client-address.js'
import { ServiceUnavailableException, TooManyRequestsException } from '../http/exceptions.js'
import { alreadyLogged } from '../http/logged.js'
import type { RouteInfo, RouteSteps } from '../http/router.js'
import { type Class, createMetaKey, getClassMeta, getMemberMeta } from '../metadata.js'
import { memoryOnDemand } from '../on-demand.js'
import { Probe } from '../resilience/circuit.js'
import type { Limit, RateLimitKey, RateLimitOptions, RefusalLimit, RouteLimit } from './index.js'
import { memoryStore, type RateLimitCount, type RateLimitStore, Windows } from './store.js'
import { type Turn, Turns } from './turns.js'

export const LIMIT = createMetaKey<RouteLimit | false>('rateLimit')

/**
 * How long a store may take. A client that waits for a server that is down would otherwise
 * hold every request.
 */
const STORE_WAIT = 1_000
/** How long a store that is down is left alone, so that not every request waits for it. */
const STORE_REST = 2_000
/** So many errors in a row mean that the store is down. One timeout does, since it held a request. */
const STORE_ERRORS = 3
/** The addresses that are known to be refused, at most. */
const MOST_REFUSED = 100_000
/** The least time between two log lines about a store that fails. */
const LOG_EVERY = 60_000

/** Something that is counted: a "quota policy" in the headers. */
interface Quota {
  readonly limit: number
  readonly window: number
  /** Names the count in the store. No two quotas have the same. */
  readonly id: string
  /** What clients are told. */
  readonly name: string
}

interface Policy extends Quota {
  readonly key: RateLimitKey
  readonly refusals: Required<RefusalLimit> | undefined
}

type Rules = Pick<Policy, 'limit' | 'window' | 'key' | 'refusals'>

/** A name as a String of a structured header field (RFC 9651), which is ASCII. */
const quoted = (name: string) => `"${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '\\$&')}"`

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000))

/** A short digest (FNV-1a), to tell the limits apart in the headers without saying what they are of. */
function digest(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** The limits of one app. */
export class Limiter {
  readonly #app: App
  readonly #options: RateLimitOptions
  readonly #store: RateLimitStore
  readonly #default: Policy
  /** By name in lower case: a client compares the names of policies without regard to case. */
  readonly #named = new Map<string, Policy>()
  /** The limits without a name, by controller, and by method for one on a route. */
  readonly #unnamed = new Map<Class, Map<string | symbol | undefined, Policy>>()
  /** The policies that have counted a request, each with the client it was counted for. */
  readonly #counted = new WeakMap<Context, Map<Policy, string | undefined>>()
  /** The headers for a request's response. */
  readonly #headers = new WeakMap<Context, Record<string, string>>()
  /** The requests that guards have not let pass yet, each with what ends its turn at the limit that waits to hear. */
  readonly #undecided = new WeakMap<Context, () => void>()
  /** By address and limit. */
  readonly #turns = new Turns()
  /** The turn of the request whose guards ask: for a request that they make to the app itself. */
  readonly #guarding = new AsyncLocalStorage<Turn>()
  /** The addresses whose refusals are used up. Only those are here, so a flood is no way to the front. */
  readonly #refused = new Windows<{ end: number }>()
  #limited = false
  /** When the store may be asked again, after a failure. */
  #restsUntil: number | undefined
  readonly #probe = new Probe(STORE_WAIT)
  #errorsInRow = 0
  #failures = 0
  #lastError: unknown
  #loggedAt = Number.NEGATIVE_INFINITY
  #warned = false

  constructor(app: App, options: RateLimitOptions) {
    this.#app = app
    this.#options = options
    this.#store = options.store ?? memoryStore()
    this.#default = { ...this.#rulesOf(options), id: 'default', name: 'default' }
    this.#named.set('default', this.#default)
  }

  /** A limit with what it leaves out filled in from the plugin's options. */
  #rulesOf({
    limit,
    window,
    key = this.#options.key ?? 'address',
    refusals = this.#options.refusals ?? {},
  }: Limit): Rules {
    if (key === 'address' || refusals === false) return { limit, window, key, refusals: undefined }
    const { statuses = [401] } = refusals
    return {
      limit,
      window,
      key,
      refusals: { limit: refusals.limit ?? limit, window: refusals.window ?? window, statuses },
    }
  }

  /** The limit of a route: its own, its controller's, or the default. */
  #policyOf(route: RouteInfo): Policy | undefined {
    const { controller, handlerName } = route
    const own = getMemberMeta(controller, handlerName, LIMIT)
    const given = own ?? getClassMeta(controller, LIMIT)
    if (given === undefined) return this.#default
    if (given === false) return undefined
    const { name } = given
    const rules = this.#rulesOf(given)
    if (name !== undefined) {
      const same = this.#named.get(name.toLowerCase())
      if (!same) {
        const policy = { ...rules, id: `name:${name.toLowerCase()}`, name }
        this.#named.set(name.toLowerCase(), policy)
        return policy
      }
      const { limit, window, key, refusals } = same
      if (
        rules.key === key &&
        JSON.stringify([rules.limit, rules.window, rules.refusals]) ===
          JSON.stringify([limit, window, refusals])
      ) {
        return same
      }
      throw new Error(
        `hino: two rate limits are named "${name}", and they differ. Limits with one name share a count, so ` +
          'give them the same limit, window, key and refusals, or two names.',
      )
    }
    // The rows of one handler, for its versions and its paths, are one limit.
    const member = own === undefined ? undefined : handlerName
    let policies = this.#unnamed.get(controller)
    if (!policies) {
      policies = new Map()
      this.#unnamed.set(controller, policies)
    }
    let policy = policies.get(member)
    if (!policy) {
      policy = this.#unnamedPolicy(controller, member, rules)
      policies.set(member, policy)
    }
    return policy
  }

  /**
   * The id of a limit without a name is one of its routes, since no two routes of an app are
   * equal, while two controllers may have one name. Of several it is the first in the
   * alphabet, so the order they are listed in does not matter. The whole route table is known
   * once the app is built, so the id is made with the first request.
   */
  #unnamedPolicy(controller: Class, member: string | symbol | undefined, rules: Rules): Policy {
    const routes = () =>
      this.#app
        .routes()
        .filter(
          (route) =>
            route.controller === controller && (member === undefined || route.handlerName === member),
        )
        .map(({ method, path, version }) => `${method} ${path}${version === undefined ? '' : `@${version}`}`)
        .sort()
    let id: string | undefined
    let name: string | undefined
    return {
      ...rules,
      get id() {
        id ??= `${member === undefined ? 'controller' : 'route'}:${routes()[0]}`
        return id
      },
      get name() {
        name ??= `limit-${digest(this.id)}`
        return name
      },
    }
  }

  steps(route: RouteInfo): RouteSteps | undefined {
    const policy = this.#policyOf(route)
    if (!policy) return undefined
    this.#limited = true
    const byAddress = policy.key === 'address'
    const refusals = route.guards.length > 0 ? policy.refusals : undefined
    return {
      before: async (c, next) => {
        if (byAddress) await this.#count(c, policy)
        if (refusals && !this.#options.skip?.(c)) await this.#watchGuards(c, policy, refusals, next)
        else await next()
        const headers = this.#headers.get(c)
        // A client that reads "none left" on a redirect would wait before it follows it.
        if (!headers || (c.res.status >= 300 && c.res.status < 400)) return
        this.#headers.delete(c)
        for (const [name, value] of Object.entries(headers)) c.header(name, value)
      },
      ...(byAddress
        ? {}
        : {
            afterGuards: (c) => {
              this.#undecided.get(c)?.()
              this.#undecided.delete(c)
              return this.#count(c, policy)
            },
          }),
      problems:
        this.#options.onStoreError === 'refuse'
          ? { 429: 'Too many requests', 503: 'The rate limit could not be checked' }
          : { 429: 'Too many requests' },
    }
  }

  /**
   * Counts the request, and throws when it is one too many. A request can come to a policy twice, at a
   * mounted router and at a controller below its path, and counts once: a limit by user that knew no user
   * the first time, as at a public router, counts the user the second time too. A tool call is made for a request
   * that may have been counted on its way to the MCP endpoint. That count is the call's when it was for the
   * same client: without guards the endpoint knows no user, and has counted the address. And it is of one
   * call alone, since a request may carry several.
   */
  async #count(c: Context, policy: Policy): Promise<void> {
    if (this.#options.skip?.(c)) return
    let counted = this.#counted.get(c)
    const again = counted?.has(policy) === true
    const before = counted?.get(policy)
    // Nothing is left to find out, or it is being asked right now.
    if (again && (policy.key === 'address' || before === undefined || before.startsWith('key:'))) return
    if (!counted) {
      counted = new Map()
      this.#counted.set(c, counted)
    }
    // Both before the key is asked for, which may take a while or read the body.
    counted.set(policy, undefined)
    const origin = originOf(c)
    const client = await this.#clientOf(c, policy)
    counted.set(policy, client)
    // Still no user: the address has been counted.
    if (again && !client.startsWith('key:')) return
    const theirs = origin && this.#counted.get(origin)
    if (theirs?.get(policy) === client) {
      theirs.delete(policy)
      return
    }
    const hit = await this.#hit(policy, client)
    if (!hit) return
    if (hit.count > policy.limit) {
      this.#headers.delete(c)
      throw this.#tooMany(policy, hit.resetIn)
    }
    this.#headers.set(c, this.#headersFor(policy, policy.limit - hit.count, hit.resetIn))
  }

  #headersFor(policy: Quota, left: number, resetIn: number): Record<string, string> {
    if (this.#options.headers === false) return {}
    const name = quoted(policy.name)
    return {
      'ratelimit-policy': `${name};q=${policy.limit};w=${seconds(policy.window)}`,
      ratelimit: `${name};a=${left};w=${seconds(resetIn)}`,
    }
  }

  #tooMany(policy: Quota, resetIn: number): TooManyRequestsException {
    const wait = seconds(resetIn)
    return new TooManyRequestsException(`Try again in ${wait} ${wait === 1 ? 'second' : 'seconds'}`, {
      headers: { 'retry-after': String(wait), ...this.#headersFor(policy, 0, resetIn) },
    })
  }

  /**
   * For a limit that is counted after the guards: what they refuse is counted here, by address,
   * or tokens could be guessed without end. Once that is used up the address is refused in
   * front of the guards, so that a right guess is not told from a wrong one. No more than the
   * limit are at the guards at a time, or any number sent at once would all be tried.
   */
  async #watchGuards(
    c: Context,
    policy: Policy,
    refusals: Required<RefusalLimit>,
    next: () => Promise<void>,
  ): Promise<void> {
    const { limit, window, statuses } = refusals
    const quota = { limit, window, id: `refused:${policy.id}`, name: `${policy.name}-refusals` }
    const address = this.#addressOf(c)
    const key = `${quota.id}|${window}|${address}`
    const known = this.#refused.get(key)
    if (known) throw this.#tooMany(quota, known.end - Date.now())

    // A guard that asks the app itself would wait for its own request. That one has the turn of both.
    const outer = this.#guarding.getStore()
    const own = outer === undefined || outer.decided
    let turn: Turn | undefined = outer
    if (own) {
      const given = this.#turns.enter(key, limit, () => c.req.raw.signal)
      turn = given instanceof Promise ? await given : given
      const since = this.#refused.get(key)
      if (since) {
        if (turn) this.#turns.leave(turn)
        throw this.#tooMany(quota, since.end - Date.now())
      }
      if (!turn) {
        throw new TooManyRequestsException(
          'Many requests from this address are waiting to be checked. Try again in 1 second',
          { headers: { 'retry-after': '1' } },
        )
      }
    }
    const end = () => {
      if (!own) return
      turn!.decided = true
      this.#turns.leave(turn!)
    }
    this.#undecided.set(c, end)
    try {
      await (own ? this.#guarding.run(turn!, next) : next())
      // The guards let it pass: whatever the answer is, it is not theirs.
      if (this.#undecided.get(c) !== end) return
      const thrown = (c.error as { status?: unknown } | undefined)?.status
      if (!statuses.includes(c.res.status) && !statuses.includes(thrown as number)) return
      // The refusal that reaches the limit uses it up, so for the store one less is the limit.
      const hit = await this.#hit({ ...quota, limit: limit - 1 }, address)
      if (!hit || hit.count < limit) return
      this.#refused.sweep()
      // One that has to go costs a guess: the store has its count, and says so at the next refusal.
      if (this.#refused.size >= MOST_REFUSED) this.#refused.dropOldest()
      this.#refused.set(key, { end: Date.now() + hit.resetIn })
    } finally {
      end()
    }
  }

  /** Whom to count, with a word in front so that no user id is ever another client's address. */
  async #clientOf(c: Context, policy: Policy): Promise<string> {
    if (policy.key !== 'address') {
      const value = await policy.key(c)
      if (value !== undefined && value !== null && value !== '') return `key:${value}`
    }
    return this.#addressOf(c)
  }

  #addressOf(c: Context): string {
    const address = clientAddress(c)
    if (address !== undefined) return `address:${networkOf(address)}`
    if (!this.#warned) {
      this.#warned = true
      this.#app.logger.warn(
        'The rate limit cannot tell clients apart: nothing says the address of a request, so all such ' +
          'requests share one count. Behind a proxy set `trustProxy`, or give the limit a `key`.',
        { path: c.req.path },
      )
    }
    return 'unknown'
  }

  /** Asks the store. `undefined` when it fails and the request may pass. */
  async #hit({ id, window, limit }: Quota, client: string): Promise<RateLimitCount | undefined> {
    const rests = this.#restsUntil !== undefined
    if (rests && (this.#probe.runs || performance.now() < this.#restsUntil!)) return this.#uncounted()
    const end = rests ? this.#probe.begin() : undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    try {
      // With the window in the key, a limit whose window was changed does not wait for the end
      // of the old one.
      const answer = this.#store.hit(`${id}|${window}|${client}`, window, limit)
      const hit =
        'then' in answer
          ? await Promise.race([
              answer,
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                  timedOut = true
                  reject(new Error(`The store did not answer in ${STORE_WAIT} ms`))
                }, STORE_WAIT)
              }),
            ])
          : answer
      // Not a number would be under every limit.
      if (!(hit.count >= 1) || !Number.isFinite(hit.resetIn)) {
        throw new Error('The store answered without a count')
      }
      this.#restsUntil = undefined
      this.#errorsInRow = 0
      return hit
    } catch (error) {
      this.#lastError = error
      this.#errorsInRow++
      if (rests || timedOut || this.#errorsInRow >= STORE_ERRORS)
        this.#restsUntil = performance.now() + STORE_REST
      return this.#uncounted()
    } finally {
      clearTimeout(timer)
      end?.()
    }
  }

  /** What becomes of a request that the store did not count. */
  #uncounted(): undefined {
    const refuse = this.#options.onStoreError === 'refuse'
    this.#failures++
    const now = Date.now()
    if (now - this.#loggedAt >= LOG_EVERY) {
      this.#app.logger.error(
        refuse
          ? 'The rate limit store failed: requests are refused'
          : 'The rate limit store failed: requests pass uncounted',
        { error: forLog(this.#lastError), requests: this.#failures },
      )
      this.#loggedAt = now
      this.#failures = 0
    }
    if (!refuse) return undefined
    throw alreadyLogged(
      new ServiceUnavailableException('The rate limit could not be checked', { cause: this.#lastError }),
    )
  }

  warnAboutMemory(): void {
    if (this.#options.store || !this.#limited) return
    // The one app with the sockets of all: its memory is shared by them.
    if (this.#app._platform?.sockets === 'here') return
    if (this.#app.onDemand) {
      this.#app.logger.warn(memoryOnDemand('The rate limit counts', 'rateLimit({ store })'))
      return
    }
    this.#app.logger.warn(
      'The rate limit counts in memory, which this process alone sees. With more than one instance, ' +
        'pass rateLimit({ store: redisStore(redis) }).',
    )
  }
}
