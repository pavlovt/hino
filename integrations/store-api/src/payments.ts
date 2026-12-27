// The payments, and the faked provider. The ideas are those of `examples/shop`.
import {
  Injectable,
  inject,
  Logger,
  NotFoundException,
  type OnApplicationShutdown,
  UnprocessableEntityException,
} from 'hinojs'
import { Env } from './config.js'
import { Repository } from './database.js'
import { conflict } from './errors.js'
import { OrderEvents, Orders } from './order-rows.js'

export type Outcome = 'SUCCEEDED' | 'FAILED'

/** The provider has refused it at once. No payment was started. */
export class PaymentRefused extends UnprocessableEntityException {
  constructor() {
    super({ reason: 'PAYMENT_REFUSED', detail: 'The payment was refused' })
  }
}

export abstract class PaymentProvider {
  /**
   * Starts a payment, or throws `PaymentRefused`. How it ended is told later through `settled`. A real
   * provider would do that with a webhook.
   */
  abstract start(
    payment: { id: string; amount: number },
    token: string,
    settled: (outcome: Outcome) => Promise<void>,
  ): Promise<void>
}

/** `pays` is paid a moment later, `fails` starts and then fails, and every other token is refused at once. */
@Injectable()
export class FakePayments extends PaymentProvider implements OnApplicationShutdown {
  private env = inject(Env)
  private log = inject(Logger)
  private timers = new Set<NodeJS.Timeout>()
  private running = new Set<Promise<void>>()

  async start(_payment: { id: string }, token: string, settled: (outcome: Outcome) => Promise<void>) {
    if (token !== 'pays' && token !== 'fails') throw new PaymentRefused()
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      const work = settled(token === 'pays' ? 'SUCCEEDED' : 'FAILED')
        .catch((error: unknown) => this.log.error('The faked payment did not arrive', { error }))
        .finally(() => this.running.delete(work))
      this.running.add(work)
    }, this.env.PAYMENT_DELAY)
    timer.unref()
    this.timers.add(timer)
  }

  async onApplicationShutdown() {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    await Promise.all(this.running)
  }
}

/** A payment that is open for longer was started by a process that is gone, so nobody tells how it ended. */
const OPEN_FOR = 15 * 60_000

/** The row of an order is the one lock for all that happens to it: paying, cancelling, shipping. */
@Injectable()
export class PaymentService extends Repository('payments') {
  private orders = inject(Orders)
  private events = inject(OrderEvents)
  private provider = inject(PaymentProvider)
  private log = inject(Logger)

  /** Starts a payment for an order that is PENDING and has none under way. */
  async start(orderId: string, token: string) {
    const payment = await this.transaction(async () => {
      const order = await this.orders.getById(orderId, { lock: 'update' })
      if (order.status !== 'PENDING') throw conflict('WRONG_STATE', 'The order does not wait for a payment')
      await this.refuseOpen(orderId)
      return this.insert({ orderId, amount: order.total })
    })
    try {
      // After the transaction: a call over the network must not hold the lock.
      await this.provider.start(payment, token, (outcome) => this.settle(payment.id, outcome))
    } catch (error) {
      // Only when it is sure that nothing was started. After a timeout the provider may have the money.
      if (error instanceof PaymentRefused) await this.delete(payment.id)
      throw error
    }
    return payment
  }

  /** Throws while a payment of the order is under way. Call it with the lock of the order. */
  async refuseOpen(orderId: string) {
    const before = new Date(Date.now() - OPEN_FOR)
    await this.updateMany({ orderId, status: 'OPEN', createdAt: { lt: before } }, { status: 'FAILED' })
    if (await this.exists({ orderId, status: 'OPEN' })) {
      throw conflict('WRONG_STATE', 'A payment for the order is under way')
    }
  }

  /** What the provider says. It can come twice, late, and out of order. */
  settle(id: string, outcome: Outcome): Promise<void> {
    return this.transaction(async () => {
      const known = await this.findById(id)
      if (!known) throw new NotFoundException('No such payment')
      const { orderId } = known
      const order = await this.orders.getById(orderId, { lock: 'update' })
      // Read again, now that nobody else can change it.
      const { status } = await this.getById(id)
      if (status === 'SUCCEEDED' || status === outcome) return
      await this.update(id, { status: outcome })
      if (outcome === 'FAILED') return
      if (order.status === 'PENDING') {
        await this.orders.update(orderId, { status: 'PAID' })
        await this.events.insert({ orderId, status: 'PAID' })
      } else {
        this.log.error('Money for an order that waits for none: refund it', { paymentId: id, orderId })
      }
    })
  }
}
