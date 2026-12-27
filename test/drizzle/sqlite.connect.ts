// The SQLite databases that the tests run on: each driver, in memory and in a file of its own.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'
import type { AnyRelations, Logger } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { nodeSqlite } from '../../src/drizzle/node-sqlite.js'
import type { Db } from '../../src/drizzle/sqlite.js'
import { relations } from './sqlite.schema.js'

export const drivers = ['node:sqlite', 'libSQL'] as const
export type Driver = (typeof drivers)[number]

let folder: string | undefined
let files = 0
/** The path of a file that is not there yet. */
export function newFile(): string {
  folder ??= mkdtempSync(join(tmpdir(), 'hino-sqlite-'))
  return join(folder, `${++files}.db`)
}
/** For `afterAll`: Windows keeps a file that is still open, and that is no failure of a test. */
export function removeFiles(): void {
  try {
    if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  } catch {}
}

export function open<R extends AnyRelations = typeof relations>(
  driver: Driver,
  path = ':memory:',
  given: { logger?: Logger | undefined; relations?: R } = {},
): Db<R> {
  const { logger } = given
  const options = {
    relations: given.relations ?? (relations as AnyRelations as R),
    ...(logger && { logger }),
  }
  if (driver === 'node:sqlite') return nodeSqlite({ path, ...options })
  const url = path === ':memory:' || path.startsWith('http') ? path : `file:${path.replaceAll('\\', '/')}`
  return drizzle({ client: createClient({ url }), ...options })
}

type Exec = { exec?(text: string): void; executeMultiple?(text: string): Promise<void> }
/** Several statements, each by itself. On the connection, so not while a transaction is open. */
export async function script(db: Db<any>, text: string): Promise<void> {
  const client = (db as unknown as { $client: Exec }).$client
  if (client.exec) client.exec(text)
  else await client.executeMultiple!(text)
}
