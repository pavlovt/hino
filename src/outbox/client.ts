// The outbox over a client that Hino does not follow: the application hands its transaction to
// `outbox.in(tx)`. Not a part of the package's exports: the entries are sql.ts, kysely.ts and prisma.ts.
import type { Plugin } from '../app.js'
import type { InjectionToken } from '../di/tokens.js'
import { bare } from '../error-for-log.js'
import { outboxPlugin, type Source } from './core.js'
import type { OutboxKind } from './relay.js'
import { onPostgres, quoted, type SqlValue } from './statement.js'
import { dialects, outboxStore } from './store.js'

/** Runs one statement of PostgreSQL with `$1`, `$2` and so on, and gives its rows as objects by the names in it. */
export type RunSql = (text: string, values: readonly SqlValue[]) => Promise<Record<string, unknown>[]>

/**
 * What the outbox needs of a client of PostgreSQL. `Tx` is what the client hands to the code of a
 * transaction. It has to be an object for one transaction: a new one each time (nested ones may use it
 * again), and `runIn` rejects once the transaction is over.
 */
export interface OutboxConnection<Tx> {
  /** One statement, committed by itself, on any connection of the pool. */
  run: RunSql
  /** One statement on the connection of the transaction `tx`, part of it. */
  runIn: (tx: Tx, text: string, values: readonly SqlValue[]) => Promise<Record<string, unknown>[]>
  /** The client's own transaction: resolves after the commit, and rejects after a rollback. */
  transaction<T>(work: (tx: Tx) => Promise<T>, options?: unknown): Promise<T>
}

/** Gives the providers of the app, so that the client can be one. */
export type GetProvider = <T>(token: InjectionToken<T>) => T

/** The options that every adapter has. */
export interface ClientOptions {
  /** The name of the table, without a schema: the first one on the search path. Default: `outbox_messages`. */
  table?: string
  /** As with `outbox()`: after how many failed attempts a message is given up. Default: never. */
  maxAttempts?: number
}

export function clientPlugin<Tx>(
  name: string,
  connect: (get: GetProvider) => OutboxConnection<Tx>,
  { table = 'outbox_messages', maxAttempts }: ClientOptions,
): Plugin {
  if (typeof table !== 'string' || table === '') {
    throw new Error(`hino: ${name}(): \`table\` is the name of the outbox's table.`)
  }
  return outboxPlugin(name, maxAttempts, (app) => {
    const connection = connect((token) => app.get(token))
    for (const method of ['run', 'runIn', 'transaction'] as const) {
      if (typeof connection?.[method] !== 'function') {
        throw new Error(`hino: ${name}(): the connection has no function \`${method}\`.`)
      }
    }
    return clientSource(name, connection, table)
  })
}

/** What one `Outbox.transaction()` knows of its own. */
interface Scope {
  open: boolean
  /** The id of the transaction, asked with the first message. */
  id: Promise<string> | undefined
  readonly pending: Promise<unknown>[]
  readonly kinds: Set<OutboxKind>
}

const ENDED =
  'hino: outbox.in(tx): the transaction has ended, or `tx` is not a transaction. Nothing was written.'
const FAILED =
  'hino: outbox.in(tx): the message could not be written in this transaction, which may have ended. Nothing ' +
  'was written.'

function clientSource<Tx>(name: string, connection: OutboxConnection<Tx>, table: string): Source {
  const store = outboxStore(
    dialects.PostgreSQL,
    { name: table, sql: quoted(table) },
    onPostgres(connection.run),
  )
  /** By what the client gave for the transaction. A closed one stays, so that a late call is refused. */
  const scopes = new WeakMap<object, Scope>()
  return {
    name,
    store,
    check: () => store.missing(),
    write: () =>
      Promise.reject(new Error('hino: the outbox does not know the transaction: use outbox.in(tx).')),
    writeIn(tx, prepare, kind, expect) {
      const scope = scopes.get(tx)
      if (scope && !scope.open) return Promise.reject(new Error(ENDED))
      const run = onPostgres((text, values) => connection.runIn(tx as Tx, text, values))
      // The id is asked at once, before anything is waited for, so that it is that of the transaction the
      // caller is in. The insert writes only while the connection is still in that one.
      const id = scope?.id ?? store.transactionId(run)
      if (scope) scope.id = id
      id.catch(() => {})
      const written = (async () => {
        const { result, row } = await prepare()
        if (!row) return result
        let inserted: boolean
        try {
          inserted = await store.insertIn(run, await id, row)
        } catch (error) {
          // Without the payload, which a driver may put into the error.
          throw new Error(FAILED, { cause: bare(error) })
        }
        if (!inserted) throw new Error(ENDED)
        if (scope) scope.kinds.add(kind)
        else expect()
        return result
      })()
      if (scope) {
        // The transaction waits for it and fails with it, also when the caller does not.
        written.catch(() => {})
        scope.pending.push(written)
      }
      return written
    },
    async transaction(work, options, wake) {
      let kinds = new Set<OutboxKind>()
      const result = await connection.transaction(async (tx) => {
        const own: Scope = { open: true, id: undefined, pending: [], kinds: new Set() }
        const outer = scopes.get(tx as object)
        scopes.set(tx as object, own)
        kinds = own.kinds
        try {
          const result = await work(tx)
          // Also what was started while the others were waited for.
          for (let seen = 0; seen < own.pending.length; ) {
            seen = own.pending.length
            await Promise.all(own.pending)
          }
          return result
        } finally {
          own.open = false
          // What was started has to end on this connection before it is given back.
          await Promise.allSettled(own.pending)
          // A nested one that the client gives the same object for: the outer one goes on, and its commit
          // is the one that sends what was written here.
          if (outer?.open) {
            for (const kind of own.kinds) outer.kinds.add(kind)
            scopes.set(tx as object, outer)
          }
        }
      }, options)
      for (const kind of kinds) wake(kind)
      return result
    },
    within: () => undefined,
    afterCommit: (work) => work(),
    inTransaction: () => false,
  }
}
