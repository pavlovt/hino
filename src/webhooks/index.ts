import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { background } from '../background.js'
import type { Container } from '../di/container.js'
import { forLog } from '../error-for-log.js'
import { ConflictException, ServiceUnavailableException, UnauthorizedException } from '../http/exceptions.js'
import { type ExecutionContext, type GuardFunction, SENDER_GUARDS, type SenderGuard } from '../http/guards.js'
import { ownAnswer } from '../http/own-answer.js'
import { rawBody } from '../http/raw-body.js'
import type { InnerRoute } from '../http/router.js'
import type { IdempotencyRecord, IdempotencyStore } from '../idempotency/store.js'
import { Logger } from '../logger.js'
import { Running } from '../running.js'
import { answerOf, StoreGate, StoreRestsError } from '../store-call.js'

/** What every refusal says: nothing of which check failed. The log has the reason. */
const REFUSED = 'The webhook signature is missing or wrong'
/** What `once` answers while the same delivery is being handled, and without its store. */
const RUNNING = 'This delivery is being handled already'
const UNKNOWN = 'Whether this delivery was handled could not be checked, and nothing was done'
const TOLERANCE = 5 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
/** Longer than the senders that the guide names try again by themselves. */
const KEEP = 7 * DAY
/**
 * How long a delivery is taken for a handler that runs. It is taken again while the handler goes
 * on, so this is how long the sender has to wait when a process ends in the middle.
 */
const CLAIM = 60_000

/** The senders that are known by name: see {@link WebhookSignatureOptions.scheme}. */
export type WebhookSender = 'standard' | 'svix' | 'stripe' | 'github' | 'slack'

export interface WebhookSignatureOptions {
  /**
   * The secret shared with the sender. Several while one is being changed: a request signed with
   * any of them passes. With the schemes `standard` (the default) and `svix` it is base64, with or
   * without `whsec_` in front, as Standard Webhooks has it. With every other scheme it is used as
   * the text it is, whatever it starts with: the `whsec_` of Stripe is a part of the secret.
   *
   * A function is called once when the app starts, and may `inject()`:
   * `secret: () => inject(Env).WEBHOOK_SECRET`.
   */
  secret: string | readonly string[] | (() => string | readonly string[])
  /**
   * How far the time of a request may be from this server's, before or after, in milliseconds.
   * Default 300 000 (five minutes), at least 1000, at most one day. Only for a scheme with a time.
   */
  tolerance?: number
  /**
   * How the sender signs. Default `'standard'`, Standard Webhooks. `'svix'` is the same with the
   * headers `svix-id`, `svix-timestamp` and `svix-signature`. `'stripe'`, `'github'` and `'slack'`
   * are what these senders do; an object describes any other.
   */
  scheme?: WebhookSender | WebhookScheme
  /**
   * Runs the handler once for each delivery: the store remembers those that succeeded, and a repeat
   * is answered like a handler that returns nothing, without running it. A handler that throws, or
   * answers with another status than a 2xx, has not succeeded, and the sender's next try runs it.
   * While one runs, the same delivery is a `409`; without an answer of the store, all are a `503`.
   *
   * It is a store of `hinojs/idempotency`: `redisStore(redis)`, which all instances share, or
   * `memoryStore()` for a single process. It may be the one that `idempotency()` uses. A function is
   * called once when the app starts, and may `inject()`: `once: () => redisStore(inject(REDIS))`.
   */
  once?: IdempotencyStore | (() => IdempotencyStore)
  /**
   * How long `once` remembers a delivery, in milliseconds. Default seven days, at least twice the
   * `tolerance`. Choose more than the time for which the sender tries again. With a scheme that has
   * no time, such as that of GitHub, a recorded request passes again when it is over.
   */
  keep?: number
}

