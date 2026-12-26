import type { Context } from 'hono'

/**
 * Which proxies in front of the app may say who the client is: how many there are, or their
 * addresses and CIDR ranges, such as `['10.0.0.0/8', '::1']`.
 */
export type TrustProxy = number | readonly string[]

/** 4 bytes for IPv4, 16 for IPv6. An IPv4 address written as IPv6 (`::ffff:1.2.3.4`) is IPv4. */
type Bytes = readonly number[]

function parseV4(text: string): number[] | undefined {
  const parts = text.split('.')
  if (parts.length !== 4) return undefined
  // No leading zeros: `010` is 8 to some programs and 10 to others.
  if (!parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return undefined
  return parts.map(Number)
}

/** The bytes of a list of groups, `2001:db8`, which may end in an IPv4 address. */
function parseGroups(text: string, mayEndInV4: boolean): number[] | undefined {
  if (text === '') return []
  const bytes: number[] = []
  const groups = text.split(':')
  for (const [index, group] of groups.entries()) {
    if (mayEndInV4 && index === groups.length - 1 && group.includes('.')) {
      const v4 = parseV4(group)
      if (!v4) return undefined
      bytes.push(...v4)
    } else {
      if (!/^[\da-f]{1,4}$/i.test(group)) return undefined
      const value = Number.parseInt(group, 16)
      bytes.push(value >> 8, value & 255)
    }
  }
  return bytes
}

function parseV6(text: string): number[] | undefined {
  // The zone of a link-local address, `fe80::1%eth0`, names an interface of this machine.
  const halves = text.replace(/%.*$/, '').split('::')
  if (halves.length > 2) return undefined
  const head = parseGroups(halves[0]!, halves.length === 1)
  if (halves.length === 1) return head?.length === 16 ? head : undefined
  const tail = parseGroups(halves[1]!, true)
  if (!head || !tail || head.length + tail.length > 14) return undefined
  return [...head, ...new Array<number>(16 - head.length - tail.length).fill(0), ...tail]
}

const isMapped = (bytes: Bytes) =>
  bytes.length === 16 &&
  bytes.slice(0, 10).every((byte) => byte === 0) &&
  bytes[10] === 255 &&
  bytes[11] === 255

function parseAddress(text: string): Bytes | undefined {
  // Longer than any address: what a client sends may be as long as a header can be.
  if (text.length > 100) return undefined
  if (!text.includes(':')) return parseV4(text)
  const bytes = parseV6(text)
  return bytes && isMapped(bytes) ? bytes.slice(12) : bytes
}

/** An entry of `X-Forwarded-For`. Some proxies add the port: `1.2.3.4:5678`, `[2001:db8::1]:5678`. */
function parseEntry(entry: string): Bytes | undefined {
  const text = entry.trim()
  const bracketed = /^\[([^\]]*)\](?::\d+)?$/.exec(text)
  return parseAddress(bracketed ? bracketed[1]! : text.replace(/^([\d.]+):\d+$/, '$1'))
}

/** One spelling for each address, so that it can be compared and counted (RFC 5952 for IPv6). */
function format(bytes: Bytes): string {
  if (bytes.length === 4) return bytes.join('.')
  const groups: number[] = []
  for (let i = 0; i < 16; i += 2) groups.push(bytes[i]! * 256 + bytes[i + 1]!)
  // The longest run of zero groups, the first of equals, is `::`. One group alone is `0`.
  let start = 0
  let length = 1
  for (let i = 0; i < 8; i++) {
    let end = i
    while (end < 8 && groups[end] === 0) end++
    if (end - i > length) {
      start = i
      length = end - i
    }
  }
  const hex = (part: number[]) => part.map((group) => group.toString(16)).join(':')
  return length === 1 ? hex(groups) : `${hex(groups.slice(0, start))}::${hex(groups.slice(start + length))}`
}

interface Range {
  bytes: Bytes
  bits: number
}

function parseRange(text: string): Range | undefined {
  const [address, prefix, ...more] = text.split('/')
  const bytes = parseAddress(address!)
  if (!bytes || more.length > 0) return undefined
  const size = bytes.length * 8
  if (prefix === undefined) return { bytes, bits: size }
  if (!/^\d{1,3}$/.test(prefix)) return undefined
  // `::ffff:10.0.0.0/104` is `10.0.0.0/8`.
  const bits = Number(prefix) - (size === 32 && address!.includes(':') ? 96 : 0)
  return bits >= 0 && bits <= size ? { bytes, bits } : undefined
}

function contains(range: Range, bytes: Bytes): boolean {
  if (range.bytes.length !== bytes.length) return false
  for (let bit = 0; bit < range.bits; bit += 8) {
    const mask = range.bits - bit >= 8 ? 255 : (255 << (8 - (range.bits - bit))) & 255
    if ((range.bytes[bit / 8]! & mask) !== (bytes[bit / 8]! & mask)) return false
  }
  return true
}

/** Whether a hop is a trusted proxy: `hop` is 0 for the peer of the connection, 1 for the one behind it. */
type Trust = (hop: number, address: Bytes | undefined) => boolean

