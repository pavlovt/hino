// The outbox whatever the database client is, and it imports none: `hinojs/outbox` adds Drizzle, and
// `hinojs/outbox/kysely`, `/prisma` and `/sql` another client. Not a part of the package's exports.
import { randomUUID } from 'node:crypto'
import type { App, Plugin } from '../app.js'
import type { Backlog } from '../backlog.js'
import type { ClassProvider } from '../di/container.js'
import { providedBy } from '../di/decorators.js'
import { EventBus, type EventType } from '../events/index.js'
import type { Logger } from '../logger.js'
import { type AddOptions, type QueueDefinition, Queues, type StoreOptions } from '../queue/index.js'
import type { AroundWork } from '../work.js'
import { type GivenUp, type OutboxKind, type OutboxRow, Relay } from './relay.js'
import type { Run } from './statement.js'
import type { NewMessage, OutboxStore } from './store.js'

export type { OutboxKind } from './relay.js'

/** A message that is written and not sent yet. */
export interface OutboxMessage {
  /** What the consumer gets as `job.id`, and a listener as `message.id`. */
  id: string
  /** The method of {@link Outbox} that wrote it; `job` is `add`. */
  kind: OutboxKind
  /** The name of the queue or the event. */
  name: string
  payload: unknown
  /** How many times it was taken to be sent. */
  attempts: number
  /** Only for one that was given up after `maxAttempts`: when, and the last error. */
  failed?: { at: Date; error: string }
}

/** What a call of `add()`, `emit()` or `broadcast()` wants written: `row` is nothing for an event nobody hears. */
export interface Prepared<T> {
  result: T
  row?: NewMessage | undefined
}
export type Prepare<T> = () => Promise<Prepared<T>>

/** What the outbox asks of the place where its table is: a database of `hinojs/drizzle`, or a client. */
export interface Source {
  /** The function that made the plugin, for the error messages. */
  readonly name: string
  readonly store: OutboxStore
  /** Why messages could be lost, or not stored, with the table that is there. Asked until it is `undefined`. */
  readonly check: (() => Promise<string | undefined>) | undefined
  /** `add()`, `emit()` and `broadcast()` of the code's own transaction. `wake` is for after its commit. */
  write<T>(prepare: Prepare<T>, wake: () => void): Promise<T>
  /** The same with `in(tx)`. `expect` is for a commit that nobody will tell of. */
  writeIn<T>(tx: object, prepare: Prepare<T>, kind: OutboxKind, expect: () => void): Promise<T>
  /** `Outbox.transaction()`. `wake` is called for each kind that was written, after the commit. */
  transaction<T>(
    work: (tx: any) => Promise<T>,
    options: unknown,
    wake: (kind: OutboxKind) => void,
  ): Promise<T>
  /** Runs a statement in the transaction that this code is in, for `messages()` and `retry()`. */
  within(): Run | undefined
  /** Runs `work` once what {@link within} did is committed. */
  afterCommit(work: () => void): void
  inTransaction(): boolean
}

interface Link {
  source: Source
  queues: Queues | undefined
  bus: EventBus | undefined
  around: AroundWork | undefined
  logger: Logger
  relay: Relay
  newRelay: () => Relay
  /** Rejects with an {@link UnsafeTableError}, or because the table cannot be read. `undefined` once it is known. */
  safe: () => Promise<void> | undefined
  onDemand: boolean
  /** False in a process that does not serve: it writes and does not send. */
  serving: boolean
  /** What waits in the table, for the metrics, and where the app lists it. */
  backlog: Backlog
  backlogs: Set<Backlog>
}

/** The payload as the table and the queue hold it. `undefined` stays that, for an event without one. */
function encode(payload: unknown, name: string): string | null {
  const json = JSON.stringify(payload) as string | undefined
  if (json !== undefined) return json
  if (payload === undefined) return null
  throw new TypeError(`hino: the payload for ${name} is a ${typeof payload}, which JSON does not have.`)
}
const decode = (json: string | null): unknown => (json === null ? undefined : JSON.parse(json))

/**
 * Stores jobs and events in the transaction of the data they are about. They are sent after the
 * commit, and not at all after a rollback. A message is sent at least once: after a crash it may
 * come a second time, with the same id.
 *
 * With `hinojs/drizzle` each method belongs to the transaction of the code that calls it, and rejects
 * outside `transaction()`. The messages are written as the last statement before the commit, so a
 * message is in the table exactly when the data is. The transaction fails when one could not be
 * written, also when the call was not awaited.
 *
 * With another client, `outbox.in(tx).add()` writes on the connection of the transaction `tx`, and
 * has to be awaited, unless the transaction is one of {@link Outbox.transaction}.
 */
