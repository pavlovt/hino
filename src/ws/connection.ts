import { randomUUID } from 'node:crypto'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { forLog } from '../error-for-log.js'
import { BadRequestException, titleFor } from '../http/exceptions.js'
import { scopeFor } from '../http/request-scope.js'
import { isUpgraded, type Opening, type Wire } from '../http/socket.js'
import type { LogFields } from '../logger.js'
import type { Hub, Kind } from './hub.js'

/** @internal In milliseconds. A test makes them shorter. */
export const TIMES = {
  /** A socket is asked so often whether its client is there. Under the idle timeout of the usual proxies. */
  ping: 30_000,
  /** How long a client may take to answer a close. `ws` itself would wait 30 seconds. */
  close: 2_000,
  /** How long a socket may take to open, its method included, before its place is given back. */
  open: 30_000,
}

/** The codes that a close frame may have. The others say something only to the side that reads them. */
const closeCode = (code: number) =>
  Number.isInteger(code) &&
  ((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999))

export interface Closed {
  code: number
  reason: string
}
type Handler = (data: unknown) => unknown

/** One socket, from the call of its route's method to its end. What `Connection` is at run time. */
export class Conn implements Opening {
  readonly id = randomUUID()
  readonly rooms = new Set<string>()
  readonly #hub: Hub
  readonly #handlers = new Map<string, Handler>()
  readonly #abort = new AbortController()
  readonly #onClose: Array<(closed: Closed) => unknown> = []
  /**
   * `pending` until the server has the socket: the method runs, or the answer is on its way.
   * `closing` once this side has asked for the end, and `ended` once, whatever ended it.
   */
  #state: 'pending' | 'open' | 'closing' | 'ended' = 'pending'
  #wire: Wire | undefined
  /** What was sent before the socket was open. */
  #line: string[] = []
  #lineSize = 0
  /** A close that was asked for before the socket was open. */
  #closeWhenOpen: (Closed & { wait: number }) | undefined
  #closeTimer: ReturnType<typeof setTimeout> | undefined
  #closed: Closed | undefined
  readonly #waiting: Array<{ event: string; data: unknown }> = []
  #working = false
  #paused = false
  #count = 0
  #windowEnd = 0
  #deadline = Number.POSITIVE_INFINITY
  #pingedAt = 0
  readonly #since = Date.now()
  #unanswered = false

  constructor(
    hub: Hub,
    readonly kind: Kind,
    /** The pattern of the row that the request came to, for the log and the span. */
    readonly path: string,
    readonly c: Context,
    /** Whom the socket counts for. */
    readonly caller: string,
  ) {
    this.#hub = hub
  }

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  get ended(): boolean {
    return this.#state === 'ended'
  }

  /** The functions that the method returned. The client names them, so they are kept in a map. */
  handle(handlers: Record<string, Handler>): void {
    for (const event of this.kind.receive.keys()) {
      this.#handlers.set(event, (data) => handlers[event]!(data))
    }
  }

  // What the application calls.

  send(event: string, data?: unknown): Promise<void> {
    return this.#hub.encoded(this.kind, event, data, (frame) => this.write(frame))
  }

