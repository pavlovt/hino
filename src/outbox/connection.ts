import type { Class } from '../metadata.js'
import type { RunSql } from './sql.js'

/** What the outbox needs of a database client. `Tx` is what the client hands to the code in a transaction. */
export interface OutboxConnection<Tx> {
  /** One statement, committed by itself, on any connection of the pool. */
  run: RunSql
  /** One statement on the connection of the transaction `tx`. */
  runIn: (tx: Tx, ...statement: Parameters<RunSql>) => ReturnType<RunSql>
  /** The client's own transaction: resolves after the commit, and rejects after a rollback. */
  transaction<T>(work: (tx: Tx) => Promise<T>, options?: unknown): Promise<T>
}
/** Opened at boot, with the providers of the app. */
export type OutboxClient<Tx> = (get: <T>(provider: Class<T>) => T) => OutboxConnection<Tx>
