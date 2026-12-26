import { HttpException, Injectable, inject, Logger } from 'hinojs'
import { Cron } from 'hinojs/schedule'
import { PaymentService } from '../payments/payments.service.js'
import { OrderService } from './orders.service.js'

const HOUR = 3_600_000

/**
 * An order holds its products from the moment it is placed. This gives back those that nobody paid
 * for. It needs no lock over the instances: `cancel()` locks each order, and a second time does nothing.
 */
@Injectable()
export class AbandonedOrders {
  private orders = inject(OrderService)
  private payments = inject(PaymentService)
  private log = inject(Logger)

  @Cron('*/5 * * * *')
  async cancel() {
    const limit = new Date(Date.now() - HOUR)
    await this.payments.endOld(limit)
    const abandoned = await this.orders.findMany({
      columns: { id: true },
      where: {
        status: 'pending',
        createdAt: { lt: limit },
        NOT: { payments: { status: 'open' } },
      },
      limit: 500,
    })
    for (const { id } of abandoned) {
      try {
        await this.orders.cancel(id)
      } catch (error) {
        // A 409: paid, or a payment has begun, since the query above.
        if (!(error instanceof HttpException)) throw error
      }
    }
    if (abandoned.length > 0) this.log.info('Abandoned orders cancelled', { count: abandoned.length })
  }
}