  join(room: string): void {
    if (this.#state === 'ended' || this.rooms.has(room)) return
    this.rooms.add(room)
    this.#hub.enter(this, room)
  }

  leave(room: string): void {
    if (this.#state === 'ended' || !this.rooms.delete(room)) return
    this.#hub.exit(this, room)
  }

  room(name: string) {
    return this.#hub.room(this.kind, name)
  }

  onClose(done: (closed: Closed) => unknown): void {
    if (this.#closed) this.#tell(done, this.#closed)
    else this.#onClose.push(done)
  }

  close(code = 1000, reason = ''): void {
    if (!closeCode(code)) {
      throw new Error(`hino: socket.close(${code}): a close code is 1000, or a number from 3000 to 4999.`)
    }
    if (Buffer.byteLength(reason) > 123) {
      throw new Error(
        'hino: socket.close(): the reason is longer than 123 bytes, which a close frame has no place for.',
      )
    }
    this.shut(code, reason)
  }

  // What the hub calls.

  /**
   * Writes a frame, or keeps it until the socket is open. A client that does not read is cut here,
   * by what waits already: the size of one frame alone is the application's choice, not the client's.
   */
  write(frame: string): void {
    const { maxBuffered } = this.#hub.settings
    if (this.#state === 'open') {
      if (this.#wire!.buffered > maxBuffered) this.#tooSlow()
      else this.#wire!.send(frame)
    } else if (this.#state === 'pending' && !this.#closeWhenOpen) {
      if (this.#lineSize > maxBuffered) {
        this.#tooSlow()
        return
      }
      this.#line.push(frame)
      this.#lineSize += Buffer.byteLength(frame)
    }
  }

  #tooSlow(): void {
    this.#note('A socket was cut: its client reads too slowly')
    this.cut()
  }

  opened(wire: Wire): void {
    wire.onMessage = (text) => this.#receive(text)
    wire.onPong = () => {
      this.#unanswered = false
    }
    wire.onClose = (code, reason) => this.finish(code, reason)
    if (this.#state !== 'pending') {
      wire.cut()
      return
    }
    this.#wire = wire
    this.#state = 'open'
    // The request is over, and `c` lives as long as the socket: what was request-scoped is released.
    scopeFor(this.c).over = true
    if (!isUpgraded(this.c)) {
      this.shut(1011, 'The upgrade was refused')
      return
    }
    const now = Date.now()
    this.#pingedAt = now
    const { maxAge } = this.#hub.settings
    // Not all at once: the sockets of an instance that has just started are of one age.
    if (maxAge !== false) this.#deadline = now + maxAge * (0.9 + Math.random() * 0.1)
    const line = this.#line
    this.#line = []
    for (const frame of line) wire.send(frame)
    const asked = this.#closeWhenOpen
    if (asked) this.shut(asked.code, asked.reason, asked.wait)
  }

  abandoned(): void {
    this.finish(1006, '')
  }

  /**
   * The caller may see nothing more. What waits for the socket to open was sent before anyone knew
   * that, so it is dropped here, and `write()` keeps nothing after it. Any other close lets it arrive. A
   * close that was asked for before gives way: with its code the client might come back and be refused.
   */
  signOut(): void {
    this.#line = []
    if (this.#state === 'pending') this.#closeWhenOpen = undefined
    this.shut(4401, 'Signed out')
  }

  /** Closes the socket, and cuts it when the client has not answered after `wait`. */
  shut(code: number, reason: string, wait = TIMES.close): void {
    if (this.#state === 'pending') this.#closeWhenOpen ??= { code, reason, wait }
    if (this.#state !== 'open') return
    this.#state = 'closing'
    this.#waiting.length = 0
    this.#closeTimer = setTimeout(() => this.cut(), wait)
    this.#wire!.close(code, reason)
    // A paused socket would not hear the answer. What else arrives is dropped.
    if (this.#paused) this.#wire!.resume()
  }

  /** Ends the connection without a close frame: its client is not there, or does not read. */
  cut(): void {
    const wire = this.#wire
    this.finish(1006, '')
    wire?.cut()
  }

  /** The one end of a socket, whatever the cause. It does everything once. */
  finish(code: number, reason: string): void {
    if (this.#state === 'ended') return
    this.#state = 'ended'
    clearTimeout(this.#closeTimer)
    this.#waiting.length = 0
    this.#line = []
    this.#closed = { code, reason }
    this.#hub.drop(this)
    if (code === 1009) this.#note('A socket was closed: a message was larger than maxMessage')
    else this.#log().debug('A socket ended', this.#fields({ code }))
    this.#abort.abort()
    for (const done of this.#onClose) this.#tell(done, this.#closed)
  }

  /** Called now and then: not open in time, too old, or a client that is gone without a word. */
  check(now: number): void {
    if (this.#state === 'pending' && now - this.#since >= TIMES.open) {
      this.#note('A socket was refused: it did not open in time')
      this.abandoned()
      this.#hub.refuse(this)
      return
    }
    if (this.#state !== 'open') return
    if (now >= this.#deadline) {
      this.shut(1000, 'Reconnect')
      return
    }
    // A timer is seldom on time, and one that is early must not leave a ping out.
    if (now - this.#pingedAt < TIMES.ping * 0.9) return
    if (this.#unanswered) {
      this.#log().debug('A socket was cut: its client did not answer a ping', this.#fields())
      this.cut()
      return
    }
    this.#pingedAt = now
    // While it is paused nothing is read, so a pong could not arrive. The ping is sent all the
    // same: writing to a connection that was reset is how the system tells.
    this.#unanswered = !this.#paused
    this.#wire!.ping()
  }

  // The messages of the client.

  #receive(text: string | undefined): void {
    if (this.#state !== 'open') return
    // A message says as much as a pong, which is not read once the handler of this one has paused the socket.
    this.#unanswered = false
    const { rate } = this.#hub.settings
    if (rate) {
      const now = Date.now()
      if (now >= this.#windowEnd) {
        this.#count = 0
        this.#windowEnd = now + rate.window
      }
      if (++this.#count > rate.limit) {
        this.#note('A socket was closed: too many messages')
        this.shut(1008, 'Too many messages')
        return
      }
    }
    if (text === undefined) {
      this.shut(1003, 'Binary messages are not taken')
      return
    }
    let message: { event?: unknown; data?: unknown } | null | undefined
    try {
      message = JSON.parse(text)
    } catch {}
    if (typeof message?.event !== 'string') {
      this.shut(1007, 'Not a message with an event')
      return
    }
    this.#waiting.push({ event: message.event, data: message.data })
    if (!this.#working) this.#hub.track(this.#work())
  }

  /** Runs the handlers one at a time, in the order of the messages, and reads no more meanwhile. */
  async #work(): Promise<void> {
    this.#working = true
    for (let next = this.#waiting.shift(); next; next = this.#waiting.shift()) {
      const running = this.#run(next.event, next.data)
      if (!running) continue
      this.#pause()
      await running
    }
    this.#working = false
    const paused = this.#paused
    // Before the wire is read again: a message that arrives inside that call may pause it anew.
    this.#paused = false
    if (paused && this.#state === 'open') this.#wire!.resume()
  }

  #pause(): void {
    if (this.#paused || this.#state !== 'open') return
    this.#paused = true
    this.#wire!.pause()
  }

  /** Never fails. A promise only for a message that has to be waited for. */
  #run(event: string, data: unknown): Promise<void> | undefined {
    try {
      const schema = this.kind.receive.get(event)
      if (!schema) throw new BadRequestException('This socket takes no such event')
      const result = schema['~standard'].validate(data)
      const done =
        result instanceof Promise
          ? result.then((checked) => this.#call(event, checked))
          : this.#call(event, result)
      if (typeof (done as PromiseLike<unknown> | undefined)?.then !== 'function') return undefined
      return Promise.resolve(done).then(
        () => undefined,
        (error) => this.#fail(event, error),
      )
    } catch (error) {
      this.#fail(event, error)
      return undefined
    }
  }

  #call(event: string, result: StandardSchemaV1.Result<unknown>): unknown {
    if (result.issues) {
      throw new BadRequestException({
        detail: 'Message validation failed',
        errors: result.issues.map(({ path = [], message }) => ({
          path: path.map((part) => String(typeof part === 'object' ? part.key : part)).join('.'),
          message,
        })),
      })
    }
    // The socket ended while the schema was asked.
    if (this.#state !== 'open') return undefined
    const run = () => this.#handlers.get(event)!(result.value)
    const around = this.#hub.app._aroundWork
    if (!around) return run()
    const work = { kind: 'socket.message', name: `${this.path} ${event}`, detached: true }
    return around(work, async () => run())
  }

  /** What a handler threw, as the `error` event. It is logged as for any route, and the socket stays. */
  #fail(event: string, error: unknown): void {
    const { app } = this.#hub
    let frame: string
    try {
      const resolved = app._resolveError(error, this.c, app.logger.child(this.#fields({ event })))
      const problem =
        resolved instanceof Response
          ? { type: 'about:blank', title: titleFor(resolved.status), status: resolved.status }
          : resolved.problem
      frame = JSON.stringify({ event: 'error', data: { ...problem, event } })
    } catch (failure) {
      // An extension that JSON has no word for, such as a bigint.
      this.#log().error('An error could not be sent', this.#fields({ event, error: forLog(failure) }))
      frame = JSON.stringify({
        event: 'error',
        data: { type: 'about:blank', title: titleFor(500), status: 500, event },
      })
    }
    this.write(frame)
  }

  #tell(done: (closed: Closed) => unknown, closed: Closed): void {
    // Not at once: this may run in the middle of a send to a room.
    const told = Promise.resolve().then(() => done(closed))
    this.#hub.track(
      told.catch((error) =>
        this.#log().error('The onClose of a socket failed', this.#fields({ error: forLog(error) })),
      ),
    )
  }

  #log() {
    return this.#hub.app.logger.forRequest(this.c)
  }

  #fields(more: LogFields = {}): LogFields {
    return { route: this.path, socket: this.id, ...more }
  }

  #note(message: string): void {
    this.#log().info(message, this.#fields())
  }
}
