// What hinojs/outbox needs of a `Database` and an application does not: rows that a transaction
// writes right before it commits. Not a part of the package's exports.
import type { Db } from './index.js'

/**
 * Runs `prepare`, and gives the row it returns to the transaction this code runs in. The row is
 * written by `write`, with all others of the transaction, as its last statement before the commit.
 * A savepoint that is rolled back takes its rows with it. The transaction waits for `prepare` and
 * fails when it fails, whatever the caller does with the promise.
 */
export type Enlist = <T, Row>(
  prepare: () => Promise<{ result: T; row?: Row }>,
  write: (tx: Db<any>, rows: Row[]) => Promise<void>,
) => Promise<T>

/** The databases that the repository layer and the outbox know. */
export type DatabaseName = 'PostgreSQL' | 'SQLite'

/** By the instance of `Database`. `on` is the name of its {@link Dialect}, so that a table of another one is refused. */
export const enlisting = new WeakMap<object, { enlist: Enlist; on: DatabaseName }>()
