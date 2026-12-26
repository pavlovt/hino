import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Container } from '../di/container.js'
import { UnauthorizedException } from '../http/exceptions.js'
import { type ExecutionContext, type GuardFunction, SENDER_GUARDS } from '../http/guards.js'
import { rawBody } from '../http/raw-body.js'
import { Logger } from '../logger.js'

/** What every refusal says: nothing of which check failed. The log has the reason. */
const REFUSED = 'The webhook signature is missing or wrong'
const TOLERANCE = 5 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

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
  },
  github: { header: 'x-hub-signature-256', prefix: 'sha256=' },
  slack: {
    header: 'x-slack-signature',
    prefix: 'v0=',
    timestamp: { header: 'x-slack-request-timestamp' },
    signed: 'v0:{timestamp}:{body}',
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
  const { prefix = '', encoding = 'hex', timestamp, signed = '{body}' } = scheme
  const header = headerName(scheme.header, 'scheme.header')
  // The header is split at these, so such a prefix would find nothing, ever.
  for (const given of [prefix, timestamp && 'prefix' in timestamp ? timestamp.prefix : '']) {
    if (/[\s,]/.test(given)) throw fail('a prefix has neither a comma nor white space in it.')
  }
  if (encoding !== 'hex' && encoding !== 'base64') throw fail("`scheme.encoding` is 'hex' or 'base64'.")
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
 * **It does not notice a repeat.** Whoever has seen a signed request can send it again: within
 * `tolerance`, and with a scheme without a time, such as that of GitHub, for ever. A sender repeats
 * its own requests too. So do the work once for each id of a delivery: the guide has a recipe.
 *
 * It runs on a `@Public()` route too, which takes off the guards that ask who is logged in. The
 * handler may have a `body` schema, and `rawBody(c)` gives it the bytes that were checked.
 * A request that does not pass is a `401`, and the log says why.
 */
export function webhookSignature(options: WebhookSignatureOptions): GuardFunction {
  const { secret, scheme = 'standard', tolerance } = options
  const compiled = compiledOf(scheme)
  const { header, id, time } = compiled
  if (tolerance !== undefined) {
    if (!time) throw fail('`tolerance` is for a scheme with a time, and this one has none.')
    if (!Number.isSafeInteger(tolerance) || tolerance < 1000 || tolerance > DAY) {
      throw fail(`\`tolerance\` is a number of milliseconds, from 1000 to ${DAY} (a day), not ${tolerance}.`)
    }
  }
  const window = tolerance ?? TOLERANCE

  let guard: GuardFunction
  let boot: ((container: Container) => GuardFunction) | undefined
  if (typeof secret === 'function') {
    const guards = new WeakMap<Container, GuardFunction>()
    boot = (container) => {
      let own = guards.get(container)
      if (!own) {
        own = checking(compiled, keysOf(container.run(secret), compiled.base64), window)
        guards.set(container, own)
      }
      return own
    }
    guard = () => {
      throw fail('a `secret` that is a function is read at boot: give this guard to @UseGuards() itself.')
    }
  } else {
    guard = checking(compiled, keysOf(secret, compiled.base64), window)
  }

  const names = [header, ...(id ? [id] : []), ...(time && 'header' in time ? [time.header] : [])]
  SENDER_GUARDS.set(guard, {
    problems: { 401: REFUSED },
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
  })
  return guard
}

/** The guard over the keys of the secrets, with a tolerance in milliseconds. */
function checking(compiled: Compiled, keys: readonly Buffer[], window: number): GuardFunction {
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
      if (signatures.some((signature) => timingSafeEqual(signature, expected))) return undefined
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
