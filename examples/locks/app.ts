/**
 * Locks: a report that is slow to build is built by one caller at a time, over all instances,
 * and an order is paid once by a rule of the data and not by the lock.
 *
 * Guide: docs/locks.md
 *
 * Not like Nest: no `redlock` module and no `acquire()` with a `release()` in a `finally`.
 * `locks.run(name, work)` takes the lock, extends it while the work runs, and gives it back.
 */
import {
  type AppOptions,
  ConflictException,
  Controller,
  createApp,
  Injectable,
  type Input,
  inject,
  Post,
} from 'hinojs'
import { type LockStore, Locks, locks } from 'hinojs/lock'
import { z } from 'zod'

@Injectable()
export class ReportService {
  private locks = inject(Locks)
  builds = 0

  /** Without `wait`: when another builds it, the caller gets a 409 at once. */
  build(month: string) {
    return this.locks.run(`report:${month}`, async ({ signal }) => {
      for (let page = 1; page <= 3; page++) {
        // The lock was lost, so another may be at it already: stop.
        signal.throwIfAborted()
        await this.buildPage(month, page)
      }
      this.builds++
      return { month, pages: 3 }
    })
  }

  protected async buildPage(_month: string, _page: number) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** Stands for a table: `UPDATE orders SET paid = true WHERE id = $1 AND NOT paid`. */
@Injectable()
export class Orders {
  private paid = new Set<string>()

  /** Whether this call is the one that paid it. */
  markPaid(id: string): boolean {
    if (this.paid.has(id)) return false
    this.paid.add(id)
    return true
  }
}

@Injectable()
export class PaymentService {
  private locks = inject(Locks)
  private orders = inject(Orders)

  /** Waits for its turn. The lock saves work; that an order is paid once, the data says. */
  pay(orderId: string) {
    return this.locks.run(
      `order:${orderId}`,
      () => {
        if (!this.orders.markPaid(orderId)) throw new ConflictException('The order is paid')
        return { orderId, paid: true }
      },
      { wait: 2_000 },
    )
  }
}

const ofMonth = { params: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }) }

@Controller('reports')
export class ReportController {
  private reports = inject(ReportService)

  @Post(':month', ofMonth)
  build({ params }: Input<typeof ofMonth>) {
    return this.reports.build(params.month)
  }
}

@Controller('orders')
export class OrderController {
  private payments = inject(PaymentService)

  @Post(':id/payment')
  pay({ params }: Input) {
    return this.payments.pay(params.id!)
  }
}

/** Pass a store that the instances share. Leave it out for one process. */
export const options = (store?: LockStore) =>
  ({
    controllers: [ReportController, OrderController],
    plugins: [locks(store ? { store } : {})],
  }) satisfies AppOptions

export const buildApp = (store?: LockStore) => createApp(options(store))
