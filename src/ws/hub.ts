import { randomUUID } from 'node:crypto'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context, Next } from 'hono'
import type { App } from '../app.js'
import { forLog } from '../error-for-log.js'
import type { EventTransport } from '../events/index.js'
import { clientAddress, isFromProxy, networkOf } from '../http/client-address.js'
import { copyRequest } from '../http/copy-request.js'
import {
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  ServiceUnavailableException,
  TooManyRequestsException,
} from '../http/exceptions.js'
import { alreadyLogged, isLogged } from '../http/logged.js'
import { setRequestSignal } from '../http/request-scope.js'
import type { Handlers, InnerSteps, RouteInfo } from '../http/router.js'
import { checkResponse } from '../http/schema.js'
import { BEARER, markUpgraded, type SocketsHost, UPGRADE, type Upgrade } from '../http/socket.js'
import type { LogFields } from '../logger.js'
import type { Class } from '../metadata.js'
import type { SocketsElsewhere } from '../on-demand.js'
import { Conn, TIMES } from './connection.js'

/** @internal The plugin's options, checked and filled in. */
export interface Settings {
  readonly origins: readonly string[] | ((origin: string, c: Context) => boolean) | undefined
  readonly caller: ((c: Context) => CallerId | Promise<CallerId>) | undefined
  readonly transport: EventTransport | undefined
  readonly maxMessage: number
  readonly rate: { readonly limit: number; readonly window: number } | false
  readonly maxPerCaller: number | undefined
  readonly maxBuffered: number
  readonly maxAge: number | false
}
export type CallerId = string | number | null | undefined

/** One `@Socket()` method. Its versions are rows of their own and one route here: they share their rooms. */
export interface Kind {
  /** Names the route on every instance. */
  readonly key: string
  readonly where: string
  readonly receive: ReadonlyMap<string, StandardSchemaV1>
  readonly send: ReadonlyMap<string, StandardSchemaV1>
}

/** For a known caller: the tabs of one user. */
const PER_CALLER = 10
/** For an address: many people may share one. */
const PER_ADDRESS = 100
/** How long the closing app waits for handlers that still run, as for `@Idempotent()` requests. */
const DRAIN = 5_000
/** What a message to the other instances begins with. The number changes with its form. */
const KIND = 'sockets'
const VERSION = 1

/** Names that Hino's own client uses for something else. */
const TAKEN = { receive: ['error'], send: ['error', 'open', 'close'] } as const

type Frame = {
  hino?: unknown
  v?: unknown
  event?: unknown
  from?: unknown
  route?: unknown
  room?: unknown
  except?: unknown
  frame?: unknown
  caller?: unknown
}

/**
 * Whether the request is a handshake as RFC 6455 has it, and so one that a server upgrades. Without
 * `upgrade` in its `Connection` header it is an ordinary request for Node, whatever it asks for.
 * Only a GET is one: HEAD comes to the routes of GET too, and the adapter makes a GET of any method.
 */
const wantsUpgrade = (c: Context) =>
  ((c.env as { incoming?: { method?: string } } | undefined)?.incoming?.method ?? c.req.method) === 'GET' &&
  c.req.header('upgrade')?.toLowerCase() === 'websocket' &&
  (c.req.header('connection') ?? '').split(',').some((token) => token.trim().toLowerCase() === 'upgrade')

/** The caller may leave the promise alone: what it would say is in the log, and a rejection nobody hears ends the process. */
function heard(sending: Promise<void>): Promise<void> {
  sending.catch(() => {})
  return sending
}

/** The sockets of one app, their rooms, and what the other instances send to them. */
export class Hub implements SocketsHost {
  /** Names this instance in what it publishes, so that it does not hear itself. */
  readonly #id = randomUUID()
  readonly #kinds = new Map<Class, Map<string | symbol, Kind>>()
  readonly #connections = new Set<Conn>()
  readonly #byRoute = new Map<string, Set<Conn>>()
  readonly #byCaller = new Map<string, Set<Conn>>()
  readonly #rooms = new Map<string, Map<string, Set<Conn>>>()
  /** The requests for an upgrade that are not answered yet, each with what refuses it. */
  readonly #upgrading = new Map<Context, { since: number; refuse: (why?: HttpException) => void }>()
  /** Who was disconnected while an upgrade was on its way: its guards may have looked before that. */
  readonly #disconnected = new Map<string, number>()
  #disconnects = 0
  /** Handlers, methods and `onClose` functions that run. */
  readonly #running = new Set<Promise<unknown>>()
  #upgrade: Upgrade | undefined
  #elsewhere: SocketsElsewhere | undefined
  #unsubscribe: (() => unknown) | undefined
  #sweep: ReturnType<typeof setInterval> | undefined
  #ending: Promise<void> | undefined
  /** Settles when `end()` has: the drain starts before it. */
  readonly #ended: Promise<void>
  #setEnded!: () => void
  #empty: (() => void) | undefined
  readonly #told = new Set<string>()

