/**
 * Locks: let one caller at a time do a slow piece of work over all instances, tell a held,
 * lost or unavailable lock apart, and pay an order once by a rule of the data.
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
  NotFoundException,
  Post,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { LockHeldError, LockLostError, type LockStore, Locks, LockUnavailableError, locks } from 'hinojs/lock'
import type { Context } from 'hono'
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

  /**
   * For a timer that every instance has: what another does is not an error. The errors of a
   * lock say whether the work ran, which is what decides whether to try again.
   */
  async nightly(month: string): Promise<'built' | 'skipped' | 'check'> {
    try {
      await this.build(month)
      return 'built'
    } catch (error) {
      // Another has the lock, or the store did not answer: the work did not run.
      if (error instanceof LockHeldError || error instanceof LockUnavailableError) return 'skipped'
      // Lost while it ran: it ran, perhaps beside another, so somebody should look.
      if (error instanceof LockLostError) return 'check'
      throw error
    }
  }

  protected async buildPage(_month: string, _page: number) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

// In place of a real sign-in, which the examples auth-jwt and better-auth have: a token names
// the user. Every record below has an owner, and is looked up together with the caller.
const tokens = new Map([
  ['token-of-ada', 'ada'],
  ['token-of-bob', 'bob'],
])
export const Caller = callerKey<string>()
const signIn = () =>
  auth<string>({
    authenticator: () => ({
      challenge: 'Bearer',
      authenticate: (c) => tokens.get(c.req.header('authorization')?.replace(/^Bearer /, '') ?? ''),
    }),
  })

/** Stands for a table: `UPDATE orders SET paid = true WHERE id = $1 AND NOT paid`. */
@Injectable()
export class Orders {
  private paid = new Set<string>()
  private owners = new Map([['7', 'ada']])

  ownedBy = (id: string, user: string) => this.owners.get(id) === user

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

  /**
   * Waits for its turn, as long as the client waits: `signal` ends the wait and not the payment.
   * The lock saves work; that an order is paid once, the data says.
   */
  pay(orderId: string, user: string, signal?: AbortSignal) {
    if (!this.orders.ownedBy(orderId, user)) throw new NotFoundException('No such order')
    return this.locks.run(
      `order:${orderId}`,
      () => {
        if (!this.orders.markPaid(orderId)) throw new ConflictException('The order is paid')
        return { orderId, paid: true }
      },
      { wait: 2_000, ...(signal && { signal }) },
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
  pay({ params, signal }: Input, c: Context) {
    return this.payments.pay(params.id!, Caller.get(c), signal)
  }
}

/** Pass a store that the instances share. Leave it out for one process. */
export const options = (store?: LockStore) =>
  ({
    controllers: [ReportController, OrderController],
    plugins: [signIn(), locks(store ? { store } : {})],
    guards: [SignedIn],
    requireGuards: true,
  }) satisfies AppOptions

export const buildApp = (store?: LockStore) => createApp(options(store))
