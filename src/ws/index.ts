import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { App, type Plugin } from '../app.js'
import { providedBy } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import type { EventTransport } from '../events/index.js'
import { needsPlugin, ROUTES, SOCKET } from '../http/decorators.js'
import type { HandlerInput, RouteSchemas } from '../http/schema.js'
import { type Class, type MemberContext, setMemberMeta, updateMemberMeta } from '../metadata.js'
import { needsProcess } from '../on-demand.js'
import { type CallerId, Hub, type Settings } from './hub.js'

type Events<S, K extends 'receive' | 'send'> = 0 extends 1 & S ? any : S extends Record<K, infer M> ? M : {}
type In<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferInput<T> : never
type Out<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<T> : never
/** The data of an event may be left out when its schema takes `undefined`. */
type DataOf<T> = undefined extends T ? [data?: T] : [data: T]

/** One function for each event of `receive`. It gets the validated data. */
export type Handlers<S extends RouteSchemas> = {
  [E in keyof Events<S, 'receive'>]: (data: Out<Events<S, 'receive'>[E]>) => void | Promise<void>
}

/** A route that receives nothing may return nothing. */
type SocketResult<S extends RouteSchemas> =
  // biome-ignore lint/suspicious/noConfusingVoidType: a method that returns nothing has the type void
  {} extends Handlers<S> ? Handlers<S> | void : Handlers<S>

/** One open socket, as its route sees it. */
export interface Connection<S extends RouteSchemas = {}> {
  /** Unique in the app, on every instance. */
  readonly id: string
  /** The Hono context of the request that opened the socket. What the guards set is in it. */
  readonly c: Context
  /**
   * Sends one event to this client. Before the socket is open it waits in line; on a socket that
   * has ended it does nothing. Rejects when the data does not match the `send` schema, which is
   * logged too, so the promise may be left alone.
   */
  send<E extends keyof Events<S, 'send'> & string>(
    event: E,
    ...data: DataOf<In<Events<S, 'send'>[E]>>
  ): Promise<void>
  /** Puts the socket in a room of its route. It leaves every room when it ends. */
  join(room: string): void
  leave(room: string): void
  /** The rooms the socket is in. In `onClose`, those it was in. */
  readonly rooms: ReadonlySet<string>
  /** A room of this socket's route. The socket need not be in it. */
  room(name: string): Room<S>
  /** Calls `done` once when the connection has ended, whatever ended it. What it throws is logged. */
  onClose(done: (closed: { code: number; reason: string }) => void | Promise<void>): void
  /** Closes the socket. Default 1000. A code from 4400 to 4499 tells Hino's client not to come back. */
  close(code?: number, reason?: string): void
  /** Type only: the route's schemas, which the typed client reads. Never set at run time. */
  readonly '~schemas'?: S
}

/** The sockets of one route that are in a room, on every instance. */
export interface Room<S extends RouteSchemas = {}> {
  /**
   * Sends one event to each of them. The data is checked once. Resolves when the sockets of this
   * instance have it and it is published to the others; rejects when it does not match the
   * schema or could not be published. Both are logged, so the promise may be left alone.
   */
  send<E extends keyof Events<S, 'send'> & string>(
    event: E,
    ...data: DataOf<In<Events<S, 'send'>[E]>>
  ): Promise<void>
  /** The same room without one socket. */
  except(socket: Connection<any>): Room<S>
}

/** The sockets of one route, for code that has no connection: a service, a listener, a consumer. */
export interface SocketRoute<S extends RouteSchemas = {}> {
  room(name: string): Room<S>
  /** Every socket of the route. */
  all(): Room<S>
}

/**
 * The schemas of a socket route's method, from its second parameter, or `never` for any other
 * method.
 */
export type SocketSchemas<F> = F extends (...args: infer A) => unknown
  ? A extends [unknown, infer Second, ...unknown[]]
    ? 0 extends 1 & Second
      ? never
      : Second extends Connection<any>
        ? NonNullable<Second['~schemas']>
        : never
    : never
  : never

