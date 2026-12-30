import { CompiledQuery, type Kysely } from 'kysely'
import type { OutboxClient } from './connection.js'

/** `outbox({ client: kyselyOutbox((get) => get(Database).db), table: 'outbox_messages' })` */
export function kyselyOutbox<DB>(open: (get: Parameters<OutboxClient<unknown>>[0]) => Kysely<DB>): OutboxClient<Kysely<DB>> {
  return (get) => {
    const db = open(get)
    const runIn = async (tx: Kysely<DB>, text: string, values: readonly unknown[]) =>
      (await tx.executeQuery<Record<string, unknown>>(CompiledQuery.raw(text, [...values]))).rows
    return {
      run: (text, values) => runIn(db, text, values),
      runIn,
      transaction: (work) => db.transaction().execute(work),
    }
  }
}
