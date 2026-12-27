// The database that the tests of the outbox run on: PostgreSQL in memory, or a SQLite when
// `HINO_TEST_SQLITE` names one, which on-*.test.ts set before they import them. The types are PostgreSQL's.
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, vi } from 'vitest'
import * as postgres from '../../src/drizzle/index.js'
import * as sqlite from '../../src/drizzle/sqlite.js'
import { type Driver, newFile, open, removeFiles, script } from '../drizzle/sqlite.connect.js'
import * as postgresFixture from './fixture.js'
import * as sqliteFixture from './sqlite.fixture.js'

const [driver, place] = (process.env.HINO_TEST_SQLITE?.split(' in ') ?? []) as [Driver?, string?]
export const onSqlite = driver !== undefined
if (onSqlite) afterAll(removeFiles)

export const { defineDatabase } = (onSqlite ? sqlite : postgres) as unknown as typeof postgres
export const { orders, outboxMessages, relations, createTables } = (
  onSqlite ? sqliteFixture : postgresFixture
) as typeof postgresFixture

type Row = Record<string, any>
type Seen = (text: string, params: unknown[]) => unknown

/** One database for the apps of a test, and the test's own way to it. */
export interface TestClient {
  drizzle(): ReturnType<typeof drizzle<typeof relations>>
  exec(text: string): Promise<unknown>
  query<T = Row>(text: string, params?: unknown[]): Promise<{ rows: T[] }>
  /** Told of each statement that the app sends outside of a transaction. One that throws is the driver's error. */
  watch(seen: Seen): void
  close(): Promise<unknown>
}

function onPglite(): TestClient {
  const client = new PGlite()
  return {
    drizzle: () => drizzle({ client, relations }),
    exec: (text) => client.exec(text),
    query: (text, params) => client.query(text, params),
    watch(seen) {
      const query = client.query.bind(client)
      vi.spyOn(client, 'query').mockImplementation((async (text: string, ...rest: [unknown[]]) => {
        seen(text, rest[0])
        return query(text, ...rest)
      }) as never)
    },
    close: () => client.close(),
  }
}

/** libSQL over HTTP, at `LIBSQL_URL`. */
export const onServer = place === 'a server'

function inSqlite(): TestClient {
  const db = open(driver!, onServer ? process.env.LIBSQL_URL : place === 'a file' ? newFile() : undefined, {
    relations: sqliteFixture.relations,
  }) as any
  const { $client } = db
  // The driver's own method, so that a statement of the test is not seen and does not wait in the queue.
  const own = driver === 'node:sqlite' ? $client.prepare.bind($client) : $client.execute.bind($client)
  let seen: Seen = () => {}
  if (driver === 'node:sqlite') {
    $client.prepare = (text: string) => {
      seen(text, [])
      return own(text)
    }
  } else {
    $client.execute = async (statement: string | { sql: string; args: unknown[] }) => {
      // Hino's own, such as the pragmas, are texts.
      if (typeof statement !== 'string') seen(statement.sql, statement.args)
      return own(statement)
    }
  }
  const plain = (row: Row): Row => ({
    ...row,
    ...('tried' in row && { tried: row.tried === 1 }),
    ...('due_at' in row && { due_at: new Date(row.due_at) }),
  })
  return {
    drizzle: () => db,
    // A server has the tables of the test before.
    exec: (text) => script(db, onServer && text === createTables ? sqliteFixture.dropTables + text : text),
    async query(text, args = []) {
      const rows = driver === 'node:sqlite' ? own(text).all(...args) : (await own({ sql: text, args })).rows
      return { rows: rows.map(plain) as any }
    },
    watch(given) {
      seen = given
    },
    async close() {
      seen = () => {}
      if (driver === 'libSQL' ? !$client.closed : $client.isOpen) $client.close()
    },
  }
}
export const newClient = (): TestClient => (onSqlite ? inSqlite() : onPglite())

/** So many seconds from now, in the SQL of the database. */
export const at = (seconds = 0): string =>
  onSqlite ? `(${sqliteFixture.NOW} + ${seconds * 1000})` : `(now() + interval '${seconds} seconds')`
/** When a message that was given up is due. */
export const NEVER = onSqlite ? '8640000000000000' : `'infinity'`
/** The seconds until a message is due. */
export const DUE_IN = onSqlite
  ? `(due_at - ${sqliteFixture.NOW}) / 1000.0`
  : 'extract(epoch from due_at - now())::float8'
/** How the statement that takes messages begins. */
export const CLAIM = onSqlite ? 'update "outbox_messages" set "attempts" =' : 'with "again"'
