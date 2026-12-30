import type { OutboxClient } from './connection.js'

/** The two methods of a generated client that the outbox uses, for its type is the application's. */
export interface PrismaTransaction {
  $queryRawUnsafe<T = unknown>(query: string, ...values: any[]): Promise<T>
}
export interface PrismaLike<Tx extends PrismaTransaction> extends PrismaTransaction {
  $transaction<T>(work: (tx: Tx) => Promise<T>, options?: any): Promise<T>
}

/** `outbox({ client: prismaOutbox((get) => get(Database).db), table: 'outbox_messages' })` */
export function prismaOutbox<Tx extends PrismaTransaction>(
  open: (get: Parameters<OutboxClient<unknown>>[0]) => PrismaLike<Tx>,
): OutboxClient<Tx> {
  return (get) => {
    const db = open(get)
    const runIn = (tx: PrismaTransaction, text: string, values: readonly unknown[]) =>
      tx.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values)
    return {
      run: (text, values) => runIn(db, text, values),
      runIn,
      transaction: (work, options) => db.$transaction(work, options),
    }
  }
}
