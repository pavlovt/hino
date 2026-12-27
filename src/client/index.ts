import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { TypedResponse } from 'hono'
import type { SseId, SseMessage, SsePing } from '../http/sse.js'
import type { SocketSchemas } from '../ws/index.js'
import { type ClientSocket, openSocket, type WebSocketClass } from './socket.js'

export type { ClientSocket, WebSocketClass, WebSocketLike } from './socket.js'

// This module has no runtime import from the rest of Hino, so it is safe to bundle for a browser.

/** Where each client method goes. Made on the server with `createClientManifest`; plain JSON. */
export type ClientManifest = Record<
  string,
  Record<
    string,
    {
      method: string
      path: string
      /** Sent with every call of the route: the header that names its API version. */
      headers?: Record<string, string>
      /** The route has `responses`: the call resolves to the status together with the data. */
      withStatus?: true
      /** The route is a `@Socket()`: the call opens a WebSocket. */
      socket?: true
    }
  >
>

type ControllerClass = abstract new (...args: any[]) => any

/** True for the parts of an input that carry no declared type: `any`, `unknown`, `undefined`, or any-string-key records. */
type IsLoose<T> = 0 extends 1 & T
  ? true
  : unknown extends T
    ? true
    : [T] extends [undefined]
      ? true
      : string extends keyof T
        ? true
        : false

interface LooseInput {
  params: Record<string, string | number>
  query: Record<string, unknown>
  headers: Record<string, string>
  cookies: Record<string, string | number | boolean>
  body: unknown
}

type PartKey = keyof LooseInput

/**
 * The typed parts of a handler's input. For `Input<typeof schemas>` they are what the schemas
 * accept (their input types, before coercion and defaults). For a hand-typed input, the
 * parts with a declared type.
 */
type Declared<I> = '~schemas' extends keyof I
  ? NonNullable<I['~schemas']> extends infer S
    ? {
        [K in keyof S & PartKey as S[K] extends StandardSchemaV1 ? K : never]: S[K] extends StandardSchemaV1
          ? StandardSchemaV1.InferInput<S[K]>
          : never
      }
    : never
  : { [K in keyof I & PartKey as IsLoose<I[K]> extends true ? never : K]: I[K] }

type Simplify<T> = { [K in keyof T]: T[K] } & {}

/** A body may always be a form that the caller filled in: the server reads its fields. */
type OrForm<K, T> = K extends 'body' ? T | FormData | URLSearchParams : T

type Shape<D> = Simplify<
  { [K in keyof D as {} extends D[K] ? never : K]: OrForm<K, D[K]> } & {
    [K in keyof D as {} extends D[K] ? K : never]?: OrForm<K, D[K]>
  } & { [K in Exclude<PartKey, keyof D>]?: LooseInput[K] }
>

/** What a call takes: declared parts are typed, and required unless everything in them is optional. */
export type ClientInput<I> = Shape<Declared<I>>

// A tuple is of a fixed length, or has elements before or behind its rest. An array, and a type
// that extends one such as `RegExpMatchArray`, is not.
type IsTuple<T extends ReadonlyArray<unknown>> = number extends T['length']
  ? T extends readonly [unknown, ...unknown[]] | readonly [...unknown[], unknown]
    ? true
    : false
  : true

/** A value after a trip through JSON: dates arrive as strings. */
export type Jsonify<T> =
  // Before the objects: a branded string or number is one too, and would lose what it is.
  T extends string | number | boolean | bigint | symbol | null | undefined
    ? T
    : T extends Date
      ? string
      : T extends ReadonlyArray<infer U>
        ? IsTuple<T> extends true
          ? { -readonly [K in keyof T]: Jsonify<T[K]> }
          : Jsonify<U>[]
        : T extends object
          ? { [K in keyof T]: Jsonify<T[K]> }
          : T

/**
 * What a call resolves to: the handler's return value as JSON, `undefined` for an empty
 * response, or for an `@Sse()` route an async iterable of the data of each event.
 */
export type ClientResult<R> =
  Awaited<R> extends infer A
    ? // biome-ignore lint/suspicious/noConfusingVoidType: a handler that returns nothing has the type void
      [A] extends [undefined | void]
      ? undefined
      : A extends AsyncIterable<infer E>
        ? AsyncIterable<Jsonify<E extends SseId | SsePing ? never : E extends SseMessage<infer D> ? D : E>>
        : A extends Response
          ? A extends TypedResponse<infer T>
            ? T
            : unknown
          : Jsonify<A>
    : never

export interface CallOptions {
  signal?: AbortSignal
  headers?: Record<string, string>
  /**
   * For a stream: called with each id the server sends, that of an event right before the
   * event is yielded. Keep the last one and send it as the `last-event-id` header to carry on there.
   */
  onEventId?: (id: string) => void
}

