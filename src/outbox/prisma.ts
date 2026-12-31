// The outbox over Prisma on PostgreSQL. A message joins the interactive transaction that Prisma hands to
// the code. It imports nothing of Prisma, whose client is the application's own.
import type { Plugin } from '../app.js'
import { type ClientOptions, clientPlugin, type GetProvider, type OutboxConnection } from './client.js'

export type { ClientOptions, GetProvider } from './client.js'
export { Outbox, type OutboxKind, type OutboxMessage, testOutbox } from './core.js'

/** What the outbox uses of a generated client and of the client of a transaction. */
export interface PrismaTransaction {
  $queryRawUnsafe(query: string, ...values: any[]): PromiseLike<unknown>
}
export interface PrismaLike<Tx extends PrismaTransaction> extends PrismaTransaction {
  $transaction<T>(work: (tx: Tx) => Promise<T>, options?: any): PromiseLike<T>
}

export interface PrismaOutboxOptions<Tx extends PrismaTransaction> extends ClientOptions {
  /** The application's `PrismaClient`, called once at boot: `(get) => get(Database).db`. */
  db: (get: GetProvider) => PrismaLike<Tx>
}

function connectionOf<Tx extends PrismaTransaction>(db: PrismaLike<Tx>): OutboxConnection<Tx> {
  if (typeof db?.$queryRawUnsafe !== 'function' || typeof db.$transaction !== 'function') {
    throw new Error('hino: prismaOutbox(): `db` did not give a PrismaClient.')
  }
  // The values are text or null, so the statement has its casts.
  const runIn = async (tx: PrismaTransaction, text: string, values: readonly unknown[]) =>
    (await tx.$queryRawUnsafe(text, ...values)) as Record<string, unknown>[]
  return {
    run: (text, values) => runIn(db, text, values),
    runIn,
    transaction: async (work, options) => db.$transaction(work, options as any),
  }
}

/**
 * Enables {@link Outbox} with Prisma: `createApp({ plugins: [queues(), prismaOutbox({ db: (get) =>
 * get(Database).db })] })`. The application writes with `outbox.in(tx)` in an interactive
 * `$transaction`, or in `outbox.transaction()`. Needs `queues()` for jobs and `events()` for events, and
 * the table of docs/outbox.md.
 */
export function prismaOutbox<Tx extends PrismaTransaction>(options: PrismaOutboxOptions<Tx>): Plugin {
  if (typeof options?.db !== 'function') {
    throw new Error('hino: prismaOutbox(): `db` is a function that gives the PrismaClient.')
  }
  return clientPlugin('prismaOutbox', (get) => connectionOf(options.db(get)), options)
}
