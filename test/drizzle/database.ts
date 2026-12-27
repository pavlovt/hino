// The database that the shared tests run on: PostgreSQL in memory, or a SQLite when `HINO_TEST_SQLITE`
// names one, which on-*.test.ts set before they import those tests. The types are PostgreSQL's in both.
import type { AnyRelations, Logger, SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll } from 'vitest'
import * as postgres from '../../src/drizzle/index.js'
import * as sqlite from '../../src/drizzle/sqlite.js'
import type { Class, Provider } from '../../src/index.js'
import * as postgresSchema from './schema.js'
import { type Driver, newFile, open, removeFiles, script } from './sqlite.connect.js'
import * as sqliteSchema from './sqlite.schema.js'

const [driver, place] = (process.env.HINO_TEST_SQLITE?.split(' in ') ?? []) as [Driver?, string?]
export const onSqlite = driver !== undefined

type Shared = Pick<typeof postgres, 'defineDatabase' | 'databaseErrors'>
export const { defineDatabase, databaseErrors } = (onSqlite ? sqlite : postgres) as unknown as Shared
export const { relations, createTables, tags } = (
  onSqlite ? sqliteSchema : postgresSchema
) as typeof postgresSchema

type Root<R extends AnyRelations> = ReturnType<typeof drizzle<R>>

/** Opens a new, empty database, with the tables of schema.ts or with others. */
export const connectTo = <R extends AnyRelations>(own: R, logger?: Logger): Root<R> =>
  driver
    ? (open(driver, place === 'a file' ? newFile() : undefined, { logger, relations: own }) as never)
    : drizzle({ relations: own, ...(logger && { logger }) })
export const connect = (logger?: Logger) => connectTo(relations, logger)
if (onSqlite) afterAll(removeFiles)

/** A provider with a database of its own for each app. */
export const emptyDatabase = async (Database: Class<any>): Promise<Provider> =>
  onSqlite ? Database : await postgres.memoryDatabase(Database)

/** Several statements, past the repository. */
export const exec = async (root: unknown, text: string): Promise<unknown> =>
  onSqlite
    ? script(root as never, text)
    : (root as { $client: { exec(text: string): Promise<unknown> } }).$client.exec(text)

/** One statement of the application's own, with `db.execute`, which SQLite's database does not have. */
export const execute = (db: postgres.Db<any>, query: SQL): PromiseLike<unknown> =>
  onSqlite ? (db as unknown as { all(query: SQL): PromiseLike<unknown> }).all(query) : db.execute(query)
