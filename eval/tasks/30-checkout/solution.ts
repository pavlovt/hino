import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import {
  ConflictException,
  Controller,
  createApp,
  createToken,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  type OnApplicationBootstrap,
  Post,
  Public,
  Put,
  Roles,
} from 'hinojs'
import { auth, callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import { databaseErrors, defineDatabase } from 'hinojs/drizzle'
import { Idempotent, idempotency } from 'hinojs/idempotency'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  name: string
  staff: boolean
}
interface Notice {
  id: number
  customer: string
}
export interface Deps {
  users: Record<string, User>
  notify(order: Notice): Promise<void>
}
const Caller = callerKey<User>()
const Notify = createToken<Deps['notify']>('Notify')

const products = pgTable('products', {
  sku: text().primaryKey(),
  price: integer().notNull(),
  cost: integer().notNull(),
  stock: integer().notNull(),
})
const orders = pgTable('orders', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  customer: text().notNull(),
  sku: text().notNull(),
  quantity: integer().notNull(),
  total: integer().notNull(),
})
const relations = defineRelations({ products, orders })
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client: new PGlite(), relations }))

const Placed = createQueue('placed', z.object({ id: z.number(), customer: z.string() }), {
  attempts: 5,
  backoff: 20,
})

@Injectable()
class Tables implements OnApplicationBootstrap {
  private database = inject(Database)

  async onApplicationBootstrap() {
    await this.database.db.execute(sql`
      create table products (
        sku text primary key,
        price integer not null,
        cost integer not null,
        stock integer not null check (stock >= 0)
      )`)
    await this.database.db.execute(sql`
      create table orders (
        id integer primary key generated always as identity,
        customer text not null,
        sku text not null references products (sku),
        quantity integer not null,
        total integer not null
      )`)
  }
}

@Injectable()
class Products extends Repository('products', { key: 'sku' }) {
  sorted() {
    return this.findMany({ orderBy: { sku: 'asc' } })
  }
  save(sku: string, values: { price: number; cost: number; stock: number }) {
    return this.upsert({ sku, ...values }, { set: values })
  }
}

@Injectable()
class Orders extends Repository('orders') {
  private products = inject(Products)
  private queues = inject(Queues)
  private notify = inject(Notify)

  place(customer: string, { sku, quantity }: { sku: string; quantity: number }) {
    return this.transaction(async () => {
      // The row is locked, so the next order sees the stock that this one leaves.
      const product = await this.products.getById(sku, { lock: 'update' })
      if (product.stock < quantity) throw new ConflictException('There is not enough of it')
      await this.products.update(sku, { stock: product.stock - quantity })
      const order = await this.insert({ customer, sku, quantity, total: product.price * quantity })
      this.afterCommit(async () => void (await this.queues.add(Placed, { id: order.id, customer })))
      return order
    })
  }
  @Consume(Placed)
  async tell(notice: Notice) {
    await this.notify(notice)
  }
}

const amount = z.number().int().min(0)
const Order = z.object({ id: z.number(), sku: z.string(), quantity: z.number(), total: z.number() })
const list = { response: z.array(z.object({ sku: z.string(), price: z.number(), stock: z.number() })) }
const costs = { response: z.array(z.object({ sku: z.string(), cost: z.number() })) }
const save = {
  params: z.object({ sku: z.string() }),
  body: z.object({ price: amount, cost: amount, stock: amount }),
}
const place = { body: z.object({ sku: z.string(), quantity: z.number().int().positive() }), response: Order }
const one = { params: z.object({ id: z.coerce.number().int() }), response: Order }

@Controller('products')
class ProductController {
  private products = inject(Products)

  @Public()
  @Get('', list)
  list() {
    return this.products.sorted()
  }
  @Roles('staff')
  @Get('costs', costs)
  costs() {
    return this.products.sorted()
  }
  @Roles('staff')
  @Put(':sku', save)
  @HttpCode(204)
  async save({ params, body }: Input<typeof save>) {
    await this.products.save(params.sku, body)
  }
}

@Controller('orders')
class OrderController {
  private orders = inject(Orders)

  @Post('', place)
  @Idempotent()
  place({ body }: Input<typeof place>, c: Context) {
    return this.orders.place(Caller.get(c).name, body)
  }
  @Get('', { response: z.array(Order) })
  mine(_input: Input, c: Context) {
    return this.orders.findMany({ where: { customer: Caller.get(c).name }, orderBy: { id: 'asc' } })
  }
  @Get(':id', one)
  async get({ params }: Input<typeof one>, c: Context) {
    const caller = Caller.get(c)
    const order = await this.orders.findById(params.id)
    if (!order || (order.customer !== caller.name && !caller.staff))
      throw new NotFoundException('No such order')
    return order
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [ProductController, OrderController],
    providers: [Tables, { provide: Notify, useValue: deps.notify }],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '') ?? null,
        }),
        roles: (user) => (user.staff ? ['staff'] : []),
      }),
      idempotency({ caller: (c) => Caller.find(c)?.name }),
      queues(),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
    mapError: databaseErrors(),
  })
}
