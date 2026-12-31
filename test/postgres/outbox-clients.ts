// The clients that the tests of the outbox over a client run with: Kysely, Prisma, and a connection of `pg`
// written by hand, as an application writes one for an ORM that Hino does not name.
import { PrismaPg } from '@prisma/adapter-pg'
import { Kysely, type KyselyPlugin, PostgresDialect, sql } from 'kysely'
import { Pool, type PoolClient } from 'pg'
import { PrismaClient } from '../../examples/prisma/generated/client.js'
import type { Plugin } from '../../src/index.js'
import { kyselyOutbox } from '../../src/outbox/kysely.js'
import { prismaOutbox } from '../../src/outbox/prisma.js'
import { sqlOutbox } from '../../src/outbox/sql.js'

export interface Client {
  plugin(options?: { table?: string; maxAttempts?: number }): Plugin
  /** The client's own transaction. */
  begin(work: (tx: any) => Promise<any>, options?: unknown): Promise<any>
  order(tx: any, sku: string): Promise<unknown>
  raw(tx: any, text: string): Promise<unknown>
  /** What is no transaction. */
  readonly root: unknown
  close(): Promise<void>
}

export type ClientName = 'kysely' | 'prisma' | 'pg'
export const CLIENTS: ClientName[] = ['kysely', 'prisma', 'pg']

const kysely = (url: string, max: number, plugins: KyselyPlugin[] = []) =>
  new Kysely<any>({
    dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max }) }),
    plugins,
  })

export function kyselyClient(
  url: string,
  max = 10,
  plugins: KyselyPlugin[] = [],
): Client & { db: Kysely<any> } {
  const db = kysely(url, max, plugins)
  return {
    db,
    root: db,
    plugin: (options) => kyselyOutbox({ db: () => db, ...options }),
    begin: (work) => db.transaction().execute(work),
    order: (tx, sku) => sql`insert into orders (sku) values (${sku})`.execute(tx),
    raw: (tx, text) => sql.raw(text).execute(tx),
    close: () => db.destroy(),
  }
}

export function prismaClient(url: string, max = 10): Client & { db: PrismaClient } {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max }) })
  return {
    db,
    root: db,
    plugin: (options) => prismaOutbox({ db: () => db, ...options }),
    begin: (work, options) => db.$transaction(work, (options ?? { maxWait: 30_000, timeout: 30_000 }) as any),
    order: (tx, sku) => tx.$executeRaw`insert into orders (sku) values (${sku})`,
    raw: (tx, text) => tx.$executeRawUnsafe(text),
    close: () => db.$disconnect(),
  }
}

interface PgTx {
  connection: PoolClient
  over: boolean
}

export function pgClient(url: string, max = 10): Client {
  const pool = new Pool({ connectionString: url, max })
  const transaction = async (work: (tx: PgTx) => Promise<any>) => {
    const connection = await pool.connect()
    // A new object for each transaction, which says when it is over.
    const tx: PgTx = { connection, over: false }
    try {
      await connection.query('begin')
      const result = await work(tx)
      tx.over = true
      await connection.query('commit')
      return result
    } catch (error) {
      tx.over = true
      await connection.query('rollback')
      throw error
    } finally {
      connection.release()
    }
  }
  return {
    root: {},
    plugin: (options) =>
      sqlOutbox({
        connect: () => ({
          run: async (text, values) => (await pool.query(text, [...values])).rows,
          runIn: async (tx: PgTx, text, values) => {
            if (tx.over) throw new Error('the transaction is over')
            return (await tx.connection.query(text, [...values])).rows
          },
          transaction,
        }),
        ...options,
      }),
    begin: transaction,
    order: (tx: PgTx, sku) => tx.connection.query('insert into orders (sku) values ($1)', [sku]),
    raw: (tx: PgTx, text) => tx.connection.query(text),
    close: () => pool.end(),
  }
}

export const clientOf = (name: ClientName, url: string, max?: number): Client =>
  ({ kysely: kyselyClient, prisma: prismaClient, pg: pgClient })[name](url, max)