/** How a sender signs its requests, with HMAC-SHA256. */
export interface WebhookScheme {
  /** The header with the signatures, such as `x-hub-signature-256`. */
  header: string
  /**
   * What stands in front of a signature, such as `sha256=` or `v1=`. The header may hold several
   * values, separated by commas or spaces; those that start otherwise are left alone.
   */
  prefix?: string
  /** How a signature is written. Default `hex`. */
  encoding?: 'hex' | 'base64'
  /**
   * Where the time of the request is, in seconds since 1970: in a header of its own, or in the
   * signature header after a prefix such as `t=`. Without it a request can be sent again at any time.
   */
  timestamp?: { header: string } | { prefix: string }
  /**
   * What is signed: `{body}` for the raw body, and `{timestamp}` for the time as the request
   * writes it. Default `{body}`.
   */
  signed?: string
  /**
   * The field of a JSON body with the id of the delivery, such as `id`, for `once`: the sender
   * signs a new time when it tries again, and the id stays. Without it, or in a body that has no
   * such field, a repeat is a request with the same signed content, the time included.
   */
  id?: string
}

/** A scheme with everything that can be decided before a request. */
interface Compiled {
  header: string
  split: RegExp
  prefix: string
  /** The bytes of a signature, or `undefined` for one that is not written as it has to be. */
  decode: (text: string) => Buffer | undefined
  time: { header: string } | { prefix: string } | undefined
  /** The header with the id of the message, which is signed. */
  id: string | undefined
  /** The field of the body with the id of the delivery. */
  field: string | undefined
  /** What is signed in front of the body and after it. */
  before: string
  after: string
  /** Whether a secret is the base64 of the key, and not the key as a text. */
  base64: boolean
}

const HEX = /^[0-9a-f]{64}$/i
/** 32 bytes in the standard alphabet, with its padding. */
const BASE64 = /^[A-Za-z0-9+/]{43}=$/
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

const DECODE = {
  hex: (text: string) => (HEX.test(text) ? Buffer.from(text, 'hex') : undefined),
  base64: (text: string) => (BASE64.test(text) ? Buffer.from(text, 'base64') : undefined),
}

const fail = (message: string) => new Error(`hino: webhookSignature(): ${message}`)

function headerName(name: unknown, what: string): string {
  if (typeof name !== 'string' || !HEADER_NAME.test(name)) throw fail(`\`${what}\` is not a header name.`)
  return name.toLowerCase()
}

const STANDARD: Compiled = {
  header: 'webhook-signature',
  // A proxy that joins two headers of one name puts a comma before the space.
  split: /,? +/,
  prefix: 'v1,',
  decode: DECODE.base64,
  time: { header: 'webhook-timestamp' },
  id: 'webhook-id',
  field: undefined,
  before: '{id}.{timestamp}.',
  after: '',
  base64: true,
}

/** Each as its documentation describes it: the guide links them. */
const SENDERS: Record<Exclude<WebhookSender, 'standard' | 'svix'>, WebhookScheme> = {
  stripe: {
    header: 'stripe-signature',
    prefix: 'v1=',
    timestamp: { prefix: 't=' },
    signed: '{timestamp}.{body}',
    id: 'id',
  },
  github: { header: 'x-hub-signature-256', prefix: 'sha256=' },
  slack: {
    header: 'x-slack-signature',
    prefix: 'v0=',
    timestamp: { header: 'x-slack-request-timestamp' },
    signed: 'v0:{timestamp}:{body}',
    // Of the Events API. A command or an interaction has none, and is not sent again.
    id: 'event_id',
  },
}

function compiledOf(scheme: WebhookSender | WebhookScheme): Compiled {
  if (typeof scheme !== 'string') return compile(scheme)
  if (scheme === 'standard') return STANDARD
  if (scheme === 'svix') {
    const time = { header: 'svix-timestamp' }
    return { ...STANDARD, header: 'svix-signature', id: 'svix-id', time }
  }
  if (!Object.hasOwn(SENDERS, scheme)) {
    throw fail("`scheme` is 'standard', 'svix', 'stripe', 'github', 'slack', or a description of its own.")
  }
  return compile(SENDERS[scheme])
}

