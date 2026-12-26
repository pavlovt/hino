// A socket whose handlers use PostgreSQL through Hyperdrive, in the Durable Object, for sockets.workers.ts.
import { defineRelations, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { integer, pgTable } from 'drizzle-orm/pg-core'
import { Controller, Get, inject, Logger } from 'hinojs'
import { Bindings, createWorker } from 'hinojs/cloudflare'
import { socketObject } from 'hinojs/cloudflare/objects'
import { defineDatabase } from 'hinojs/drizzle'
import { type Connection, type Handlers, Socket, sockets } from 'hinojs/ws'
import { z } from 'zod'

declare global {
  namespace Cloudflare {
    interface Env {
      HYPERDRIVE: { readonly connectionString: string }
      SOCKETS: { getByName(name: string): object }
    }
  }
}

const hits = pgTable('socket_hits', { id: integer().primaryKey(), count: integer().notNull() })
const relations = defineRelations({ hits })
/** How often a pool was made, in the Worker and in the object: they may share this module. */
let pools = 0
const { Database } = defineDatabase(relations, () => {
  pools++
  const url = new URL(inject(Bindings).HYPERDRIVE.connectionString)
  url.searchParams.set('application_name', 'hino-sockets')
  return drizzle(url.href, { relations })
})

const counting = {
  receive: { hit: z.undefined(), fail: z.undefined() },
  send: { count: z.object({ count: z.number(), pools: z.number() }) },
}

@Controller()
class HitController {
  private database = inject(Database)
  private logger = inject(Logger)

  @Get('hits')
  async hits() {
    const [row] = await this.database.db.select().from(hits)
    return { count: row!.count }
  }

  @Socket('hits/live', counting)
  async live(_input: unknown, socket: Connection<typeof counting>): Promise<Handlers<typeof counting>> {
    const add = async () => {
      const [row] = await this.database.db
        .update(hits)
        .set({ count: sql`${hits.count} + 1` })
        .returning()
      return row!.count
    }
    await add()
    socket.onClose(async () => {
      this.logger.info('Last hit', { count: await add() })
    })
    return {
      hit: async () => {
        const count = await this.database.transaction(add)
        await socket.send('count', { count, pools })
      },
      fail: async () => {
        await this.database.transaction(async () => {
          await add()
          throw new Error('No hit today')
        })
      },
    }
  }
}

const worker = createWorker(({ SOCKETS }) => ({
  controllers: [HitController],
  providers: [Database],
  plugins: [sockets({ rate: false })],
  socketObjects: SOCKETS,
}))
export default worker
export class HinoSockets extends socketObject(worker) {}
