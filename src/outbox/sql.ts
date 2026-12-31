// The outbox over any client of PostgreSQL that runs a statement with its values: for an ORM or a driver
// that Hino does not name. It imports none.
import type { Plugin } from '../app.js'
import { type ClientOptions, clientPlugin, type GetProvider, type OutboxConnection } from './client.js'

export type { ClientOptions, GetProvider, OutboxConnection, RunSql } from './client.js'
export { Outbox, type OutboxKind, type OutboxMessage, testOutbox } from './core.js'
export type { SqlValue } from './statement.js'

export interface SqlOutboxOptions<Tx> extends ClientOptions {
  /** Called once at boot, with the providers of the app. */
  connect: (get: GetProvider) => OutboxConnection<Tx>
}

/**
 * Enables {@link Outbox} over a client of PostgreSQL: `createApp({ plugins: [queues(),
 * sqlOutbox({ connect: (get) => connectionOf(get(Database).db) })] })`. The application writes with
 * `outbox.in(tx)` or in `outbox.transaction()`. Needs `queues()` for jobs and `events()` for events, and
 * the table of docs/outbox.md.
 */
export function sqlOutbox<Tx>(options: SqlOutboxOptions<Tx>): Plugin {
  if (typeof options?.connect !== 'function') {
    throw new Error('hino: sqlOutbox(): `connect` is a function that gives the connection.')
  }
  return clientPlugin('sqlOutbox', options.connect, options)
}