  constructor(
    readonly app: App,
    readonly settings: Settings,
  ) {
    this.#ended = new Promise((resolve) => {
      this.#setEnded = resolve
    })
  }

  get maxMessage(): number {
    return this.settings.maxMessage
  }

  get maxBuffered(): number {
    return this.settings.maxBuffered
  }

  refusesOrigin(request: Request): boolean {
    const origin = request.headers.get('origin')
    const { origins } = this.settings
    if (origin === null || typeof origins === 'function') return false
    if (origins !== undefined) return !origins.includes(origin)
    return !isSameHost(origin, request.url, request.headers.get('host'))
  }

  serve(upgrade: Upgrade): void {
    this.#upgrade = upgrade
  }

  /** For an app whose sockets are in another one. */
  sendTo(elsewhere: SocketsElsewhere): void {
    this.#elsewhere = elsewhere
  }

  // The route.

  steps(route: RouteInfo): InnerSteps {
    // Not in the constructor: an app without such a route has no sockets to end or to serve.
    if (this.app._sockets !== this) {
      this.app._sockets = this
      this.app._beforeStop(() => this.#drain())
    }
    const kind = this.#kindOf(route)
    return {
      before: (c, next) => this.#arrive(c, next),
      call: (c, input, instance) => this.#open(route, kind, c, input, instance),
    }
  }

  #kindOf({ controller, handlerName, path, version, schemas }: RouteInfo): Kind {
    const methods = this.#kinds.get(controller) ?? new Map<string | symbol, Kind>()
    this.#kinds.set(controller, methods)
    const known = methods.get(handlerName)
    if (known) return known
    const where = `${controller.name}.${String(handlerName)}`
    for (const part of ['receive', 'send'] as const) {
      for (const name of TAKEN[part]) {
        if (!Object.hasOwn(schemas[part] ?? {}, name)) continue
        throw new Error(
          `hino: ${where}: \`${part}\` has an event named "${name}", which Hino's client uses for its own. Give it another name.`,
        )
      }
    }
    const kind = {
      key: version === undefined ? path : `${path}@${version}`,
      where,
      receive: new Map(Object.entries(schemas.receive ?? {})),
      send: new Map(Object.entries(schemas.send ?? {})),
    }
    methods.set(handlerName, kind)
    return kind
  }

  /** The route of a method, for code that has no connection. */
  kind(controller: Class, method: string | symbol): Kind {
    const kind = this.#kinds.get(controller)?.get(method)
    if (kind) return kind
    throw new Error(
      `hino: Sockets.of(${controller.name}, '${String(method)}'): this app has no such @Socket() route. Is ` +
        `${controller.name} in \`controllers\`?`,
    )
  }

  /** In front of the route's guards. */
  async #arrive(c: Context, next: Next): Promise<void> {
    if (this.#ending) throw this.#leaving()
    // Not an upgrade: the guards are asked, and then it is a 426.
    if (!wantsUpgrade(c)) return next()
    this.#checkOrigin(c)
    this.#readBearer(c)
    const refused = new Promise<never>((_resolve, reject) => {
      this.#upgrading.set(c, { since: this.#disconnects, refuse: (why = this.#leaving()) => reject(why) })
    })
    try {
      // A guard or a method that never answers must not keep the server from closing.
      await Promise.race([next(), refused])
    } finally {
      this.#upgrading.delete(c)
      this.#forgetDisconnected()
      this.#checkEmpty()
    }
  }

  /**
   * What was disconnected before the oldest upgrade that is left began concerns none of them. Both maps
   * are in the order of their numbers.
   */
  #forgetDisconnected(): void {
    const oldest = this.#upgrading.values().next().value?.since ?? Number.POSITIVE_INFINITY
    for (const [caller, number] of this.#disconnected) {
      if (number > oldest) break
      this.#disconnected.delete(caller)
    }
  }

  #leaving(): HttpException {
    return alreadyLogged(new ServiceUnavailableException('The server is shutting down'))
  }

  #gone(): HttpException {
    return alreadyLogged(new ServiceUnavailableException('The connection ended before the socket opened'))
  }

  /** A browser asks nobody before it opens a socket to another site, and sends that site's cookies. */
  #checkOrigin(c: Context): void {
    const origin = c.req.header('origin')
    // A browser always sends it. What does not is no browser, and could send any.
    if (origin === undefined) return
    const { origins } = this.settings
    let allowed: boolean
    if (origins === undefined)
      allowed = isSameHost(origin, c.req.url, c.req.header('host')) && !this.#isDowngraded(origin, c)
    else if (typeof origins === 'function') allowed = origins(origin, c) === true
    else allowed = origins.includes(origin)
    if (allowed) return
    this.#warnOnce(
      'origin',
      'A socket was refused because of its origin. List the origins that may open one in sockets({ origins }). ' +
        'This is logged once.',
      { origin: origin.slice(0, 200), path: c.req.path },
    )
    throw new ForbiddenException('The origin may not open a socket. See `origins` of sockets()')
  }

  /**
   * A page of `http:` where the proxy in front says that the app is reached by `https:`. The first
   * value is that of the outermost proxy. A client may have written it itself, and gains nothing:
   * the page of another cannot set a header, and the header can only refuse.
   */
  #isDowngraded(origin: string, c: Context): boolean {
    const first = (header: string) => c.req.header(header)?.split(',')[0]?.trim() ?? ''
    const isTls =
      /^https$/i.test(first('x-forwarded-proto')) ||
      /(^|;)\s*proto="?https"?\s*(;|$)/i.test(first('forwarded'))
    if (!isTls || new URL(origin).protocol !== 'http:') return false
    if (isFromProxy(c)) return true
    this.#warnOnce(
      'scheme',
      'A page of http: may open a socket, though a header, `X-Forwarded-Proto` or `Forwarded`, says that the app is reached by https:. The ' +
        'header does not count, for `trustProxy` of createApp() does not name the proxy that sent it. Set it, or ' +
        'list the origins in sockets({ origins }). This is logged once.',
      { origin: origin.slice(0, 200), path: c.req.path },
    )
    return false
  }

  /** A browser cannot send a header with a socket, but it can offer subprotocols. */
  #readBearer(c: Context): void {
    const offered = c.req.header('sec-websocket-protocol')?.split(',')
    if (offered?.[0]?.trim() !== BEARER) return
    const token = offered[1]?.trim()
    const headers = new Headers(c.req.raw.headers)
    if (token && !headers.has('authorization')) headers.set('authorization', `Bearer ${token}`)
    // What reads the headers from here on finds the token in one place, as in any request.
    headers.set('sec-websocket-protocol', BEARER)
    c.req.raw = copyRequest(c.req.raw, { headers })
  }

  /** In place of the route's method: calls it, and answers the upgrade. */
  async #open(
    route: RouteInfo,
    kind: Kind,
    c: Context,
    input: unknown,
    instance: Handlers,
  ): Promise<Response> {
    if (!wantsUpgrade(c)) {
      throw new HttpException('This route is a WebSocket', 426, { headers: { upgrade: 'websocket' } })
    }
    const caller = await this.#callerOf(c)
    if (this.#ending) throw this.#leaving()
    // Left while the guards ran: the listener below would not hear of it any more.
    if (c.req.raw.signal.aborted) throw this.#gone()
    this.#checkPlace(caller, c)
    const conn = new Conn(this, kind, route.path, c, caller)
    this.#add(conn)
    // The client may go while the method runs.
    c.req.raw.signal.addEventListener('abort', () => conn.abandoned(), { once: true })
    setRequestSignal(c, conn.signal)
    const upgrading = this.#upgrading.get(c)
    const signedOut = upgrading !== undefined && (this.#disconnected.get(caller) ?? 0) > upgrading.since
    try {
      if (signedOut) {
        // The socket opens only to say so: a refused upgrade has no code, and the client would come back.
        conn.signOut()
      } else {
        const calling = (async () => instance[route.handlerName]!(input, conn))()
        this.track(calling)
        conn.handle(handlersOf(kind, await calling))
      }
      if (this.#ending) throw this.#leaving()
      if (conn.ended) throw this.#gone()
      const env = c.env as { [UPGRADE]?: Upgrade } | undefined
      const answer = await (env?.[UPGRADE] ?? this.#upgrade)?.(c, conn)
      if (!answer) {
        throw new Error(
          'hino: this server cannot open a WebSocket. Serve the app with listen() of hinojs/node, or give your own ' +
            'server `websocket: await websocket(app)`. In a test use connect() of hinojs/testing, not app.request().',
        )
      }
      // Its connection broke before the server could take it: that is no 101.
      if (conn.ended) throw this.#gone()
      for (const [name, value] of route.headers) c.header(name, value)
      // What was given to `c.header()` goes on a response that `c` makes, and this one is the server's.
      for (const [name, value] of c.body(null).headers) answer.headers.append(name, value)
      markUpgraded(c)
      return answer
    } catch (error) {
      conn.abandoned()
      throw error
    }
  }

  /** With a word in front, so that no user id is ever another client's address. */
  async #callerOf(c: Context): Promise<string> {
    const id = await this.settings.caller?.(c)
    if (id !== undefined && id !== null && id !== '') return `key:${id}`
    const address = clientAddress(c)
    return address === undefined ? 'unknown' : `address:${networkOf(address)}`
  }

  #checkPlace(caller: string, c: Context): void {
    const known = caller.startsWith('key:')
    const limit = this.settings.maxPerCaller ?? (known ? PER_CALLER : PER_ADDRESS)
    if ((this.#byCaller.get(caller)?.size ?? 0) < limit) return
    if (!known) {
      this.#warnOnce(
        'address',
        `An address has ${limit} sockets open, and one more was refused. Behind a proxy every client has the ` +
          "proxy's address until `trustProxy` is set. With sockets({ caller }) users are counted, not addresses. " +
          'This is logged once.',
        { path: c.req.path },
      )
    }
    throw new TooManyRequestsException('Too many open sockets')
  }

  #warnOnce(what: string, message: string, fields: LogFields): void {
    if (this.#told.has(what)) return
    this.#told.add(what)
    this.app.logger.warn(message, fields)
  }

  // The connections.

  #add(conn: Conn): void {
    this.#connections.add(conn)
    addTo(this.#byRoute, conn.kind.key, conn)
    addTo(this.#byCaller, conn.caller, conn)
    if (this.#sweep) return
    const { maxAge } = this.settings
    const every = maxAge === false ? TIMES.ping : Math.min(TIMES.ping, Math.max(maxAge / 10, 10))
    // In a Durable Object it has one more use: a timer that is set keeps the object in memory.
    this.#sweep = setInterval(() => {
      const now = Date.now()
      for (const each of [...this.#connections]) each.check(now)
    }, every)
    this.#sweep.unref?.()
  }

  /** Called by the connection, once, when it has ended. */
  drop(conn: Conn): void {
    this.#connections.delete(conn)
    removeFrom(this.#byRoute, conn.kind.key, conn)
    removeFrom(this.#byCaller, conn.caller, conn)
    // `conn.rooms` stays as it was, for its `onClose`.
    for (const room of conn.rooms) this.exit(conn, room)
    if (this.#connections.size === 0) {
      clearInterval(this.#sweep)
      this.#sweep = undefined
    }
    this.#checkEmpty()
  }

  /** Called by a connection that did not open in time: its place is free, and its request is answered. */
  refuse(conn: Conn): void {
    this.#upgrading
      .get(conn.c)
      ?.refuse(alreadyLogged(new ServiceUnavailableException('The socket took too long to open')))
  }

  enter(conn: Conn, room: string): void {
    const { key } = conn.kind
    const rooms = this.#rooms.get(key) ?? new Map<string, Set<Conn>>()
    this.#rooms.set(key, rooms)
    addTo(rooms, room, conn)
  }

  exit(conn: Conn, room: string): void {
    const rooms = this.#rooms.get(conn.kind.key)
    if (rooms) removeFrom(rooms, room, conn)
  }

  /** Keeps the app from stopping its plugins while the work runs, for a time. */
  track(work: Promise<unknown>): void {
    const settled = work.then(
      () => {},
      () => {},
    )
    this.#running.add(settled)
    void settled.then(() => this.#running.delete(settled))
  }

  // Sending.

  /**
   * Makes the frame of an event and gives it to `write`: at once, unless the schema waits, so two
   * sends keep their order. The promise need not be looked at: what goes wrong is logged here.
   */
  encoded(
    kind: Kind,
    event: string,
    data: unknown,
    write: (frame: string) => void | Promise<void>,
  ): Promise<void> {
    const refuse = (error: unknown): never => {
      if (error instanceof HttpException && isLogged(error)) throw error
      this.app.logger.error('A socket event could not be sent', {
        route: kind.where,
        event,
        error: forLog(error),
      })
      throw alreadyLogged(new InternalServerErrorException(undefined, { cause: error }))
    }
    const finish = (result: StandardSchemaV1.Result<unknown>) => {
      if (result.issues) {
        this.app.logger.error('A socket event does not match the `send` schema', {
          route: kind.where,
          event,
          issues: result.issues.map((issue) => issue.message),
        })
        throw alreadyLogged(new InternalServerErrorException())
      }
      return write(JSON.stringify({ event, data: result.value }))
    }
    try {
      const schema = kind.send.get(event)
      if (!schema) throw new Error(`\`send\` of the route has no event "${event}"`)
      const result = this.app._validateResponses ? checkResponse(schema, data) : { value: data }
      const sending = result instanceof Promise ? result.then(finish) : finish(result)
      return heard(Promise.resolve(sending).catch(refuse))
    } catch (error) {
      return heard(Promise.reject(error).catch(refuse))
    }
  }

  /** The sockets of a route that are in a room, or with `undefined` all of them. */
  room(kind: Kind, name: string | undefined, except: readonly string[] = []) {
    return {
      send: (event: string, data?: unknown) =>
        this.encoded(kind, event, data, (frame) => {
          const room = name ?? null
          if (this.#elsewhere) return this.#ask(this.#elsewhere.send(kind.key, room, except, frame))
          this.deliver(kind.key, room, except, frame)
          return this.#publish({ route: kind.key, room, except, frame })
        }),
      except: (conn: { readonly id: string }) => this.room(kind, name, [...except, conn.id]),
    }
  }

  deliver(route: string, room: string | null, except: readonly unknown[], frame: string): void {
    const conns = room === null ? this.#byRoute.get(route) : this.#rooms.get(route)?.get(room)
    for (const conn of conns ?? []) if (!except.includes(conn.id)) conn.write(frame)
  }

  async disconnect(caller: CallerId): Promise<void> {
    if (!this.settings.caller) {
      throw new Error(
        'hino: Sockets.disconnect(): the app does not say whose a socket is. Give sockets() a `caller`.',
      )
    }
    if (caller === undefined || caller === null || caller === '') {
      throw new Error('hino: Sockets.disconnect(): the caller is missing.')
    }
    const key = `key:${caller}`
    if (this.#elsewhere) return this.#ask(this.#elsewhere.disconnect(key))
    this.signOut(key)
    await this.#publish({ caller: key })
  }

  signOut(caller: string): void {
    if (this.#upgrading.size > 0) {
      // Deleted first, so that it goes to the end.
      this.#disconnected.delete(caller)
      this.#disconnected.set(caller, ++this.#disconnects)
    }
    for (const conn of [...(this.#byCaller.get(caller) ?? [])]) conn.signOut()
  }

  // The other instances.

  #publish(message: object): Promise<void> {
    const { transport } = this.settings
    if (!transport) return Promise.resolve()
    // Not after anything that waits: the transport gets the messages in the order they were sent.
    const published = (async () =>
      transport.publish(JSON.stringify({ hino: KIND, v: VERSION, from: this.#id, ...message })))()
    return this.#orLogged(published, 'A socket message did not reach the other instances')
  }

  #ask(asked: Promise<void>): Promise<void> {
    return this.#orLogged(asked, 'A message did not reach the sockets')
  }

  #orLogged(sending: Promise<void>, failure: string): Promise<void> {
    return heard(
      sending.catch((error) => {
        this.app.logger.error(failure, { error: forLog(error) })
        throw alreadyLogged(new InternalServerErrorException(undefined, { cause: error }))
      }),
    )
  }

  async connect(): Promise<void> {
    const { transport } = this.settings
    if (!transport) {
      this.app.logger.warn(
        'Rooms reach the sockets of this process alone. With more than one instance, pass sockets({ transport: ' +
          "redisTransport(redis, { channel: 'app:sockets' }) }). For one instance, `transport: memoryTransport()` says so.",
      )
      return
    }
    this.#unsubscribe = await transport.subscribe(
      (message) => this.#hear(message),
      (error) => this.app.logger.warn('Socket transport error', { error: forLog(error) }),
    )
  }

  async leave(): Promise<void> {
    const unsubscribe = this.#unsubscribe
    this.#unsubscribe = undefined
    await unsubscribe?.()
  }

  #hear(text: string): void {
    let message: Frame | null | undefined
    try {
      message = JSON.parse(text)
    } catch {}
    const { hino, v, event, from, route, room, except, frame, caller } = message ?? {}
    // A broadcast of `events()`, which was given the same channel.
    if (hino === undefined && typeof event === 'string' && typeof from === 'string') return
    if (hino === KIND && v !== VERSION) {
      this.#warnOnce(
        'version',
        'Socket transport: an instance with another version of Hino sends messages that this one does not know. ' +
          'Its rooms and this one do not reach each other. This is logged once.',
        { version: String(v).slice(0, 100) },
      )
      return
    }
    if (hino !== KIND) {
      this.app.logger.warn('Socket transport: a message that is not for sockets was ignored')
      return
    }
    if (from === this.#id) return
    if (typeof caller === 'string') {
      this.signOut(caller)
    } else if (
      typeof route === 'string' &&
      (typeof room === 'string' || room === null) &&
      Array.isArray(except) &&
      typeof frame === 'string'
    ) {
      this.deliver(route, room, except, frame)
    } else {
      this.app.logger.warn('Socket transport: a message that is not for sockets was ignored')
    }
  }

  // The end.

  end(grace: number): Promise<void> {
    this.#ending ??= this.#end(grace)
    return this.#ending
  }

  async #end(grace: number): Promise<void> {
    // Not async before this point: `#ending` must be set before anything else can run.
    const empty = new Promise<void>((resolve) => {
      this.#empty = resolve
    })
    for (const conn of [...this.#connections]) conn.shut(1001, 'Server shutting down', grace)
    const timer = setTimeout(() => {
      for (const conn of [...this.#connections]) conn.cut()
      for (const { refuse } of [...this.#upgrading.values()]) refuse()
    }, grace)
    this.#checkEmpty()
    await empty
    clearTimeout(timer)
    this.#setEnded()
  }

  #checkEmpty(): void {
    if (this.#connections.size === 0 && this.#upgrading.size === 0) this.#empty?.()
  }

  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.all([...this.#running])
  }

  /** What the app waits for before it stops the plugins: a handler that runs still needs its database. */
  async #drain(): Promise<void> {
    await this.#ended
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), DRAIN)
    })
    if (await Promise.race([this.idle().then(() => false), late])) {
      this.app.logger.warn('Handlers of sockets still run, and the app closes without them', {
        handlers: this.#running.size,
      })
    }
    clearTimeout(timer)
  }
}

function addTo<T>(map: Map<string, Set<T>>, key: string, value: T): void {
  const set = map.get(key)
  if (set) set.add(value)
  else map.set(key, new Set([value]))
}

function removeFrom<T>(map: Map<string, Set<T>>, key: string, value: T): void {
  const set = map.get(key)
  if (set?.delete(value) && set.size === 0) map.delete(key)
}

/**
 * A page of `http:` may be anyone's who is in between, so it opens no socket to a server that has TLS
 * itself. Behind a proxy that ends TLS the app sees `http`: see `#isDowngraded`. The scheme of the
 * origin also says which port is left out of the address. An origin of another scheme is an application
 * or an extension, and none of this host's pages.
 */
function isSameHost(origin: string, url: string, asked: string | null | undefined): boolean {
  try {
    const { protocol, host } = new URL(origin)
    if (host === '' || (protocol !== 'http:' && protocol !== 'https:')) return false
    if (protocol === 'http:' && new URL(url).protocol === 'https:') return false
    const own = asked ?? new URL(url).host
    return new URL(`${protocol}//${own}`).host === host
  } catch {
    return false
  }
}

/** What the method returned, when it has a function of its own for each event of `receive`. */
function handlersOf(kind: Kind, result: unknown): Record<string, (data: unknown) => unknown> {
  const handlers = (typeof result === 'object' && result !== null ? result : {}) as Record<
    string,
    (data: unknown) => unknown
  >
  const missing = [...kind.receive.keys()].filter(
    (event) => !Object.hasOwn(handlers, event) || typeof handlers[event] !== 'function',
  )
  if (missing.length === 0) return handlers
  throw new Error(
    `hino: ${kind.where} has to return an object with a function for each event of \`receive\`. Missing: ${missing.join(', ')}.`,
  )
}
