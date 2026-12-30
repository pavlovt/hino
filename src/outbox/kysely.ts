// The outbox over Kysely on PostgreSQL. A message joins the transaction that Kysely hands to the code.
import { CompiledQuery, type IsolationLevel, type Kysely } from 'kysely'
import type { Plugin } from '../app.js'
import { type ClientOptions, clientPlugin, type GetProvider, type OutboxConnection } from './client.js'

export type { ClientOptions, GetProvider } from './client.js'
export { Outbox, type OutboxKind, type OutboxMessage, testOutbox } from './core.js'

export interface KyselyOutboxOptions<DB> extends ClientOptions {
  /** The application's Kysely instance, called once at boot: `(get) => get(Database).db`. */
  db: (get: GetProvider) => Kysely<DB>
}

/** What `Outbox.transaction()` takes as options. */
export interface KyselyTransactionOptions {
  isolationLevel?: IsolationLevel
}

function connectionOf<DB>(db: Kysely<DB>): OutboxConnection<Kysely<DB>> {
  if (typeof db?.executeQuery !== 'function' || typeof db.transaction !== 'function' || db.isTransaction) {
    throw new Error('hino: kyselyOutbox(): `db` did not give a Kysely instance.')
  }
  // Without the plugins of the application: `CamelCasePlugin` would rename what the statements return.
  const runIn = async (tx: Kysely<DB>, text: string, values: readonly unknown[]) =>
    (await tx.withoutPlugins().executeQuery<Record<string, unknown>>(CompiledQuery.raw(text, [...values])))
      .rows
  return {
    run: (text, values) => runIn(db, text, values),
    runIn,
    transaction: (work, options) => {
      const { isolationLevel } = (options ?? {}) as KyselyTransactionOptions
      const builder = db.transaction()
      return (isolationLevel ? builder.setIsolationLevel(isolationLevel) : builder).execute(work)
    },
  }
}

/**
 * Enables {@link Outbox} with Kysely: `createApp({ plugins: [queues(), kyselyOutbox({ db: (get) =>
 * get(Database).db })] })`. The application writes with `outbox.in(trx)`, or in `outbox.transaction()`.
 * Needs `queues()` for jobs and `events()` for events, and the table of docs/outbox.md.
 */
export function kyselyOutbox<DB>(options: KyselyOutboxOptions<DB>): Plugin {
  if (typeof options?.db !== 'function') {
    throw new Error('hino: kyselyOutbox(): `db` is a function that gives the Kysely instance.')
  }
  return clientPlugin('kyselyOutbox', (get) => connectionOf(options.db(get)), options)
}