/** @internal Checks the `trustProxy` option. `undefined` when it trusts nobody. */
export function compileTrust(option: TrustProxy | undefined): Trust | undefined {
  if (option === undefined) return undefined
  if (typeof option === 'number') {
    if (!Number.isInteger(option) || option < 0) {
      throw new Error(`hino: trustProxy: ${option} is not a number of proxies.`)
    }
    return option === 0 ? undefined : (hop) => hop < option
  }
  if (!Array.isArray(option)) {
    throw new Error(
      'hino: trustProxy takes the number of proxies in front of the app, or a list of their addresses ' +
        "and CIDR ranges, such as ['10.0.0.0/8'].",
    )
  }
  const ranges = option.map((text: unknown) => {
    const range = typeof text === 'string' ? parseRange(text) : undefined
    if (!range) throw new Error(`hino: trustProxy: "${text}" is not an IP address or a CIDR range.`)
    return range
  })
  if (ranges.length === 0) return undefined
  return (_hop, address) => address !== undefined && ranges.some((range) => contains(range, address))
}

/** What the app's first middleware noted of a request. */
interface Arrival {
  peer: string | undefined
  trust: Trust | undefined
}
const ARRIVALS = new WeakMap<Context, Arrival>()

/**
 * @internal For the app's first middleware, which it has when something asks for addresses.
 * The peer is read now, because a connection that the client has closed has none.
 */
export function arrive(c: Context, trust: Trust | undefined): void {
  ARRIVALS.set(c, { peer: peerOf(c), trust })
}

/** For a request that the app makes to itself, the request it is made for. */
const MADE_FOR = new WeakMap<Request, Context>()

/** @internal Says that `request` is made on behalf of the request of `c`, so its caller is the same. */
export function madeFor(request: Request, c: Context): void {
  MADE_FOR.set(request, c)
}

/**
 * @internal For a step that puts another `Request` in the place of the one of `c`: whose request
 * it is stays known.
 */
export function keepAddress(c: Context, request: Request): void {
  const origin = MADE_FOR.get(c.req.raw)
  if (origin) MADE_FOR.set(request, origin)
  else if (!ARRIVALS.has(c)) arrive(c, undefined)
}

/** @internal The request that this one was made for: a tool call of `hinojs/mcp` has one. */
export function originOf(c: Context): Context | undefined {
  return MADE_FOR.get(c.req.raw)
}

/** Who sent a request, where the platform says it beside the connection. */
const SENDERS = new WeakMap<Request, string>()

/** @internal For the entry of such a platform, before the app gets the request. */
export function cameFrom(request: Request, address: string | null): void {
  if (address) SENDERS.set(request, address)
}

/** The other end of the connection, as the runtime's server passes it in `c.env`. */
function peerOf(c: Context): string | undefined {
  const sender = SENDERS.get(c.req.raw)
  if (sender !== undefined) return sender
  type Incoming = { socket?: { remoteAddress?: unknown } }
  type Server = { incoming?: Incoming; requestIP?: (request: Request) => { address?: unknown } | null }
  const env = c.env as (Server & { server?: Server; remoteAddr?: { hostname?: unknown } }) | undefined | null
  if (typeof env !== 'object' || env === null) return undefined
  try {
    const server = env.server ?? env
    const address =
      server.incoming?.socket?.remoteAddress ?? // @hono/node-server
      env.remoteAddr?.hostname ?? // Deno
      (typeof server.requestIP === 'function' ? server.requestIP(c.req.raw)?.address : undefined) // Bun
    return typeof address === 'string' ? address : undefined
  } catch {
    // The socket of an HTTP/2 request throws once its session is over.
    return undefined
  }
}

/**
 * The address of the client that sent the request, or `undefined` when nothing says it, as
 * for `app.request()` in a test.
 *
 * It is the other end of the connection. Behind a proxy that is the proxy, and the client is
 * in `X-Forwarded-For`, a header that anyone can send: it is read only with
 * `createApp({ trustProxy })`, from the right, past the trusted proxies and no further. An
 * IPv4 address in IPv6 form (`::ffff:1.2.3.4`) is returned as IPv4.
 */
export function clientAddress(c: Context): string | undefined {
  const origin = originOf(c)
  if (origin) return clientAddress(origin)
  const arrival = ARRIVALS.get(c)
  const peer = arrival ? arrival.peer : peerOf(c)
  let address = peer === undefined ? undefined : parseAddress(peer)
  const trust = arrival?.trust
  if (trust) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',') ?? []
    // Each proxy adds the address it was called from at the end, so the header is believed as
    // far as the proxies that wrote it are trusted. What is no address ends it: the last hop
    // that was one is the answer, and nothing to the left of it is looked at.
    for (let hop = 0; trust(hop, address) && forwarded.length > 0; hop++) {
      const next = parseEntry(forwarded.pop()!)
      if (!next) break
      address = next
    }
  }
  return address && format(address)
}

/**
 * @internal Whether the other end of the connection is a proxy that `trustProxy` names, so that
 * what it says of the request in a header counts.
 */
export function isFromProxy(c: Context): boolean {
  const { peer, trust } = ARRIVALS.get(c) ?? {}
  return trust?.(0, peer === undefined ? undefined : parseAddress(peer)) === true
}

/**
 * @internal What to count an address by. One client has a whole /64 of IPv6 addresses, and may
 * use another for each request, so those count as one.
 */
export function networkOf(address: string): string {
  const bytes = parseAddress(address)
  if (bytes?.length !== 16) return address
  return `${format([...bytes.slice(0, 8), ...new Array<number>(8).fill(0)])}/64`
}
