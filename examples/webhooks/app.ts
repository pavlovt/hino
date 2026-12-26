/**
 * Webhooks received: a signature is checked over the bytes that were sent, the body is still
 * validated, and the work goes to a queue under the id of the delivery.
 *
 * Guide: docs/webhooks.md
 *
 * Not like Nest: no `rawBody: true` and no middleware per sender. `webhookSignature()` is a
 * guard, and the route keeps its `body` schema.
 */
import { createHash } from 'node:crypto'
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  createConfig,
  type ExecutionContext,
  HttpCode,
  Injectable,
  type Input,
  inject,
  keepRawBody,
  Post,
  Public,
  rawBody,
  UnauthorizedException,
  Use,
  UseGuards,
} from 'hinojs'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { webhookSignature } from 'hinojs/webhooks'
import type { Context } from 'hono'
import { z } from 'zod'

// Read at boot: an application without its secrets does not start.
export const Env = createConfig(
  z.object({ ORDERS_WEBHOOK_SECRET: z.string(), GITHUB_WEBHOOK_SECRET: z.string() }),
)

/** Stands for the login of the rest of the application: see the guards and auth-jwt examples. */
export class TokenGuard implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    if (c.req.header('authorization') === 'Bearer staff-token') return true
    throw new UnauthorizedException('Sign in first')
  }
}

export const Deliveries = createQueue('deliveries', z.object({ delivery: z.string(), what: z.string() }), {
  attempts: 3,
})

/** Does each delivery once. In a real application the set is a unique column in the database. */
@Injectable()
export class Worker {
  readonly done = new Map<string, string>()

  @Consume(Deliveries)
  async handle({ delivery, what }: { delivery: string; what: string }) {
    if (!this.done.has(delivery)) this.done.set(delivery, what)
  }
}

const orderPaid = { body: z.object({ type: z.literal('order.paid'), orderId: z.string() }) }
const push = { body: z.object({ ref: z.string() }) }

@Controller('webhooks')
export class WebhookController {
  private queues = inject(Queues)

  // A sender that follows Standard Webhooks. `@Public()` takes off the login, not the signature.
  @Public()
  @Post('orders', orderPaid)
  @UseGuards(
    webhookSignature({
      secret: () => inject(Env).ORDERS_WEBHOOK_SECRET,
      // How far the sender's time may be from ours, in milliseconds. Five minutes is the default.
      tolerance: 5 * 60 * 1000,
    }),
  )
  @HttpCode(204)
  async orders({ body }: Input<typeof orderPaid>, c: Context) {
    // The id is signed, so it can be trusted. The queue drops a second job with it while the
    // first waits or runs, and the consumer sees to what comes later.
    const delivery = c.req.header('webhook-id')!
    await this.queues.add(Deliveries, { delivery, what: body.orderId }, { id: delivery })
  }

  @Public()
  @Post('github', push)
  @UseGuards(webhookSignature({ secret: () => inject(Env).GITHUB_WEBHOOK_SECRET, scheme: 'github' }))
  @HttpCode(204)
  async github({ body }: Input<typeof push>, c: Context) {
    // GitHub does not sign the id of a delivery, nor a time: whoever has seen one request can
    // send it again with another id. What is signed is the body, so it is the key.
    const delivery = createHash('sha256')
      .update(await rawBody(c))
      .digest('hex')
    await this.queues.add(Deliveries, { delivery, what: body.ref }, { id: delivery })
  }
}

const note = { body: z.object({ text: z.string().max(1000) }) }

@Controller('imports')
export class ImportController {
  // A `body` schema reads the body before the handler. To see the bytes as they were sent, for a
  // checksum or a check of your own, keep them: a signature guard does that by itself.
  @Post('', note)
  @Use(keepRawBody)
  async add({ body }: Input<typeof note>, c: Context) {
    const checksum = createHash('sha256')
      .update(await rawBody(c))
      .digest('hex')
    return { length: body.text.length, checksum }
  }
}

export const options = () =>
  ({
    controllers: [WebhookController, ImportController],
    providers: [Worker],
    plugins: [queues()],
    guards: [TokenGuard],
  }) satisfies AppOptions

export const buildApp = () => createApp(options())