function compile(scheme: WebhookScheme): Compiled {
  const { prefix = '', encoding = 'hex', timestamp, signed = '{body}', id } = scheme
  const header = headerName(scheme.header, 'scheme.header')
  // The header is split at these, so such a prefix would find nothing, ever.
  for (const given of [prefix, timestamp && 'prefix' in timestamp ? timestamp.prefix : '']) {
    if (/[\s,]/.test(given)) throw fail('a prefix has neither a comma nor white space in it.')
  }
  if (encoding !== 'hex' && encoding !== 'base64') throw fail("`scheme.encoding` is 'hex' or 'base64'.")
  if (id !== undefined && (typeof id !== 'string' || id === '')) {
    throw fail('`scheme.id` is the name of a field of the body, such as `id`.')
  }
  let time: Compiled['time']
  if (timestamp !== undefined) {
    const inHeader = 'header' in timestamp
    if (inHeader === 'prefix' in timestamp) {
      throw fail('`scheme.timestamp` is either `{ header }` or `{ prefix }`.')
    }
    if (inHeader) time = { header: headerName(timestamp.header, 'scheme.timestamp.header') }
    else if (timestamp.prefix) time = { prefix: timestamp.prefix }
    else throw fail('`scheme.timestamp.prefix` is empty.')
  }
  const parts = signed.split('{body}')
  if (parts.length !== 2) throw fail('`scheme.signed` has to hold `{body}` once.')
  if (/\{(?!timestamp\})\w*\}/.test(parts.join(''))) {
    throw fail('`scheme.signed` knows `{body}` and `{timestamp}`, and nothing else in braces.')
  }
  // A time that is not signed could be changed by whoever sends the request again.
  if (parts.join('').includes('{timestamp}') !== (time !== undefined)) {
    throw fail(
      time
        ? '`scheme.signed` has no `{timestamp}`: a time that is not signed protects nothing.'
        : '`scheme.signed` has `{timestamp}`, and `scheme.timestamp` does not say where it is.',
    )
  }
  return {
    header,
    split: /[\s,]+/,
    prefix,
    decode: DECODE[encoding],
    time,
    id: undefined,
    field: id,
    before: parts[0]!,
    after: parts[1]!,
    base64: false,
  }
}

/** The keys of the secrets. No message here may hold one. */
function keysOf(secret: unknown, base64: boolean): Buffer[] {
  const secrets = typeof secret === 'string' ? [secret] : Array.isArray(secret) ? secret : []
  if (secrets.length === 0) throw fail('`secret` is missing. Is the environment variable set?')
  return secrets.map((value) => {
    if (typeof value !== 'string' || value.trim() === '') {
      throw fail('`secret` is empty or not a string. Is the environment variable set?')
    }
    if (!base64) return Buffer.from(value)
    const text = value.startsWith('whsec_') ? value.slice(6) : value
    const key = Buffer.from(text, 'base64')
    // `Buffer.from` passes over what it cannot read, so it is asked to write the text again.
    if (key.length === 0 || key.toString('base64').replace(/=+$/, '') !== text.replace(/={1,2}$/, '')) {
      throw fail(
        'a `secret` of Standard Webhooks is base64, with or without `whsec_` in front. For another ' +
          'sender, name it or describe how it signs in `scheme`.',
      )
    }
    return key
  })
}

/**
 * A guard that lets a request pass when its sender signed it with a shared secret, and, where the
 * scheme has a time, not long ago:
 * `@UseGuards(webhookSignature({ secret: env.WEBHOOK_SECRET }))`. Only the body is signed, with
 * the id and the time where the scheme has them: not the query or other headers.
 *
 * **It notices a repeat only with `once`.** Whoever has seen a signed request can send it again:
 * within `tolerance`, and with a scheme without a time, such as that of GitHub, for ever. A sender
 * repeats its own requests too. `once: redisStore(redis)` runs the handler once for each delivery.
 *
 * It runs on a `@Public()` route too, which takes off the guards that ask who is logged in. The
 * handler may have a `body` schema, and `rawBody(c)` gives it the bytes that were checked.
 * A request that does not pass is a `401`, and the log says why.
 */
