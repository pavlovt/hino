import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import {
  Controller,
  createApp,
  createToken,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  type OnApplicationBootstrap,
  Post,
  UnprocessableEntityException,
} from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { Outbox, outbox, outboxTable } from 'hinojs/outbox'
import { Consume, createQueue, queues } from 'hinojs/queue'
import { z } from 'zod'

export interface Deps {
  ship(parcel: { order: number; sku: string }): Promise<void>
  approve(order: { email: string; sku: string }): Promise<boolean>
}
const World = createToken<Deps>('World')

const orders = pgTable('orders', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull(),
  sku: text().notNull(),
})
const parcels = pgTable('parcels', { orderId: integer('order_id').primaryKey() })
const messages = outboxTable('messages')
const relations = defineRelations({ orders, parcels, messages })
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client: new PGlite(), relations }))

const Parcels = createQueue('parcels', z.object({ order: z.number(), sku: z.string() }), {
  attempts: 5,
  backoff: 20,
})

@Injectable()
class Tables implements OnApplicationBootstrap {
  private database = inject(Database)

  async onApplicationBootstrap() {
    const { db } = this.database
    await db.execute(sql`
      create table orders (
        id integer primary key generated always as identity,
        email text not null,
        sku text not null
      )`)
    await db.execute(sql`create table parcels (order_id integer primary key references orders (id))`)
    await db.execute(sql`
      create table messages (
        id bigint primary key generated always as identity,
        message_id text not null,
        kind text not null,
        name text not null,
        payload text,
        options text not null,
        attempts integer not null default 0,
        tried boolean not null default false,
        created_at timestamptz not null default now(),
        due_at timestamptz not null default now()
      )`)
  }
}

const place = { body: z.object({ email: z.email(), sku: z.string().min(1) }) }

@Injectable()
class Orders extends Repository('orders') {
  private outbox = inject(Outbox)
  private world = inject(World)

  place(input: { email: string; sku: string }) {
    return this.transaction(async () => {
      const { id, sku } = await this.insert(input)
      await this.outbox.add(Parcels, { order: id, sku })
      if (!(await this.world.approve(input)))
        throw new UnprocessableEntityException('The order is not approved')
      return { id }
    })
  }
}

@Injectable()
class Warehouse extends Repository('parcels', { key: 'orderId' }) {
  private world = inject(World)

  // One at a time, so the same message is never handled twice at the same moment.
  @Consume(Parcels)
  async ship(parcel: { order: number; sku: string }) {
    if (await this.findById(parcel.order)) return
    await this.world.ship(parcel)
    await this.insert({ orderId: parcel.order })
  }
}

@Controller('orders')
class OrderController {
  private orders = inject(Orders)
  private warehouse = inject(Warehouse)

  @Post('', place)
  @HttpCode(202)
  place({ body }: Input<typeof place>) {
    return this.orders.place(body)
  }
  @Get()
  async list() {
    const shipped = new Set((await this.warehouse.findMany()).map(({ orderId }) => orderId))
    const all = await this.orders.findMany({ orderBy: { id: 'asc' } })
    return all.map(({ id, sku }) => ({ id, sku, shipped: shipped.has(id) }))
  }
}

export async function build({ ship, approve }: Deps) {
  return createApp({
    controllers: [OrderController],
    providers: [{ provide: World, useValue: { ship, approve } }, Tables],
    plugins: [queues(), outbox({ database: Database, table: messages })],
  })
}
