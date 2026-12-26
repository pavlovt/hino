/**
 * Orders: the database, the outbox, a queue, a cache and a rate limit in one small API. A list
 * with filters and a cursor, an order with its lines in one query, an order that is placed in a
 * transaction with its job, and a product that is read from the cache.
 *
 * Guides: docs/repositories.md, docs/outbox.md, docs/cache.md, docs/rate-limiting.md. A larger
 * project with stock and payment: examples/shop.
 *
 * Not like Nest: no module, no `@InjectRepository(Order)` and no `CacheInterceptor`. A service
 * extends `Repository('orders')`, and the cache is called where the key is known.
 */
import { createSelectSchema } from 'drizzle-orm/zod'
import {
  type AppOptions,
  BadRequestException,
  Controller,
  createApp,
  createConfig,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  type Provider,
  Public,
  UnauthorizedException,
} from 'hinojs'
import { callerKey, SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { Cache, cache, redisStore as cacheStore } from 'hinojs/cache'
import { databaseErrors } from 'hinojs/drizzle'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { Outbox, outbox } from 'hinojs/outbox'
import { Consume, createQueue, type QueueAdapter, queues } from 'hinojs/queue'
import { redisStore as limitStore, rateLimit } from 'hinojs/rate-limit'
import type { Context } from 'hono'
import type { Redis } from 'ioredis'
import { z } from 'zod'
import { Database, Repository } from './database.js'
import { orderLines, orders, outboxMessages, products } from './schema.js'

export const AuthEnv = createConfig(z.object({ JWT_SECRET: z.string().min(32) }), { name: 'environment' })

interface Claims {
  sub: string // the id of the customer
  exp: number
}
export const Caller = callerKey<Claims>()
// From the signed token, never from the request.
const customerOf = (c: Context) => Number(Caller.get(c).sub)

export const ConfirmOrder = createQueue('confirm-order', z.object({ orderId: z.number() }), { attempts: 5 })

const Order = createSelectSchema(orders)
const Product = createSelectSchema(products)
const byId = z.object({ id: z.coerce.number().int().positive().max(2_147_483_647) })

const showProduct = { params: byId, response: Product }
const listOrders = {
  query: pageQuery({ default: 20, max: 100 }).extend({
    status: Order.shape.status.optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
  }),
  response: pageOf(Order),
}
const showOrder = {
  params: byId,
  response: Order.extend({
    customer: z.object({ name: z.string(), email: z.string() }),
    lines: z.array(
      createSelectSchema(orderLines)
        .omit({ orderId: true })
        .extend({ product: Product.pick({ sku: true, name: true }) }),
    ),
  }),
}
const placeOrder = {
  body: z.object({
    lines: z
      .array(
        z.object({ productId: z.number().int().positive(), quantity: z.number().int().min(1).max(1000) }),
      )
      .min(1)
      .max(50)
      .refine((lines) => new Set(lines.map((line) => line.productId)).size === lines.length, {
        error: 'A product may be in an order once',
      }),
  }),
  response: Order,
}

type ListQuery = Input<typeof listOrders>['query']
type NewLine = Input<typeof placeOrder>['body']['lines'][number]

@Injectable()
export class ProductService extends Repository('products') {
  private cache = inject(Cache)

  // `getById` throws for a product that is not there, and then nothing is kept. A changed price
  // shows after a minute at the latest; an order reads the price from the table.
  show(id: number) {
    return this.cache.getOrSet(`product:${id}`, () => this.getById(id), { ttl: 60_000 })
  }
}

@Injectable()
export class OrderService extends Repository('orders') {
  private products = inject(ProductService)
  private outbox = inject(Outbox)

  list(customerId: number, { status, since, until, ...page }: ListQuery) {
    return this.paginate({
      ...page,
      // A filter that was not asked for is left out: `undefined` in a `where` throws.
      where: {
        customerId,
        ...(status && { status }),
        ...((since || until) && { createdAt: { ...(since && { gte: since }), ...(until && { lt: until }) } }),
      },
      orderBy: 'createdAt',
      direction: 'desc',
    })
  }

  // The customer is in the `where`, so the order of somebody else is a 404.
  show(customerId: number, id: number) {
    return this.findOrThrow({
      where: { id, customerId },
      with: {
        customer: { columns: { name: true, email: true } },
        lines: {
          columns: { orderId: false },
          orderBy: { productId: 'asc' },
          with: { product: { columns: { sku: true, name: true } } },
        },
      },
    })
  }

  place(customerId: number, lines: NewLine[]) {
    return this.transaction(async () => {
      const found = await this.products.findMany({
        where: { id: { in: lines.map((line) => line.productId) } },
      })
      const prices = new Map(found.map(({ id, price }) => [id, price]))
      const priced = lines.map((line) => {
        const price = prices.get(line.productId)
        if (price === undefined) throw new BadRequestException(`There is no product ${line.productId}`)
        return { ...line, price }
      })
      const total = priced.reduce((sum, { price, quantity }) => sum + price * quantity, 0)
      const order = await this.insert({ customerId, total })
      await this.db.insert(orderLines).values(priced.map((line) => ({ ...line, orderId: order.id })))
      // A row in the same transaction: the job is there with the order, or not at all.
      await this.outbox.add(ConfirmOrder, { orderId: order.id })
      return order
    })
  }

  // In a real shop this is where the warehouse or the mail is told. A job can come twice, and the
  // second time there is no placed order to change.
  @Consume(ConfirmOrder, { concurrency: 5 })
  confirm({ orderId }: { orderId: number }) {
    return this.updateMany({ id: orderId, status: 'placed' }, { status: 'confirmed' })
  }
}

@Controller('products')
export class ProductController {
  private products = inject(ProductService)

  @Public()
  @Get(':id', showProduct)
  show({ params }: Input<typeof showProduct>) {
    return this.products.show(params.id)
  }
}

@Controller('orders')
export class OrderController {
  private orders = inject(OrderService)

  @Get('', listOrders)
  list({ query }: Input<typeof listOrders>, c: Context) {
    return this.orders.list(customerOf(c), query)
  }

  @Get(':id', showOrder)
  show({ params }: Input<typeof showOrder>, c: Context) {
    return this.orders.show(customerOf(c), params.id)
  }

  @Post('', placeOrder)
  place({ body }: Input<typeof placeOrder>, c: Context) {
    return this.orders.place(customerOf(c), body.lines)
  }
}

/** What differs between a test, one process and several. Without Redis all of it is in memory. */
export interface Adapters {
  redis?: Redis | undefined
  queue?: QueueAdapter | undefined
  providers?: Provider[]
  /** Requests of one customer in a minute, or of one address on a public route. */
  limit?: number
  /** What the keys in Redis begin with. Two applications on one Redis need two. */
  prefix?: string
}

export const options = ({ redis, queue, providers = [], limit = 300, prefix = 'orders' }: Adapters = {}) =>
  ({
    controllers: [ProductController, OrderController],
    providers,
    plugins: [
      // The first plugin stops last: the others still need the connection when they stop.
      { name: 'redis', stop: async () => void (await redis?.quit()) },
      jwtAuth<Claims>({ secret: () => inject(AuthEnv).JWT_SECRET, alg: 'HS256' }),
      rateLimit({
        limit,
        window: 60_000,
        key: (c) => Caller.find(c)?.sub,
        ...(redis && { store: limitStore(redis, { prefix: `${prefix}:rate-limit:` }) }),
      }),
      cache(redis ? { store: cacheStore(redis, { prefix: `${prefix}:cache:` }) } : {}),
      queues(queue ? { adapter: queue } : {}),
      outbox({ database: Database, table: outboxMessages }),
    ],
    guards: [SignedIn],
    requireGuards: true,
    health: true,
    mapError: databaseErrors({
      // A token of a customer who was deleted since.
      orders_customer_id_customers_id_fkey: () => new UnauthorizedException('No such customer'),
    }),
  }) satisfies AppOptions

export const buildApp = (adapters?: Adapters) => createApp(options(adapters))