export function webhookSignature(options: WebhookSignatureOptions): GuardFunction {
  const { secret, scheme = 'standard', tolerance, once, keep = KEEP } = options
  const compiled = compiledOf(scheme)
  const { header, id, time } = compiled
  if (tolerance !== undefined) {
    if (!time) throw fail('`tolerance` is for a scheme with a time, and this one has none.')
    if (!Number.isSafeInteger(tolerance) || tolerance < 1000 || tolerance > DAY) {
      throw fail(`\`tolerance\` is a number of milliseconds, from 1000 to ${DAY} (a day), not ${tolerance}.`)
    }
  }
  const window = tolerance ?? TOLERANCE
  if (once === undefined) {
    if (options.keep !== undefined) throw fail('`keep` is for `once`, and there is no `once`.')
  } else {
    if (typeof once !== 'function') checkStore(once)
    // The time of a request may be ahead by the tolerance, and it passes until it is behind by it.
    const least = time ? 2 * window : 1000
    if (!Number.isSafeInteger(keep) || keep < least) {
      throw fail(
        `\`keep\` is a whole number of milliseconds, at least ${least}${time ? ' (twice the `tolerance`)' : ''}, not ${keep}.`,
      )
    }
  }

  let guard: GuardFunction
  let boot: ((container: Container) => GuardFunction) | undefined
  let around: SenderGuard['around']
  if (typeof secret === 'function' || once !== undefined) {
    // A secret that is a text is checked now, and not when the app starts.
    const known = typeof secret === 'function' ? undefined : keysOf(secret, compiled.base64)
    const read = (container: Container) =>
      known ?? keysOf(container.run(secret as () => string | readonly string[]), compiled.base64)
    interface Own {
      guard: GuardFunction
      deliveries: Deliveries | undefined
    }
    const owns = new WeakMap<Container, Own>()
    const ownOf = (container: Container): Own => {
      let own = owns.get(container)
      if (!own) {
        const store = typeof once === 'function' ? checkStore(container.run(once)) : once
        const deliveries = store && new Deliveries(store, keep, container.resolve(Logger))
        own = { guard: checking(compiled, read(container), window, deliveries), deliveries }
        owns.set(container, own)
      }
      return own
    }
    boot = (container) => ownOf(container).guard
    if (once !== undefined) {
      around = (container, route, beforeStop) => ownOf(container).deliveries!.around(route, beforeStop)
    }
    guard = () => {
      throw fail(
        typeof secret === 'function'
          ? 'a `secret` that is a function is read at boot: give this guard to @UseGuards() itself.'
          : '`once` has to see how the handler ends: give this guard to @UseGuards() itself.',
      )
    }
  } else {
    guard = checking(compiled, keysOf(secret, compiled.base64), window)
  }

  const names = [header, ...(id ? [id] : []), ...(time && 'header' in time ? [time.header] : [])]
  SENDER_GUARDS.set(guard, {
    problems: around ? { 401: REFUSED, 409: RUNNING, 503: UNKNOWN } : { 401: REFUSED },
    requestHeaders: Object.fromEntries(
      names.map((name) => [
        name,
        {
          description:
            name === header
              ? 'The signature that the sender made with the shared secret'
              : name === id
                ? 'The id of the message, which is signed'
                : 'The time of the request in seconds since 1970, which is signed',
          required: true,
        },
      ]),
    ),
    ...(boot ? { boot } : {}),
    ...(around ? { around } : {}),
  })
  return guard
}

function checkStore(store: IdempotencyStore): IdempotencyStore {
  const has = (name: keyof IdempotencyStore) => typeof store?.[name] === 'function'
  if (has('claim') && has('keep') && has('release')) return store
  throw fail('`once` is a store of hinojs/idempotency: `redisStore(redis)` or `memoryStore()`.')
}

/** The deliveries that the guard of one app let pass, and which of them are done. */
class Deliveries {
  readonly #store: IdempotencyStore
  readonly #keep: number
  readonly #logger: Logger
  readonly #gate = new StoreGate()
  readonly #running = new Running()
  #waitedFor = false
  /** What the guard found each request to be a delivery of. */
  readonly #ids = new WeakMap<Context, string>()

  constructor(store: IdempotencyStore, keep: number, logger: Logger) {
    this.#store = store
    this.#keep = keep
    this.#logger = logger
  }

