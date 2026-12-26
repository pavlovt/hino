import {
  Controller,
  createApp,
  createConfig,
  createToken,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  Post,
  Public,
  UseGuards,
} from 'hinojs'
import { auth, SignedIn } from 'hinojs/auth'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { webhookSignature } from 'hinojs/webhooks'
import type { Context } from 'hono'
import { z } from 'zod'

export interface Deps {
  staff: string
  book(entry: { delivery: string; account: string; amount: number }): Promise<void>
}
const Books = createToken<Deps>('Books')
const Env = createConfig(z.object({ WEBHOOK_SECRET: z.string().startsWith('whsec_') }), {
  name: 'environment',
})

const Entry = z.object({ delivery: z.string(), account: z.string(), amount: z.number() })
const Payments = createQueue('payments', Entry, { attempts: 5, backoff: 10 })

@Injectable()
class Ledger {
  private books = inject(Books)
  private received = new Map<string, number>()
  /** Stands for a unique column of a database. */
  private booked = new Set<string>()

  // One at a time, so the same delivery is never booked twice at the same moment.
  @Consume(Payments)
  async book(entry: z.infer<typeof Entry>) {
    if (this.booked.has(entry.delivery)) return
    await this.books.book(entry)
    this.booked.add(entry.delivery)
    this.received.set(entry.account, this.of(entry.account) + entry.amount)
  }
  of(account: string) {
    return this.received.get(account) ?? 0
  }
}

const delivery = {
  body: z.object({
    type: z.literal('payment.received'),
    account: z.string().min(1),
    amount: z.number().positive(),
  }),
}
const one = { params: z.object({ account: z.string() }) }

@Controller()
class PaymentController {
  private queues = inject(Queues)
  private ledger = inject(Ledger)

  @Public()
  @Post('deliveries', delivery)
  @UseGuards(webhookSignature({ secret: () => inject(Env).WEBHOOK_SECRET }))
  @HttpCode(204)
  async receive({ body: { account, amount } }: Input<typeof delivery>, c: Context) {
    const id = c.req.header('webhook-id')!
    await this.queues.add(Payments, { delivery: id, account, amount }, { id })
  }
  @Get('accounts/:account', one)
  account({ params: { account } }: Input<typeof one>) {
    return { account, received: this.ledger.of(account) }
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [PaymentController],
    providers: [{ provide: Books, useValue: deps }],
    plugins: [
      queues(),
      auth<string>({
        authenticator: () => ({
          authenticate: (c) => (c.req.header('authorization') === `Bearer ${deps.staff}` ? 'staff' : null),
        }),
      }),
    ],
    guards: [SignedIn],
    requireGuards: true,
  })
}
