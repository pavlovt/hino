import { Controller, Get, HttpCode, type Input, inject, Post } from 'hinojs'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { Idempotent } from 'hinojs/idempotency'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller, Permission } from '../access.js'
import { byId, CURRENCY } from '../validation.js'
import { OrderAccess } from './order-access.js'
import { OrderService } from './orders.service.js'

const Item = z.object({
  productId: z.number(),
  name: z.string(),
  price: z.number(),
  quantity: z.number(),
})
const Summary = z.object({
  id: z.number(),
  status: z.enum(['pending', 'paid', 'cancelled']),
  total: z.number().describe('In cents'),
  currency: z.literal(CURRENCY),
  createdAt: z.iso.datetime(),
})
const Order = Summary.extend({ items: z.array(Item) })

const place = {
  // No price: a client that sends one is not asked. The numbers keep the total inside an integer.
  body: z.object({
    items: z
      .array(
        z.object({
          productId: byId.params.shape.id.pipe(z.number()),
          quantity: z.number().int().min(1).max(20),
        }),
      )
      .min(1)
      .max(50)
      .refine(
        (items) => new Set(items.map((item) => item.productId)).size === items.length,
        'Name each product once',
      ),
  }),
  response: Order,
}
const list = { query: pageQuery({ default: 20, max: 100 }), response: pageOf(Summary) }
const one = { ...byId, response: Order }

const dated = <T extends { createdAt: Date }>(order: T) => ({
  ...order,
  currency: CURRENCY as typeof CURRENCY,
  createdAt: order.createdAt.toISOString(),
})

@Controller('orders')
export class OrderController {
  private orders = inject(OrderService)
  private access = inject(OrderAccess)

  // Sent again after a lost answer, it is the same order and not a second one.
  @Permission('order', 'place')
  @Post('', place)
  @Idempotent()
  async place({ body }: Input<typeof place>, c: Context): Promise<z.infer<typeof Order>> {
    return dated(await this.orders.place(Caller.get(c).sub, body.items))
  }

  // The rule is in the query. To ask about each row would read everybody's.
  @Permission('order', 'read')
  @Get('', list)
  async list({ query }: Input<typeof list>, c: Context) {
    const page = await this.orders.paginate({
      ...query,
      where: { userId: Caller.get(c).sub },
      direction: 'desc',
    })
    return { ...page, items: page.items.map(dated) }
  }

  @Permission('order', 'read')
  @Get(':id', one)
  async show({ params }: Input<typeof one>, c: Context): Promise<z.infer<typeof Order>> {
    return dated(await this.access.find(c, params.id, 'read'))
  }

  @Permission('order', 'cancel')
  @Post(':id/cancel', one)
  @HttpCode(200)
  async cancel({ params }: Input<typeof one>, c: Context): Promise<z.infer<typeof Order>> {
    await this.access.find(c, params.id, 'cancel')
    return dated(await this.orders.cancel(params.id))
  }
}