  /**
   * Notes which delivery a request is, once its signature is right, by what is signed alone:
   * whoever sends a recorded request again can change everything else, also the other signatures
   * in its header. So the id counts only where it is signed.
   */
  note(
    c: Context,
    { id, field }: Compiled,
    messageId: string,
    signed: readonly [string, Uint8Array, string],
  ) {
    const given = id === undefined ? field && idIn(signed[1], field) : messageId
    if (given) return void this.#ids.set(c, `id:${given}`)
    const hash = createHash('sha256')
    for (const part of signed) hash.update(part)
    this.#ids.set(c, `signed:${hash.digest('hex')}`)
  }

  around(route: InnerRoute, beforeStop: (drain: () => Promise<void>) => void): MiddlewareHandler {
    if (!this.#waitedFor) {
      this.#waitedFor = true
      beforeStop(() => this.#drain())
    }
    // The handler, and not the request's path or version: neither is signed, so another value for a
    // parameter, another path or another version must not make another delivery. The secret that
    // matched is no part of it either: a request may carry a signature for each of two secrets, and
    // whoever sends it again may leave one out.
    const { place } = route
    const name = `${route.method} ${route.path}`
    return async (c, next) => {
      const text = JSON.stringify([place, this.#ids.get(c)])
      const key = `webhook:${createHash('sha256').update(text).digest('hex')}`
      const owner = randomUUID()
      if (!this.#running.begin(owner, key)) {
        throw new ServiceUnavailableException('The server is shutting down, and nothing was done')
      }
      try {
        const begun = new Date().toISOString()
        const first = await this.#take(key, owner, begun)
        if (!first) return await this.#run(c, next, key, owner, begun, name)
        // Also null, from a store of the application's own.
        if (typeof first.response !== 'string') throw new ConflictException(RUNNING)
        this.#logger
          .forRequest(c)
          .info('Webhook sent again, and not handled again', { route: name, path: c.req.path, key })
        return c.body(null, route.emptyStatus as 204)
      } finally {
        this.#running.end(owner)
      }
    }
  }

  async #run(
    c: Context,
    next: () => Promise<void>,
    key: string,
    owner: string,
    begun: string,
    route: string,
  ) {
    // The same owner may take it again, which starts its time anew.
    const again = async () => void (await answerOf(this.#store.claim(key, owner, begun, CLAIM)))
    // One that fails is followed by the next, and by the `keep` at the end, which says so.
    const renewing = setInterval(() => again().catch(() => {}), CLAIM / 4)
    renewing.unref?.()
    let done = false
    try {
      done = (await ownAnswer(c, next)).ok
    } finally {
      clearInterval(renewing)
      await (done ? this.#done(key, owner, begun, route) : this.#failed(key, owner, route))
    }
  }

  /**
   * Waits for the handlers that run and for their deliveries to be remembered, before the store may
   * be closed. A sender that has hung up leaves no connection that the server would wait for.
   */
  async #drain(): Promise<void> {
    const keys = await this.#running.drain()
    if (keys.length === 0) return
    this.#logger.error(
      'The app closes while webhooks are still handled. Those that do not come to an end are handled ' +
        'again when they are sent again',
      { keys },
    )
  }

  /** Takes the delivery. Returns what is there when it is taken. */
  async #take(key: string, owner: string, begun: string): Promise<IdempotencyRecord | undefined> {
    try {
      return (await this.#gate.ask(() => this.#store.claim(key, owner, begun, CLAIM))) ?? undefined
    } catch (cause) {
      // It may be taken all the same, or once the store is back, and nobody would work on it.
      if (!(cause instanceof StoreRestsError)) void background(this.#release(key, owner)).catch(() => {})
      throw new ServiceUnavailableException(UNKNOWN, { cause })
    }
  }

  /** Asynchronous, so that a store that throws at once is a rejection too. */
  async #release(key: string, owner: string): Promise<void> {
    await answerOf(this.#store.release(key, owner))
  }

  /** The work is done, so the sender hears that it is, also when that cannot be remembered. */
  async #done(key: string, owner: string, begun: string, route: string): Promise<void> {
    try {
      const record = { request: begun, response: 'done' }
      if (await answerOf(this.#store.keep(key, owner, record, this.#keep))) return
      this.#logger.error('A webhook may have been handled twice: the store had lost the delivery', {
        route,
        key,
      })
    } catch (error) {
      this.#logger.error('A webhook was handled and could not be remembered: a repeat is handled again', {
        route,
        key,
        error: forLog(error),
      })
    }
  }

  async #failed(key: string, owner: string, route: string): Promise<void> {
    try {
      await this.#release(key, owner)
    } catch (error) {
      this.#logger.error(
        `A webhook that failed could not be given back: its repeats are refused for ${CLAIM / 1000} s`,
        { route, key, error: forLog(error) },
      )
    }
  }
}

