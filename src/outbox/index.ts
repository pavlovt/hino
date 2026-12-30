// The transactional outbox: a job or an event is written to a table in the transaction that
// writes the data, and sent once that has committed. For hinojs/drizzle and hinojs/drizzle/sqlite.
import { randomUUID } from 'node:crypto'
import { getTableName, is, sql as drizzleSql } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { App, Plugin } from '../app.js'
import type { Backlog } from '../backlog.js'
import type { ClassProvider } from '../di/container.js'
import { providedBy } from '../di/decorators.js'
import { type Enlist, enlisting } from '../drizzle/enlist.js'
import type { DatabaseService, Db } from '../drizzle/index.js'
import type { DatabaseService as SqliteDatabaseService } from '../drizzle/sqlite.js'
import { bare } from '../error-for-log.js'
import { EventBus, type EventType } from '../events/index.js'
import type { Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import { type AddOptions, type QueueDefinition, Queues, type StoreOptions } from '../queue/index.js'
import type { AroundWork } from '../work.js'
import type { OutboxClient, OutboxConnection } from './connection.js'
import { onPostgres, type Run, type Sql } from './sql.js'
import { dialects, type NewMessage, type OutboxStore, outboxStore } from './store.js'
import { type GivenUp, type OutboxKind, type OutboxRow, Relay } from './relay.js'
import type { OutboxTable, SqliteOutboxTable } from './table.js'

export type { OutboxKind } from './relay.js'
export { type OutboxTable, outboxTable, type SqliteOutboxTable, sqliteOutboxTable } from './table.js'

export interface OutboxOptions {
  /** The `Database` that `defineDatabase()` returned. Its transactions are the ones that count. */
  database: Class<DatabaseService<any>>
  /** The table of the application's schema: `outboxTable()`. */
  table: OutboxTable
  /**
   * After how many failed attempts a message is given up: it stays in the table, and is not sent
   * until {@link Outbox.retry}. Default: never. While a queue is down every message fails about once a
   * minute, so a number that outlasts an outage of a day is 2000.
   */
  maxAttempts?: number
}

/** For a database of `hinojs/drizzle/sqlite`. */
export interface SqliteOutboxOptions extends Pick<OutboxOptions, 'maxAttempts'> {
  /** The `Database` that `defineDatabase()` returned. Its transactions are the ones that count. */
  database: Class<SqliteDatabaseService<any>>
  /** The table of the application's schema: `sqliteOutboxTable()`. */
  table: SqliteOutboxTable
}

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

/** For any other client of PostgreSQL. */
export interface ClientOutboxOptions<Tx> extends Pick<OutboxOptions, 'maxAttempts'> {
  client: OutboxClient<Tx>
  table?: string
}

interface Link {
  /** With hinojs/drizzle. */
  service: DatabaseService<any> | undefined
  /** With any other client. */
  connection: OutboxConnection<any> | undefined
  store: OutboxStore
  queues: Queues | undefined
  bus: EventBus | undefined
  around: AroundWork | undefined
  logger: Logger
  relay: Relay
  newRelay: () => Relay
  /** Rejects with an {@link UnsafeTableError}, or because the table cannot be read. `undefined` once it is known. */
  safe: () => Promise<void> | undefined
  onDemand: boolean
  enlist: Enlist | undefined
  runOn: (db: Db<any>) => Run
  /** Writes the messages of one transaction, right before it commits. */
  write: (tx: Db<any>, rows: NewMessage[]) => Promise<void>
  /** False in a process that does not serve: it writes and does not send. */
  serving: boolean
  /** What waits in the table, for the metrics, and where the app lists it. */
  backlog: Backlog
  backlogs: Set<Backlog>
}

/** The transactions that `Outbox.transaction()` has opened, by what the client gave for them. */
interface Scope {
  open: boolean
  readonly pending: Promise<unknown>[]
  readonly kinds: Set<OutboxKind>
}

/** Runs a statement on Drizzle, also on that of a transaction. */
const onDrizzle =
  (db: Db<any>, sqlite: boolean): Run =>
  async ({ parts, values }: Sql) => {
    const built = drizzleSql.join(
      parts.flatMap((part, n) => (n === 0 ? [drizzleSql.raw(part)] : [drizzleSql`${values[n - 1]}`, drizzleSql.raw(part)])),
    )
    if (sqlite) return (db as any).all(built)
    const result = (await db.execute(built)) as any
    return Array.isArray(result) ? result : result.rows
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
 * commit, and not at all after a rollback. Each method rejects outside `transaction()`. The
 * messages are written as the last statement before the commit, so a message is in the table
 * exactly when the data is. The transaction fails when one could not be written, also when the call
 * was not awaited. A message is sent at least once: after a crash it may come a second time, with
 * the same id.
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
    tx?: object,
  ): Promise<{ id: string }> {
    return this.#enlist('job', async ({ queues }) => {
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
    }, tx)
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
   * The messages that are not sent yet, in the order they were written, at most 1000. For tests,
   * and to look at an outbox that is stuck. Those of a transaction are there once it has committed.
   * One that was given up is there too, with `failed`: it was not sent either. `{ failed: true }` gives
   * those alone, `{ failed: false }` the ones that wait.
   */
  async messages(only: { failed?: boolean } = {}): Promise<OutboxMessage[]> {
    const { service, store, runOn } = this.#linked()
    // In a transaction on its connection: another one may not be there.
    const rows = await store.messages(only.failed, service && runOn(service.db))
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
   * one. Resolves with how many there are, not when they are sent. Inside `transaction()` it is a part of it.
   */
  async retry(ids?: string | readonly string[]): Promise<number> {
    const { service, store, relay, serving, runOn } = this.#linked()
    const which = ids === undefined ? undefined : typeof ids === 'string' ? [ids] : [...ids]
    const kinds = await store.retry(which, service && runOn(service.db))
    if (!this.held && serving) {
      const wake = () => {
        for (const kind of new Set(kinds)) relay.wake(kind as OutboxKind)
      }
      if (service) service.afterCommit(wake)
      else wake()
    }
    return kinds.length
  }

  /**
   * Sends what is due now, and resolves when each message has been tried and the listeners of
   * each `emit` have run. For tests, and for a `@Cron()` job in an app of `createWorker()`: an app that
   * serves with `listen()` does it by itself. Rejects inside `transaction()`,
   * whose messages are not written yet, and when the table cannot be read.
   */
  async flush(): Promise<void> {
    const { service, relay } = this.#linked()
    if (service?.inTransaction) {
      throw new Error(
        'hino: flush() inside transaction(): nothing of it is sent before the commit. Call it after.',
      )
    }
    await refuseUnsafe(this.#linked().safe())
    // What runs on demand may be ended in the middle, and a relay would wait for that for ever. So each time
    // is a relay of its own, and what the last one had taken is due again after a while.
    await (this.#link!.onDemand ? this.#link!.newRelay() : relay).flush()
  }

  #event(kind: 'emit' | 'broadcast', event: string | EventType<any>, payload: unknown, tx?: object): Promise<void> {
    const name = typeof event === 'string' ? event : event.name
    return this.#enlist(kind, async ({ bus, around, logger }) => {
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
    }, tx)
  }

  /** Gives the message to the transaction, and wakes the relay when that has committed. */
  #enlist<T>(
    kind: OutboxKind,
    prepare: (link: Link) => Promise<{ result: T; row?: NewMessage | undefined }>,
    tx?: object,
  ): Promise<T> {
    let link: Link
    try {
      link = this.#linked()
    } catch (error) {
      return Promise.reject(error)
    }
    const { service, relay, enlist, write } = link
    if (tx) return this.#writeIn(link, tx, kind, prepare)
    if (!service || !enlist) {
      return Promise.reject(new Error('hino: the outbox does not know the transaction: use outbox.in(tx).'))
    }
    // The promise itself, and no other one made from it, which nobody would catch.
    return enlist(async () => {
      const { result, row } = await prepare(link)
      // A process that does not serve leaves what it wrote to the one that does.
      if (row && !this.held && link.serving) service.afterCommit(() => relay.wake(kind))
      return row ? { result, row } : { result }
    }, write)
  }

  /** The methods for a transaction of a client that Hino does not follow by itself. */
  in(tx: object): Pick<Outbox, 'add' | 'emit' | 'broadcast'> {
    return {
      add: (queue, payload, options = {}) => this.#add(queue, payload, options, tx),
      emit: (event: string | EventType<any>, payload?: unknown) => this.#event('emit', event, payload, tx),
      broadcast: (event: string | EventType<any>, payload?: unknown) =>
        this.#event('broadcast', event, payload, tx),
    }
  }

  readonly #scopes = new WeakMap<object, Scope>()
  readonly #ids = new WeakMap<object, Promise<string>>()

  /** The client's transaction. It waits for the messages, fails with them, and its commit sends at once. */
  async transaction<T>(work: (tx: any) => Promise<T>, options?: unknown): Promise<T> {
    const { connection, relay, serving } = this.#linked()
    if (!connection) throw new Error('hino: use transaction() of the database.')
    let scope!: Scope
    const result = await connection.transaction(async (tx) => {
      scope = { open: true, pending: [], kinds: new Set() }
      this.#scopes.set(tx, scope)
      try {
        const result = await work(tx)
        for (let seen = 0; seen < scope.pending.length; ) {
          seen = scope.pending.length
          await Promise.all(scope.pending)
        }
        return result
      } finally {
        scope.open = false
        // What was started has to end on this connection before it is given back.
        await Promise.allSettled(scope.pending)
      }
    }, options)
    if (!this.held && serving) for (const kind of scope.kinds) relay.wake(kind)
    return result
  }

  #writeIn<T>(
    link: Link,
    tx: object,
    kind: OutboxKind,
    prepare: (link: Link) => Promise<{ result: T; row?: NewMessage | undefined }>,
  ): Promise<T> {
    const { connection, store, relay } = link
    if (!connection) return Promise.reject(new Error('hino: in() is for a client.'))
    const scope = this.#scopes.get(tx)
    const run = onPostgres((text, values) => connection.runIn(tx, text, values))
    const over = () => new Error('hino: outbox.in(tx): this is no open transaction. Nothing was written.')
    if (scope && !scope.open) return Promise.reject(over())
    // Asked for at once, before anything is waited for: so it is the transaction that the caller is in.
    let id = this.#ids.get(tx)
    if (!id) {
      id = store.transactionId(run)
      this.#ids.set(tx, id)
    }
    id.catch(() => {})
    const written = (async () => {
      const { result, row } = await prepare(link)
      if (!row) return result
      if (!(await store.insertIn(run, await id, row))) {
        this.#ids.delete(tx)
        throw over()
      }
      scope?.kinds.add(kind)
      if (!scope && !this.held && link.serving) relay.expect(kind)
      return result
    })()
    if (scope) {
      written.catch(() => {})
      scope.pending.push(written)
    }
    return written
  }

  #enlistOf(service: object, { dialect }: OutboxStore): Enlist {
    const { enlist, on } = enlisting.get(service) ?? {}
    if (!enlist) {
      throw new Error('hino: outbox({ database }) takes the `Database` class that defineDatabase() returned.')
    }
    if (on !== dialect.name) {
      const make = on === 'SQLite' ? 'sqliteOutboxTable()' : 'outboxTable()'
      throw new Error(
        `hino: outbox({ table }) is a table of ${dialect.name}, and the database is ${on}. Use ${make}.`,
      )
    }
    return enlist
  }

  #linked(): Link {
    if (!this.#link) throw new Error('hino: Outbox needs the outbox() plugin.')
    return this.#link
  }

  /** @internal */
  _link(app: App, options: OutboxOptions | ClientOutboxOptions<any>): void {
    const { maxAttempts } = options
    let service: DatabaseService<any> | undefined
    let connection: OutboxConnection<any> | undefined
    let store: OutboxStore
    let enlist: Enlist | undefined
    let runOn: Link['runOn'] = () => () => Promise.reject(new Error('no Drizzle'))
    if ('client' in options) {
      connection = options.client((provider) => app.get(provider))
      store = outboxStore(dialects.PostgreSQL, options.table ?? 'outbox_messages', onPostgres(connection.run))
    } else {
      const { table } = options
      const isSqlite = is(table, SQLiteTable)
      service = app.get(options.database)
      const { root } = service
      runOn = (db) => onDrizzle(db, isSqlite)
      store = outboxStore(dialects[isSqlite ? 'SQLite' : 'PostgreSQL'], getTableName(table), runOn(root))
      enlist = this.#enlistOf(service, store)
    }
    const { dialect } = store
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
    let isSafe = dialect.name === 'PostgreSQL'
    const safe = () =>
      isSafe
        ? undefined
        : store.unsafe().then((why) => {
            if (why) throw new UnsafeTableError(`hino: outbox(): ${why}`)
            isSafe = true
          })
    const newRelay = () => new Relay(store, app.logger, deliver, maxAttempts, safe)
    const relay = newRelay()
    const write = async (tx: Db<any>, rows: NewMessage[]) => {
      try {
        await store.insert(runOn(tx), rows)
      } catch (error) {
        // Without the payloads, which Drizzle puts into the message.
        throw new Error('hino: the messages could not be written to the outbox', { cause: bare(error) })
      }
    }
    const { logger, _aroundWork: around } = app
    const { _backlogs: backlogs } = app
    // On demand nothing goes on after the commit that could try again.
    const serving = app.serving && !app.onDemand
    const backlog: Backlog = { kind: 'outbox', read: () => relay.counts() }
    this.#link = {
      service,
      connection,
      store,
      runOn,
      safe,
      queues,
      bus,
      around,
      logger,
      relay,
      newRelay,
      onDemand: app.onDemand,
      enlist,
      write,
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

/** The table in the database is one in which a message could be deleted that was never sent. */
class UnsafeTableError extends Error {}

/** A table that cannot be read now is the relay's to report: it asks again before it takes a message. */
async function refuseUnsafe(checking: Promise<void> | undefined): Promise<void> {
  try {
    if (checking) await checking
  } catch (error) {
    if (error instanceof UnsafeTableError) throw error
  }
}

/**
 * Enables {@link Outbox}: `createApp({ plugins: [queues(), events(), outbox({ database: Database,
 * table: outboxMessages })] })`. It sends what was committed: at once, and what a crash has left
 * within seconds. Needs `queues()` for jobs and `events()` for events.
 */
export function outbox(options: OutboxOptions | SqliteOutboxOptions | ClientOutboxOptions<any>): Plugin {
  const { maxAttempts } = options
  if (maxAttempts !== undefined && (!Number.isInteger(maxAttempts) || maxAttempts < 1)) {
    throw new Error('hino: outbox(): `maxAttempts` is a whole number from 1.')
  }
  const outboxes = new WeakMap<App, Outbox>()
  return {
    name: 'outbox',
    providers: [{ provide: Outbox, useFactory: () => new Outbox() }],
    setup(app) {
      const instance = app.get(Outbox)
      outboxes.set(app, instance)
      instance._link(app, options as OutboxOptions | ClientOutboxOptions<any>)
    },
    start: (app) => outboxes.get(app)?._start(),
    startOnDemand(app) {
      app.logger.warn(
        'This app runs only while the platform calls it, so outbox() writes its messages and does not send ' +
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