type SocketMethods<C> = {
  [M in keyof C]: [SocketSchemas<C[M]>] extends [never] ? never : M
}[keyof C]

/** Reaches the sockets of the app from anywhere: `inject(Sockets)`. */
export class Sockets {
  readonly #hub: Hub

  /** @internal The `sockets()` plugin provides it. */
  constructor(hub: Hub) {
    this.#hub = hub
  }

  /**
   * The sockets of one route, which its controller and method name:
   * `inject(Sockets).of(ChatController, 'join').room('lobby').send('said', message)`. Send from a
   * place that runs once, such as a job: a send reaches every instance.
   */
  of<C extends object, M extends SocketMethods<C>>(
    controller: Class<C>,
    method: M,
  ): SocketRoute<SocketSchemas<C[M]>> {
    const kind = this.#hub.kind(controller, method as string | symbol)
    const route: SocketRoute<any> = {
      room: (name) => this.#hub.room(kind, name) as Room<any>,
      all: () => this.#hub.room(kind, undefined) as Room<any>,
    }
    return route
  }

  /**
   * Closes every socket of a caller with 4401, on every instance: for the place that signs a user
   * out or takes a permission away. An upgrade that is on its way is closed too. Needs the
   * `caller` option.
   */
  disconnect(caller: string | number): Promise<void> {
    return this.#hub.disconnect(caller)
  }
}
providedBy(Sockets, 'sockets', 'hinojs/ws')

/** The name of the plugin, which `@Socket()` asks for. */
const PLUGIN = 'sockets'

/**
 * Makes a method a WebSocket route: `@Socket(':room', schemas)`. The method runs once for each
 * connection, behind the route's guards and with its validated `params`, `query`, `headers` and
 * `cookies`, before the upgrade is answered: what it throws is an HTTP error. It returns the
 * handlers of the connection, one for each event of `receive`. Needs the `sockets()` plugin: an
 * app without it does not start.
 */
export function Socket<const S extends RouteSchemas = {}>(path = '', schemas?: S) {
  return <
    This,
    V extends (
      this: This,
      input: HandlerInput<S>,
      socket: Connection<S>,
    ) => SocketResult<S> | Promise<SocketResult<S>>,
  >(
    _value: V,
    context: ClassMethodDecoratorContext<This, V>,
  ): void => {
    updateMemberMeta(context as MemberContext, ROUTES, (current = []) => [
      { method: 'GET' as const, path, schemas: schemas ?? {} },
      ...current,
    ])
    setMemberMeta(context as MemberContext, SOCKET, true)
    needsPlugin(context as ClassMethodDecoratorContext, PLUGIN, '@Socket() needs sockets() from hinojs/ws')
  }
}

export interface SocketsOptions {
  /**
   * The origins that a browser may open a socket from: a list, such as
   * `['https://app.example.com']`, or a function that returns `true`. Default: the host of the
   * request itself. With the option that host is not allowed by itself. A request without an
   * `Origin` header passes: it is not from a browser.
   */
  origins?: readonly string[] | ((origin: string, c: Context) => boolean)
  /**
   * Whose a socket is: the id of the caller that the guards found. For `maxPerCaller` and
   * `Sockets.disconnect()`. Where it returns nothing, the client's address is counted.
   */
  caller?: (c: Context) => CallerId | Promise<CallerId>
  /**
   * Carries what is sent to rooms, and `disconnect()`, to the other instances of the app:
   * `redisTransport(redis, { channel: 'app:sockets' })`. Without it they reach this process only.
   * Give each application a channel of its own, and not the one of `events()`: two on one channel
   * reach each other's rooms and callers. Not on Cloudflare, where one place has all sockets.
   */
  transport?: EventTransport
  /** The largest message of a client in bytes. Default 65536. */
  maxMessage?: number
  /**
   * How many messages one socket may send in a window of milliseconds, invalid ones too. Default
   * `{ limit: 100, window: 10000 }`; `false` for no limit.
   */
  rate?: { limit: number; window: number } | false
  /**
   * How many sockets one caller may have open in this instance, on Cloudflare in the whole app. Default 10 for a caller that
   * `caller` names, and 100 for an address, which many people may share. A value here is for both.
   */
  maxPerCaller?: number
  /** The bytes that may wait for a client that reads slowly, before its socket is cut. Default 1048576. */
  maxBuffered?: number
  /**
   * Milliseconds after which a socket is closed, a little earlier for some, so that its client
   * connects again and the guards see it again. Default 3600000, an hour; `false` for none.
   */
  maxAge?: number | false
}