/** The id in a field of a JSON body. The body is signed, so the sender wrote it. */
function idIn(body: Uint8Array, field: string): string | undefined {
  let value: unknown
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown
    // A field of its own: a text and a list have a `length`, which is not an id.
    const has = typeof parsed === 'object' && !Array.isArray(parsed) && Object.hasOwn(parsed ?? {}, field)
    value = has ? (parsed as Record<string, unknown>)[field] : undefined
  } catch {
    // Not JSON, such as the form of a Slack command.
    return undefined
  }
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
}

/** The guard over the keys of the secrets, with a tolerance in milliseconds. */
function checking(
  compiled: Compiled,
  keys: readonly Buffer[],
  window: number,
  deliveries?: Deliveries,
): GuardFunction {
  const { header, split, prefix, decode, time, id, before, after } = compiled

  /** Why the request is refused, or `undefined` when it is signed. */
  async function reasonOf({ c }: ExecutionContext): Promise<string | undefined> {
    const given = c.req.header(header)
    if (!given) return `no ${header} header`
    const tokens = given.split(split)
    const signatures: Buffer[] = []
    for (const token of tokens) {
      if (!token.startsWith(prefix)) continue
      const signature = decode(token.slice(prefix.length))
      if (signature) signatures.push(signature)
    }
    if (signatures.length === 0) return `no signature in ${header} is written as the scheme has it`

    let messageId = ''
    if (id !== undefined) {
      messageId = c.req.header(id) ?? ''
      if (!messageId) return `no ${id} header`
    }
    let timestamp = ''
    if (time) {
      if ('header' in time) timestamp = c.req.header(time.header) ?? ''
      else {
        const found = tokens.filter((token) => token.startsWith(time.prefix))
        if (found.length > 1) return 'more than one timestamp'
        timestamp = found[0]?.slice(time.prefix.length) ?? ''
      }
      if (!/^\d{1,15}$/.test(timestamp)) return 'the timestamp is missing or not a number of seconds'
      const now = Math.floor(Date.now() / 1000)
      const age = now - Number(timestamp)
      if (Math.abs(age) * 1000 > window) {
        if (Number(timestamp) > now * 100) return 'the timestamp is in milliseconds, not in seconds'
        return age > 0 ? `the timestamp is ${age} s old` : `the timestamp is ${-age} s in the future`
      }
    }

    const body = await rawBody(c)
    // A function, so that a `$` in an id or a time means nothing.
    const front = before.replace(/\{(id|timestamp)\}/g, (_, name) => (name === 'id' ? messageId : timestamp))
    const back = after.replaceAll('{timestamp}', () => timestamp)
    for (const key of keys) {
      const expected = createHmac('sha256', key).update(front).update(body).update(back).digest()
      // Both are 32 bytes: `decode` lets no other length through.
      if (signatures.some((signature) => timingSafeEqual(signature, expected))) {
        deliveries?.note(c, compiled, messageId, [front, body, back])
        return undefined
      }
    }
    return 'no signature matches the body with any secret'
  }

  return async (context) => {
    const reason = await reasonOf(context)
    if (reason === undefined) return true
    const { c, route } = context
    context
      .get(Logger)
      .forRequest(c)
      .warn('Webhook signature refused', { route: `${route.method} ${route.path}`, reason })
    throw new UnauthorizedException(REFUSED)
  }
}