/**
 * For a route with `responses`: one `{ status, data }` for each declared status, so a check of
 * `status` narrows `data`. For every other route: what the handler returns.
 */
type ResultOf<I, R> = '~schemas' extends keyof I
  ? NonNullable<I['~schemas']> extends { responses: infer M }
    ? {
        [K in keyof M]: {
          status: K
          data: M[K] extends StandardSchemaV1 ? Jsonify<StandardSchemaV1.InferOutput<M[K]>> : undefined
        }
      }[keyof M]
    : ClientResult<R>
  : ClientResult<R>

/** A socket takes no headers and no cookies: a browser lets nobody set them, and sends its own cookies. */
type SocketInput<I> = Omit<ClientInput<I>, 'headers' | 'cookies' | 'body'>

type Call<F> = [SocketSchemas<F>] extends [never] ? RequestCall<F> : SocketCall<F>

type SocketCall<F> = F extends (input: infer I, ...rest: any[]) => unknown
  ? {} extends SocketInput<I>
    ? (input?: SocketInput<I>) => ClientSocket<SocketSchemas<F>>
    : (input: SocketInput<I>) => ClientSocket<SocketSchemas<F>>
  : never

type RequestCall<F> = F extends (input: infer I, ...rest: any[]) => infer R
  ? {} extends ClientInput<I>
    ? (input?: ClientInput<I>, options?: CallOptions) => Promise<ResultOf<I, R>>
    : (input: ClientInput<I>, options?: CallOptions) => Promise<ResultOf<I, R>>
  : never

type ControllerClient<C> = { [M in keyof C as C[M] extends (...args: any[]) => any ? M : never]: Call<C[M]> }

/** The client for a map of controllers: `Client<{ users: typeof UserController }>`. */
export type Client<Api extends Record<string, ControllerClass>> = {
  [G in keyof Api]: ControllerClient<InstanceType<Api[G]>>
}

type FetchLike = (input: string, init: RequestInit) => Response | Promise<Response>

export interface ClientOptions {
  /** For example `https://api.example.com`. Default: the page's own origin, with relative URLs. */
  baseUrl?: string
  /** Headers for every request, or a function that returns them, for example to add a token. */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>)
  /** Default: the global `fetch`. In tests: `(url, init) => app.request(url, init)`. */
  fetch?: FetchLike
  /** For `@Socket()` routes. Default: the global `WebSocket`, which browsers and Node have. */
  WebSocket?: WebSocketClass
}

/** A response with a status outside 200 to 299. `problem` is the problem document, when the server sent one. */
export class ClientError extends Error {
  override name = 'ClientError'

  constructor(
    readonly status: number,
    readonly problem:
      | { type?: string; title?: string; status?: number; detail?: string; [key: string]: unknown }
      | undefined,
    readonly response: Response,
  ) {
    super(problem?.detail ?? problem?.title ?? `Request failed with status ${status}`)
  }
}

/** The problem document: an object, and nothing else that JSON can be. */
const problemOf = (body: unknown): ClientError['problem'] =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as ClientError['problem'])
    : undefined

/** What was given under a name, and not what every object has, such as `constructor`. */
const given = <T>(from: Record<string, T> | undefined, name: string): T | undefined =>
  from === undefined || (name in Object.prototype && !Object.hasOwn(from, name)) ? undefined : from[name]

function buildPath(path: string, params: Record<string, unknown> = {}): string {
  const built = path.replace(
    /(\/)?:([\w-]+)(\{(?:[^{}]|\{[^{}]*\})*\})?(\?)?|\*/g,
    (match, slash: string | undefined, name: string | undefined, _pattern, optional: string | undefined) => {
      const value = given(params, name ?? 'path')
      if (value === undefined || value === null) {
        if (optional) return ''
        throw new Error(`hino client: missing path parameter ${name ?? 'path'} for ${path}`)
      }
      // A URL drops "." and takes ".." as "one segment up": the request would go to another
      // route than the one that was called, with whatever a user put in the parameter.
      const segments = match === '*' ? String(value).split('/') : [String(value)]
      if (segments.some((segment) => segment === '.' || segment === '..')) {
        throw new Error(
          `hino client: the path parameter ${name ?? 'path'} for ${path} cannot be "." or "..", or have such a segment`,
        )
      }
      // An empty segment makes `//`. At the start of a path that is another host
      // (`//example.com/x`), and anywhere else it is the path of another route.
      if (segments.some((segment) => segment === '') && !(match === '*' && segments.length === 1)) {
        throw new Error(
          `hino client: the path parameter ${name ?? 'path'} for ${path} cannot be empty, or start or end with "/", or have "//" in it`,
        )
      }
      if (match === '*') return segments.map(encodeURIComponent).join('/')
      return `${slash ?? ''}${encodeURIComponent(segments[0]!)}`
    },
  )
  // `/:id?` without its parameter. An empty URL is the page that is open, not the root.
  return built || '/'
}