function settingsOf(options: SocketsOptions): Settings {
  const { origins, caller, transport, rate = { limit: 100, window: 10_000 } } = options
  const { maxMessage = 65_536, maxPerCaller, maxBuffered = 1_048_576, maxAge = 3_600_000 } = options
  const numbers = {
    maxMessage,
    maxPerCaller,
    maxBuffered,
    maxAge: maxAge === false ? undefined : maxAge,
    ...(rate ? { 'rate.limit': rate.limit, 'rate.window': rate.window } : {}),
  }
  for (const [name, value] of Object.entries(numbers)) {
    if (value === undefined && !name.startsWith('rate.')) continue
    if (!Number.isSafeInteger(value) || value! < 1) {
      throw new Error(`hino: sockets(): \`${name}\` is ${value}. It is a whole number, at least 1.`)
    }
  }
  if (caller !== undefined && typeof caller !== 'function') {
    throw new Error('hino: sockets(): `caller` is a function that says whose a socket is.')
  }
  if (origins !== undefined && typeof origins !== 'function') {
    for (const origin of origins) {
      if (!/^https?:/i.test(origin) && /^[a-z][a-z\d+.-]*:\/\/[^/*]+$/i.test(origin)) continue
      if (URL.canParse(origin) && new URL(origin).origin === origin) continue
      throw new Error(
        `hino: sockets(): \`origins\` has "${origin}", which no browser sends. An origin is a scheme and a host in ` +
          'lower case, without a path: "https://app.example.com". For anything else, give a function.',
      )
    }
  }
  return { origins, caller, transport, maxMessage, rate, maxPerCaller, maxBuffered, maxAge }
}

/**
 * WebSockets: `createApp({ plugins: [sockets()] })`, then `@Socket()` on a controller's method.
 * Served by `listen()` of `hinojs/node`, with the `ws` package installed, and on Cloudflare by
 * `socketObject()` of `hinojs/cloudflare/objects`.
 */
export function sockets(options: SocketsOptions = {}): Plugin {
  const settings = settingsOf(options)
  // One hub for each app that gets this plugin, not one for the plugin.
  const hubs = new WeakMap<App, Hub>()
  const hubOf = (app: App): Hub => {
    const hub = hubs.get(app) ?? new Hub(app, settings)
    hubs.set(app, hub)
    return hub
  }
  return {
    name: PLUGIN,
    // For the sockets that are counted by address.
    readsAddress: true,
    providers: [{ provide: Sockets, useFactory: () => new Sockets(hubOf(inject(App))) }],
    route: (route, app) => (route.kind === 'socket' ? hubOf(app).steps(route) : undefined),
    start: (app) => (app._sockets ? hubs.get(app)?.connect() : undefined),
    startOnDemand(app) {
      const routes = app.routes().filter((route) => route.kind === 'socket')
      if (routes.length === 0) return
      const place = app._platform?.sockets
      if (!place) {
        throw needsProcess(
          `WebSockets (@Socket) at: ${routes.map((route) => route.path).join(', ')}`,
          'Serve them with listen() of hinojs/node, or on Cloudflare from a Durable Object: `socketObjects` of ' +
            'createWorker(), and socketObject() of hinojs/cloudflare/objects. An @Sse() stream works without.',
        )
      }
      if (settings.transport) {
        throw needsProcess(
          'sockets({ transport })',
          'All sockets are in one place, and nothing there hears a transport. Leave `transport` out: rooms and ' +
            'disconnect() reach every socket.',
        )
      }
      if (place !== 'here') hubOf(app).sendTo(place)
    },
    stop: (app) => hubs.get(app)?.leave(),
  }
}
