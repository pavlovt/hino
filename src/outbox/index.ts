// The transactional outbox: a job or an event is written to a table in the transaction that
// writes the data, and sent once that has committed. This entry is for hinojs/drizzle and
// hinojs/drizzle/sqlite. Other clients: hinojs/outbox/kysely, /prisma and /sql.
import type { Plugin } from '../app.js'
import type { DatabaseService } from '../drizzle/index.js'
import type { DatabaseService as SqliteDatabaseService } from '../drizzle/sqlite.js'
import type { Class } from '../metadata.js'
import { outboxPlugin } from './core.js'
import { drizzleSource } from './drizzle.js'
import type { OutboxTable, SqliteOutboxTable } from './table.js'

export { Outbox, type OutboxKind, type OutboxMessage, testOutbox } from './core.js'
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

/**
 * Enables {@link Outbox}: `createApp({ plugins: [queues(), events(), outbox({ database: Database,
 * table: outboxMessages })] })`. It sends what was committed: at once, and what a crash has left
 * within seconds. Needs `queues()` for jobs and `events()` for events.
 */
export function outbox(options: OutboxOptions | SqliteOutboxOptions): Plugin {
  return outboxPlugin('outbox', options.maxAttempts, (app) => drizzleSource(app, options as OutboxOptions))
}
