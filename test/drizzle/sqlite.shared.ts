// What sqlite.test.ts and its other process both do.
import { type DatabaseOptions, type Db, defineDatabase } from '../../src/drizzle/sqlite.js'
import { inject } from '../../src/index.js'
import { relations } from './sqlite.schema.js'

export type SqliteDb = Db<typeof relations>
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The application's database, and a service for `tags`. No decorator: node with tsx refuses them here. */
export function setUp(connect: () => SqliteDb, options?: DatabaseOptions<typeof relations>) {
  const { Database, Repository } = defineDatabase(relations, connect, options)
  class Tags extends Repository('tags') {
    readonly database = inject(Database)
  }
  return { Database, Repository, Tags }
}
export type Store = InstanceType<ReturnType<typeof setUp>['Tags']>

const COUNT = 40
/** At once: plain writes, and beside each a transaction that writes, waits and is rolled back. */
export async function mixed(tags: Store, first: number) {
  const stored: number[] = []
  const failed: string[] = []
  await Promise.all(
    Array.from({ length: COUNT }, async (_, n) => {
      await sleep(n * 2)
      const undone = tags.transaction(async () => {
        await tags.insert({ id: first + 1000 + n, label: 'undone' })
        await sleep(3)
        throw new Error('on purpose')
      })
      const plain = tags.insert({ id: first + n, label: 'plain' }).then(({ id }) => stored.push(id))
      for (const result of await Promise.allSettled([undone, plain])) {
        if (result.status === 'rejected' && result.reason.message !== 'on purpose') {
          failed.push(String(result.reason.cause ?? result.reason))
        }
      }
    }),
  )
  return { stored: stored.length, failed }
}