/** The cookies of a call, and those of a `cookie` header that it does not name itself. */
function buildCookie(cookies: Record<string, unknown>, header: string | undefined): string | undefined {
  const own = Object.entries(cookies).filter(([, value]) => value !== undefined && value !== null)
  if (own.length === 0) return header
  // `;` or `=` in a name would make another cookie of it.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what a header cannot hold
  const bad = own.find(([name]) => name === '' || /[\x00-\x20\x7f;=,]/.test(name))
  if (bad) throw new Error(`hino client: ${JSON.stringify(bad[0])} cannot be the name of a cookie.`)
  const others = (header ?? '').split(';').flatMap((pair) => {
    const text = pair.trim()
    return text === '' || own.some(([name]) => name === text.split('=')[0]!.trim()) ? [] : [text]
  })
  return [...others, ...own.map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`)].join('; ')
}

const isBlob = (value: unknown): value is Blob => typeof Blob !== 'undefined' && value instanceof Blob

/**
 * The body as a form, when it is one: a `FormData` or `URLSearchParams` as it is, and an
 * object with a file in it as `multipart/form-data`, since JSON has no word for a file.
 */
function formOf(body: unknown): FormData | URLSearchParams | undefined {
  if (typeof FormData !== 'undefined' && body instanceof FormData) return body
  if (body instanceof URLSearchParams) return body
  if (typeof body !== 'object' || body === null || Array.isArray(body) || isBlob(body)) return undefined
  const entries = Object.entries(body)
  if (!entries.some(([, value]) => isBlob(value) || (Array.isArray(value) && value.some(isBlob)))) {
    return undefined
  }
  const form = new FormData()
  for (const [name, value] of entries) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue
      if (isBlob(item)) form.append(name, item)
      else if (item instanceof Date) form.append(name, item.toISOString())
      else form.append(name, typeof item === 'object' ? JSON.stringify(item) : String(item))
    }
  }
  return form
}

function buildQuery(query: Record<string, unknown> = {}): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue
      search.append(key, item instanceof Date ? item.toISOString() : String(item))
    }
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/**
 * Reads a `text/event-stream` body: yields the JSON data of each event, and throws a
 * `ClientError` for the `error` event that ends a stream which failed on the server.
 * `onEventId` hears each id: that of an event right before the event is yielded.
 */
async function* readEvents(response: Response, onEventId: CallOptions['onEventId']): AsyncGenerator<unknown> {
  if (!response.body) return
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  // The line that has not ended yet, in the pieces it came in: joined once, however many they are.
  let pieces: string[] = []
  // A line ends with a carriage return at once. A line feed right behind it belongs to it.
  let returned = false
  let event = ''
  let id: string | undefined
  let data: string[] = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === '') continue
      const text = returned && value.startsWith('\n') ? value.slice(1) : value
      returned = value.endsWith('\r')
      const [head, ...rest] = text.split(/\r\n?|\n/)
      pieces.push(head!)
      for (const next of rest) {
        const line = pieces.join('')
        pieces = [next]
        if (line.startsWith('data:')) data.push(line.slice(line.charAt(5) === ' ' ? 6 : 5))
        else if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('id:')) id = line.slice(line.charAt(3) === ' ' ? 4 : 3)
        if (line !== '') continue
        // An empty line ends the event.
        const ended = { event, id, data }
        event = ''
        id = undefined
        data = []
        // An id without data is no event, and still the position to resume from.
        if (ended.data.length === 0) {
          if (ended.id !== undefined) onEventId?.(ended.id)
          continue
        }
        let parsed: unknown = ended.data.join('\n')
        try {
          parsed = JSON.parse(parsed as string)
        } catch {}
        if (ended.event === 'error') {
          const problem = problemOf(parsed)
          throw new ClientError(problem?.status ?? 500, problem, response)
        }
        if (ended.id !== undefined) onEventId?.(ended.id)
        yield parsed
      }
    }
  } finally {
    // Leaving the loop early, with `break` or an error, closes the connection.
    await reader.cancel().catch(() => {})
  }
}

/**
 * A client whose methods are the controllers' methods:
 * `createClient<Api>(manifest, { baseUrl })`, then `await client.users.get({ params: { id: 1 } })`.
 * The types come from the controller classes (`import type`), the paths from the manifest.
 */
export function createClient<Api extends Record<string, ControllerClass>>(
  manifest: ClientManifest,
  options: ClientOptions = {},
): Client<Api> {
  const send: FetchLike = options.fetch ?? ((input, init) => fetch(input, init))
  const base = (options.baseUrl ?? '').replace(/\/+$/, '')

  const routeOf = (group: string, name: string) => {
    const route = given(given(manifest, group), name)
    if (route) return route
    throw new Error(`hino client: ${group}.${name} is not a route in the manifest. Regenerate the manifest?`)
  }

  const open = (
    route: ClientManifest[string][string],
    input: Partial<LooseInput> = {},
    extra?: CallOptions,
  ) => {
    const given = [...Object.keys(input), ...Object.keys(extra ?? {})]
    const wrong = given.find((part) => part !== 'params' && part !== 'query')
    if (wrong !== undefined) {
      throw new Error(
        `hino client: a socket takes \`params\` and \`query\`, not \`${wrong}\`: a browser sends its own cookies ` +
          'with it and no other header. A bearer token goes in the `headers` option of createClient().',
      )
    }
    if (route.headers) {
      throw new Error(
        `hino client: ${route.path} is one version of a route that a header names, and a browser sends no header ` +
          'with a socket. Use versions in the path for it.',
      )
    }
    const path = `${base}${buildPath(route.path, input.params)}${buildQuery(input.query)}`
    const page = (globalThis as { location?: { href?: string } }).location?.href
    if (!URL.canParse(path, page)) {
      throw new Error('hino client: outside a page a socket needs the `baseUrl` option of createClient().')
    }
    const url = new URL(path, page)
    url.protocol = url.protocol.replace(/^http/, 'ws')
    const Socket = options.WebSocket ?? (globalThis as { WebSocket?: WebSocketClass }).WebSocket
    if (!Socket)
      throw new Error('hino client: there is no global WebSocket. Give createClient() a `WebSocket`.')
    const { headers } = options
    return openSocket(url.href, Socket, typeof headers === 'function' ? headers : () => headers)
  }

  const call = async (
    group: string,
    name: string,
    input: Partial<LooseInput> = {},
    callOptions: CallOptions = {},
  ) => {
    const route = routeOf(group, name)
    const defaults = typeof options.headers === 'function' ? await options.headers() : options.headers
    // Header names have no case, so a later `authorization` replaces an earlier `Authorization`.
    // Left as they are, both would be sent, joined with a comma.
    const headers: Record<string, string> = { accept: 'application/json, text/event-stream' }
    for (const source of [defaults, route.headers, input.headers, callOptions.headers]) {
      for (const [name, value] of Object.entries(source ?? {})) {
        if (value !== undefined && value !== null) headers[name.toLowerCase()] = String(value)
      }
    }
    // A browser sends its own cookies and ignores this header; elsewhere this is how they travel.
    const cookie = buildCookie(input.cookies ?? {}, headers.cookie)
    if (cookie !== undefined) headers.cookie = cookie
    const init: RequestInit = { method: route.method, headers, signal: callOptions.signal }
    if (input.body !== undefined) {
      const form = formOf(input.body)
      if (form instanceof FormData) {
        // `fetch` writes the content type of a multipart body itself, with its boundary.
        delete headers['content-type']
        init.body = form
      } else if (form) {
        headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
        init.body = form.toString()
      } else {
        headers['content-type'] ??= 'application/json'
        init.body = JSON.stringify(input.body)
      }
    }
    const response = await send(
      `${base}${buildPath(route.path, input.params)}${buildQuery(input.query)}`,
      init,
    )
    const type = response.headers.get('content-type') ?? ''
    // Not `application/json-seq`. A comma stands between two of the header that were joined.
    const isJson = /[/+]json\s*(?:[;,]|$)/i.test(type)
    if (!response.ok) {
      const body: unknown = isJson
        ? await response
            .clone()
            .json()
            .catch(() => undefined)
        : undefined
      throw new ClientError(response.status, problemOf(body), response)
    }
    if (type.startsWith('text/event-stream')) return readEvents(response, callOptions.onEventId)
    const empty = response.status === 204 || response.status === 205 || (route.withStatus && !type)
    let data: unknown = empty ? undefined : await (isJson ? response.json() : response.text())
    // Nothing, and nothing that says what it would have been: an empty response.
    if (data === '' && !type) data = undefined
    return route.withStatus ? { status: response.status, data } : data
  }

  const groups = new Map<string, unknown>()
  return new Proxy({} as Client<Api>, {
    get(_target, group) {
      if (typeof group !== 'string') return undefined
      let proxy = groups.get(group)
      if (!proxy) {
        proxy = new Proxy(
          {},
          {
            // Not `then`: an object that has it is a promise to `await` and to an async
            // function's `return`, which would call it as a route and wait for ever.
            get: (_methods, name) =>
              typeof name === 'string' && name !== 'then'
                ? (input?: Partial<LooseInput>, callOptions?: CallOptions) => {
                    const route = given(given(manifest, group), name)
                    return route?.socket
                      ? open(route, input, callOptions)
                      : call(group, name, input, callOptions)
                  }
                : undefined,
          },
        )
        groups.set(group, proxy)
      }
      return proxy
    },
  })
}
