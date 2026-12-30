import { PrismaPg } from '@prisma/adapter-pg'
import { Kysely, PostgresDialect } from 'kysely'
import { Pool } from 'pg'
import { PrismaClient } from '../../examples/prisma/generated/client.js'
import type { OutboxClient } from '../../src/outbox/connection.js'
import { kyselyOutbox } from '../../src/outbox/kysely.js'
import { prismaOutbox } from '../../src/outbox/prisma.js'

export const url = process.env.POSTGRES_URL!
export interface Client {
  name: string
  client: OutboxClient<any>
  begin(work: (tx: any) => Promise<any>, options?: any): Promise<any>
  order(tx: any, sku: string): Promise<unknown>
  raw(tx: any, text: string): Promise<unknown>
  root: any
  close(): Promise<void>
}
export const clients: Record<string, (max?: number) => Client> = {
  kysely(max = 10) {
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max }) }) })
    const client = kyselyOutbox(() => db)
    const { runIn } = client(undefined as never)
    return {
      name: 'kysely',
      client,
      root: db,
      begin: (work) => db.transaction().execute(work),
      order: (tx, sku) => tx.insertInto('orders').values({ sku }).execute(),
      raw: (tx, text) => runIn(tx, text, []),
      close: () => db.destroy(),
    }
  },
  prisma(max = 10) {
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max }) })
    return {
      name: 'prisma',
      client: prismaOutbox(() => db),
      root: db,
      begin: (work, options) => db.$transaction(work, options),
      order: (tx, sku) => tx.$executeRaw`insert into orders (sku) values (${sku})`,
      raw: (tx, text) => tx.$queryRawUnsafe(text),
      close: () => db.$disconnect(),
    }
  },
}
