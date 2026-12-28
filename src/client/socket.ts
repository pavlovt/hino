import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { ClientError, Jsonify } from './index.js'

// As `./index.ts`, this has no runtime import, so it is safe to bundle for a browser.

type Events<S, K extends 'receive' | 'send'> = 0 extends 1 & S ? any : S extends Record<K, infer M> ? M : {}
type In<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferInput<T> : never
type Out<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<T> : never
type DataOf<T> = undefined extends T ? [data?: T] : [data: T]

/**
 * What a `@Socket()` route's method on the client returns, at once. It connects by itself, and
 * again after a close that the application did not ask for: after about a second, then twice as
 * long each time, up to 30 seconds. After the codes 1003, 1007 and 4400 to 4499 it does not come
 * back. A frame that is no message of Hino is dropped. An error that a listener throws stops neither
 * the socket nor the other listeners; it is thrown again as an uncaught one.
 */
export interface ClientSocket<S = any> {
  /** `connecting` also while it waits to connect again. `closed` is for good. */
  readonly state: 'connecting' | 'open' | 'closed'
  /** Sends one event. `false` when the socket is not open: nothing is kept for later. */
  send<E extends keyof Events<S, 'receive'> & string>(
    event: E,
    ...data: DataOf<In<Events<S, 'receive'>[E]>>
  ): boolean
  /** After each connect, the first and every later one: the place to read the state again. */
  on(event: 'open', listener: () => void): () => void
  /** `reconnecting` says whether the client will try again. */
  on(
    event: 'close',
    listener: (closed: { code: number; reason: string; reconnecting: boolean }) => void,
  ): () => void
  /** What the server could not do with a message, as a problem document; its `event` is the message's. */
  on(event: 'error', listener: (problem: NonNullable<ClientError['problem']>) => void): () => void
  /** An event of the server. Returns a function that removes the listener. */
  on<E extends keyof Events<S, 'send'> & string>(
    event: E,
    listener: (data: Jsonify<Out<Events<S, 'send'>[E]>>) => void,
  ): () => void
  /** Closes for good. */
  close(): void
}

/** The part of the standard `WebSocket` that the client uses. The one of the `ws` package fits too. */
export interface WebSocketLike {
  send(data: string): void
  close(): void
  onopen: ((event: any) => void) | null
  onmessage: ((event: any) => void) | null
  onclose: ((event: any) => void) | null
  onerror: ((event: any) => void) | null
}
export type WebSocketClass = new (url: string, protocols?: string[]) => WebSocketLike

const FIRST_WAIT = 1_000
const LONGEST_WAIT = 30_000
/** A connection that lasted so long was a good one, and the waits begin again. */
const STEADY = 10_000

/** The characters of a subprotocol (RFC 6455, a token of HTTP). */
const TOKEN = /^[!#$%&'*+.^_`|~\w-]+$/

/** The next attempt would end the same way. */
const isFinal = (code: number) => code === 1003 || code === 1007 || (code >= 4400 && code <= 4499)

/** The subprotocols that carry the bearer token, since a browser sends no header with a socket. */
function protocolsOf(headers: Record<string, string> | undefined): string[] | undefined {
  const name = Object.keys(headers ?? {}).find((key) => key.toLowerCase() === 'authorization')
  const value = name === undefined ? undefined : headers![name]
  if (value === undefined || value === null || value === '') return undefined
  const token = /^bearer +(.*)$/i.exec(value)?.[1]?.trim()
  // The value stays out of the message: this goes to logs.
  if (token === undefined) {
    throw new Error('hino client: a socket can carry an `Authorization: Bearer` header, and no other kind.')
  }
  if (!TOKEN.test(token)) {
    throw new Error(
      'hino client: this token cannot be sent with a socket. It travels as a subprotocol, which may have letters, ' +
        "digits and !#$%&'*+-.^_`|~ only: a JWT fits, and a token with =, / or a space does not.",
    )
  }
  return ['hino.bearer', token]
}

/** @internal Opens the socket of a route, and keeps it open. */
export function openSocket(
  url: string,
  Socket: WebSocketClass,
  headers: () => Record<string, string> | undefined | Promise<Record<string, string> | undefined>,
): ClientSocket {
  const listeners = new Map<string, Set<(data: any) => void>>()
  let state: 'connecting' | 'open' | 'closed' = 'connecting'
  let socket: WebSocketLike | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = FIRST_WAIT

  const tell = (event: string, data?: unknown) => {
    for (const listener of [...(listeners.get(event) ?? [])]) {
      try {
        listener(data)
      } catch (error) {
        // As with an EventTarget: the runtime reports it, and what comes after this call still runs.
        queueMicrotask(() => {
          throw error
        })
      }
    }
  }

  /** One attempt is over. `opened` is when it was open, if ever. */
  const ended = (code: number, reason: string, opened?: number) => {
    socket = undefined
    if (opened !== undefined && Date.now() - opened >= STEADY) wait = FIRST_WAIT
    const reconnecting = state !== 'closed' && !isFinal(code)
    state = reconnecting ? 'connecting' : 'closed'
    if (reconnecting) {
      // Not all clients of a server that stopped at one moment.
      timer = setTimeout(connect, wait * (1 - Math.random() / 4))
      wait = Math.min(wait * 2, LONGEST_WAIT)
    }
    tell('close', { code, reason, reconnecting })
  }

  /** For what no later attempt repairs. It is not thrown, for nobody waits for a promise here. */
  const giveUp = (error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    if (listeners.get('error')?.size) tell('error', { type: 'about:blank', title: 'Not connected', detail })
    else console.error(detail)
    ended(4400, detail)
  }

  const connect = async () => {
    let given: Record<string, string> | undefined
    try {
      // Before each attempt, so a token that was renewed is used.
      given = await headers()
    } catch (error) {
      if (state !== 'closed')
        ended(1006, `headers() failed: ${error instanceof Error ? error.message : error}`)
      return
    }
    // Closed meanwhile: nobody asks any more.
    if (state === 'closed') return
    let current: WebSocketLike
    try {
      const protocols = protocolsOf(given)
      current = protocols ? new Socket(url, protocols) : new Socket(url)
    } catch (error) {
      giveUp(error)
      return
    }
    socket = current
    let opened: number | undefined
    current.onopen = () => {
      opened = Date.now()
      // `close()` was called while it connected. One that opens all the same is closed again.
      if (state === 'closed') return current.close()
      state = 'open'
      tell('open')
    }
    current.onmessage = ({ data }) => {
      if (state !== 'open') return
      let message: { event?: unknown; data?: unknown } | null | undefined
      try {
        // A binary frame is no text, whatever its bytes say.
        if (typeof data === 'string') message = JSON.parse(data)
      } catch {}
      const event = message?.event
      // The client's own events are not the server's to send.
      if (typeof event === 'string' && event !== 'open' && event !== 'close') tell(event, message!.data)
    }
    // A close follows, which says more.
    current.onerror = () => {}
    current.onclose = ({ code, reason }) => {
      // Once: some implementations close after an error and again after the handshake.
      if (socket === current) ended(code, reason, opened)
    }
  }

  void connect()
  return {
    get state() {
      return state
    },
    send(event: string, data?: unknown) {
      if (state !== 'open') return false
      socket!.send(JSON.stringify({ event, data }))
      return true
    },
    on(event: string, listener: (data: any) => void) {
      const set = listeners.get(event) ?? new Set()
      listeners.set(event, set.add(listener))
      return () => void set.delete(listener)
    },
    close() {
      state = 'closed'
      clearTimeout(timer)
      socket?.close()
    },
  } as ClientSocket
}