export class Outbox {
  #link: Link | undefined
  /** The events that a warning was given about. */
  readonly #unheard = new Set<string>()
  /** Set by {@link testOutbox}: nothing is sent until `flush()`. */
  protected readonly held: boolean = false

  /**
   * `queues.add()` as a part of the transaction. Resolves with the job's id once the job is checked:
   * the consumer gets it as `job.id`. The `delay` counts from the sending.
   */
  add<In>(queue: QueueDefinition<In, any>, payload: In, options: AddOptions = {}): Promise<{ id: string }> {
    return this.#add(queue, payload, options)
  }

  #add<In>(
    queue: QueueDefinition<In, any>,
    payload: In,
    options: AddOptions,
    given?: { tx: object },
  ): Promise<{ id: string }> {
    return this.#enlist(
      'job',
      async ({ queues }) => {
        if (!queues) throw new Error('hino: outbox.add() needs the queues() plugin.')
        const payloadText = encode(payload, queue.name)
        queues._check(queue.name, options.id)
        let row: NewMessage | undefined
        // Checked as the consumer will see it: what JSON changes has to fail here, not there.
        const result = await queues._produce(queue, decode(payloadText) as In, options, async (job) => {
          const { id = randomUUID(), ...rest } = job
          row = {
            messageId: id,
            kind: 'job',
            name: queue.name,
            payload: payloadText,
            options: JSON.stringify(rest),
          }
          return { id }
        })
        return { result, row }
      },
      given,
    )
  }

  /**
   * `bus.emit()` after the commit. It does not wait for the listeners. They run in one instance of
   * the app: usually this one, after a crash another. When no listener in this app hears the event,
   * nothing is written, as `emit` does nothing, and a warning in the log says so once.
   */
  emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>
  emit(event: string, payload?: unknown): Promise<void>
  emit(event: string | EventType<any>, payload?: unknown): Promise<void> {
    return this.#event('emit', event, payload)
  }

  /**
   * `bus.broadcast()` after the commit. What the outbox makes sure of is that the event is
   * published; an instance that is not connected then does not hear it, as with any broadcast.
   */
  broadcast<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>
  broadcast(event: string, payload?: unknown): Promise<void>
  broadcast(event: string | EventType<any>, payload?: unknown): Promise<void> {
    return this.#event('broadcast', event, payload)
  }

  /**
   * `add()`, `emit()` and `broadcast()` in the transaction `tx` of a client, as Kysely and Prisma hand
   * it to the code of a transaction. The message is written on its connection, when the call is made, and
   * the call rejects when `tx` is over or no transaction: await it, so that a message that was not written
   * stops the transaction. Not for `hinojs/drizzle`, where the outbox knows the transaction by itself.
   */
  in(tx: object): Pick<Outbox, 'add' | 'emit' | 'broadcast'> {
    const given = { tx }
    return {
      add: (queue, payload, options = {}) => this.#add(queue, payload, options, given),
      emit: (event: string | EventType<any>, payload?: unknown) => this.#event('emit', event, payload, given),
      broadcast: (event: string | EventType<any>, payload?: unknown) =>
        this.#event('broadcast', event, payload, given),
    }
  }

  /**
   * A transaction of the client, for the outbox of a client: it waits for the messages that were written
   * with `in(tx)` also when a call was not awaited, fails when one failed, and sends them at once after
   * the commit. `options` are those of the adapter. With `hinojs/drizzle` use the database's own.
   */
  transaction<T, Tx = any>(work: (tx: Tx) => Promise<T>, options?: unknown): Promise<T> {
    let link: Link
    try {
      link = this.#linked()
    } catch (error) {
      return Promise.reject(error)
    }
    return link.source.transaction(work, options, (kind) => {
      if (!this.held && link.serving) link.relay.wake(kind)
    })
  }

  /**
   * The messages that are not sent yet, in the order they were written, at most 1000. For tests,
   * and to look at an outbox that is stuck. Those of a transaction are there once it has committed.
   * One that was given up is there too, with `failed`: it was not sent either. `{ failed: true }` gives
   * those alone, `{ failed: false }` the ones that wait.
   */
  async messages(only: { failed?: boolean } = {}): Promise<OutboxMessage[]> {
    const { source } = this.#linked()
    // In a transaction on its connection: another one may not be there.
    const rows = await source.store.messages(only.failed, source.within())
    return rows.map((row) => {
      const failed = row.givenUp ? (JSON.parse(row.options) as GivenUp).failed : undefined
      return {
        id: row.messageId,
        kind: row.kind as OutboxKind,
        name: row.name,
        payload: decode(row.payload),
        attempts: row.attempts,
        ...(failed && { failed: { at: new Date(failed.at), error: failed.error } }),
      }
    })
  }

  /**
   * Sends messages that were given up again, with all their attempts: those with these ids, or every
   * one. Resolves with how many there are, not when they are sent. Inside `transaction()` of
   * `hinojs/drizzle` it is a part of it.
   */
  async retry(ids?: string | readonly string[]): Promise<number> {
    const { source, relay, serving } = this.#linked()
    const which = ids === undefined ? undefined : typeof ids === 'string' ? [ids] : [...ids]
    const kinds = await source.store.retry(which, source.within())
    if (!this.held && serving) {
      source.afterCommit(() => {
        for (const kind of new Set(kinds)) relay.wake(kind as OutboxKind)
      })
    }
    return kinds.length
  }

  /**
   * Sends what is due now, and resolves when each message has been tried and the listeners of
   * each `emit` have run. For tests, and for a `@Cron()` job in an app of `createWorker()`: an app that
   * serves with `listen()` does it by itself. Rejects inside `transaction()` of `hinojs/drizzle`,
   * whose messages are not written yet, and when the table cannot be read.
   */
  async flush(): Promise<void> {
    const { source, relay } = this.#linked()
    if (source.inTransaction()) {
      throw new Error(
        'hino: flush() inside transaction(): nothing of it is sent before the commit. Call it after.',
      )
    }
    await refuseUnsafe(this.#linked().safe())
    // What runs on demand may be ended in the middle, and a relay would wait for that for ever. So each time
    // is a relay of its own, and what the last one had taken is due again after a while.
    await (this.#link!.onDemand ? this.#link!.newRelay() : relay).flush()
  }

  #event(
    kind: 'emit' | 'broadcast',
    event: string | EventType<any>,
    payload: unknown,
    given?: { tx: object },
  ): Promise<void> {
    const name = typeof event === 'string' ? event : event.name
    return this.#enlist(
      kind,
      async ({ bus, around, logger }) => {
        if (!bus) throw new Error(`hino: outbox.${kind}() needs the events() plugin.`)
        const payloadText = encode(payload, name)
        if (kind === 'emit' && !bus._hears(name)) {
          if (!this.#unheard.has(name)) {
            this.#unheard.add(name)
            logger.warn(
              'Outbox: an event was dropped, for no listener in this app hears it. Register the listener here ' +
                'too, or use a job or a broadcast to reach another app',
              { event: name },
            )
          }
          return { result: undefined }
        }
        const headers: Record<string, string> = {}
        // What runs around it may add to the headers.
        if (around) await around({ kind: 'event.emit', name, detached: false, headers }, async () => {})
        const options = JSON.stringify({ headers })
        return {
          result: undefined,
          row: { messageId: randomUUID(), kind, name, payload: payloadText, options },
        }
      },
      given,
    )
  }

  /** Gives the message to the transaction, and sees to it that the relay looks when that has committed. */
  #enlist<T>(
    kind: OutboxKind,
    prepare: (link: Link) => Promise<Prepared<T>>,
    given: { tx: object } | undefined,
  ): Promise<T> {
    let link: Link
    try {
      link = this.#linked()
    } catch (error) {
      return Promise.reject(error)
    }
    const { source, relay } = link
    // A process that does not serve leaves what it wrote to the one that does.
    const sends = () => !this.held && link.serving
    const own = () => prepare(link)
    // The promise itself, and no other one made from it, which nobody would catch.
    return given
      ? source.writeIn(given.tx, own, kind, () => {
          if (sends()) relay.expect(kind)
        })
      : source.write(own, () => {
          if (sends()) relay.wake(kind)
        })
  }

  #linked(): Link {
    if (!this.#link) throw new Error('hino: Outbox needs the outbox() plugin.')
    return this.#link
  }

  /** @internal */
  _link(app: App, source: Source, maxAttempts: number | undefined): void {
    const { store, check } = source
    const queues = app.container.has(Queues) ? app.get(Queues) : undefined
    const bus = app.container.has(EventBus) ? app.get(EventBus) : undefined
    const deliver = {
      ...(queues && {
        job: async ({ name, payload, options, messageId }: OutboxRow) => {
          const { failed: _, ...job } = JSON.parse(options) as StoreOptions & GivenUp
          await queues._store(name, decode(payload), { ...job, id: messageId })
        },
      }),
      ...(bus && {
        emit: async ({ name, payload, options, messageId }: OutboxRow) => {
          // During a deployment the instance that has the listener may be another one.
          if (!bus._hears(name)) throw new Error('No listener in this process hears the event')
          const { headers } = JSON.parse(options) as { headers?: Record<string, string> }
          await bus._deliver(name, decode(payload), { id: messageId }, headers)
        },
        broadcast: async ({ name, payload, options, messageId }: OutboxRow) => {
          const { headers } = JSON.parse(options) as { headers?: Record<string, string> }
          const event = decode(payload)
          // First what may fail, so that a retry does not run the listeners here again.
          await bus._publish(name, event, { id: messageId })
          // Not waited for: the listeners of a broadcast are each instance's own matter.
          void bus._deliver(name, event, { id: messageId }, headers)
        },
      }),
    }
    let isSafe = !check
    const safe = () =>
      isSafe
        ? undefined
        : check!().then((why) => {
            if (why) throw new UnsafeTableError(`hino: ${source.name}(): ${why}`)
            isSafe = true
          })
    const newRelay = () => new Relay(store, app.logger, deliver, maxAttempts, safe)
    const relay = newRelay()
    const { logger, _aroundWork: around } = app
    const { _backlogs: backlogs } = app
    // On demand nothing goes on after the commit that could try again.
    const serving = app.serving && !app.onDemand
    const backlog: Backlog = { kind: 'outbox', read: () => relay.counts() }
    this.#link = {
      source,
      safe,
      queues,
      bus,
      around,
      logger,
      relay,
      newRelay,
      onDemand: app.onDemand,
      serving,
      backlog,
      backlogs,
    }
    app._beforeStop(() => relay.drain())
  }

  /** @internal */
  async _start(): Promise<void> {
    if (this.held || !this.#link) return
    const { relay, backlog, backlogs, safe } = this.#link
    await refuseUnsafe(safe())
    relay.start()
    backlogs.add(backlog)
  }

  /** @internal */
  async _stop(): Promise<void> {
    if (!this.#link) return
    const { relay, backlog, backlogs } = this.#link
    // First, so that no question comes to a database that is closed next.
    backlogs.delete(backlog)
    await relay.stop()
  }
}
providedBy(Outbox, 'outbox', 'hinojs/outbox')

/** The table in the database is one in which a message could be deleted that was never sent, or none. */
class UnsafeTableError extends Error {}

/** A table that cannot be read now is the relay's to report: it asks again before it takes a message. */
async function refuseUnsafe(checking: Promise<void> | undefined): Promise<void> {
  try {
    if (checking) await checking
  } catch (error) {
    if (error instanceof UnsafeTableError) throw error
  }
}

/** The plugin over one source. `name` is the function that the application called. */
export function outboxPlugin(
  name: string,
  maxAttempts: number | undefined,
  source: (app: App) => Source,
): Plugin {
  if (maxAttempts !== undefined && (!Number.isInteger(maxAttempts) || maxAttempts < 1)) {
    throw new Error(`hino: ${name}(): \`maxAttempts\` is a whole number from 1.`)
  }
  const outboxes = new WeakMap<App, Outbox>()
  return {
    // Two of them in one app are refused at boot, by these names.
    name,
    providers: [{ provide: Outbox, useFactory: () => new Outbox() }],
    setup(app) {
      const instance = app.get(Outbox)
      outboxes.set(app, instance)
      instance._link(app, source(app), maxAttempts)
    },
    start: (app) => outboxes.get(app)?._start(),
    startOnDemand(app) {
      app.logger.warn(
        `This app runs only while the platform calls it, so ${name}() writes its messages and does not send ` +
          'them by itself. An app that serves with listen() on the same database has to, or a scheduled ' +
          'job that calls `flush()` of Outbox.',
      )
    },
    stop: (app) => outboxes.get(app)?._stop(),
  }
}

class HeldOutbox extends Outbox {
  protected override readonly held = true
}

/**
 * For a test: the outbox writes and does not send, so `app.get(Outbox).messages()` has what would
 * be sent, and `flush()` sends it. `createTestApp({ ...options, overrides: [testOutbox()] })`.
 */
export function testOutbox(): ClassProvider<Outbox> {
  return { provide: Outbox, useClass: HeldOutbox }
}
