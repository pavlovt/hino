import { Controller, HttpCode, type Input, inject, Post, Public, UseGuards } from 'hinojs'
import { Idempotent, releaseIdempotencyKey } from 'hinojs/idempotency'
import { RateLimit } from 'hinojs/rate-limit'
import { webhookSignature } from 'hinojs/webhooks'
import type { Context } from 'hono'
import { z } from 'zod'
import { Permission } from '../access.js'
import { Env } from '../config.js'
import { OrderAccess } from '../orders/order-access.js'
import { byId } from '../validation.js'
import { PaymentService } from './payments.service.js'

const pay = {
  ...byId,
  response: z.object({ id: z.uuid(), amount: z.number(), url: z.url().describe('Where the customer pays') }),
}
const news = z.object({
  type: z.enum(['payment.succeeded', 'payment.failed']),
  data: z.object({ paymentId: z.uuid(), amount: z.number().int(), currency: z.string() }),
})
// Providers send many more types, and send again what is not answered with a 2xx.
const isNews = (type: string) => news.shape.type.safeParse(type).success
const other = z.object({ type: z.string().refine((type) => !isNews(type), 'Has to have its `data`') })
const event = { body: z.union([news, other]) }

@Controller()
export class PaymentController {
  private payments = inject(PaymentService)
  private access = inject(OrderAccess)

  @Permission('order', 'pay')
  @Post('orders/:id/payments', pay)
  @Idempotent()
  async pay({ params }: Input<typeof pay>, c: Context) {
    try {
      await this.access.find(c, params.id, 'pay')
      return await this.payments.start(params.id)
    } catch (error) {
      // An error is not kept, since start() may run again at any point: see there. In a handler that
      // is not made so, a key that is given back is a payment made twice.
      releaseIdempotencyKey(c)
      throw error
    }
  }

  // @Public() takes off the guards that ask for a user. The signature stays.
  @Public()
  @Post('webhooks/payments', event)
  // A limit of its own: guests behind the same address must not use up the one of the provider.
  @RateLimit({ name: 'payment-events', limit: 3_000, window: 60_000, key: 'address' })
  @UseGuards(webhookSignature({ secret: () => inject(Env).PAYMENT_WEBHOOK_SECRET }))
  @HttpCode(204)
  async settled({ body }: Input<typeof event>) {
    if ('data' in body) await this.payments.settle(body)
  }
}
