/**
 * Idempotency keys: a payment that the client may send again when it got no answer. It is made
 * once, and the repeat gets the first answer. An error that has changed nothing frees the key.
 *
 * Guide: docs/idempotency.md
 *
 * Not like Nest: no interceptor that caches by header. `@Idempotent()` marks the route, and the
 * `idempotency()` plugin says whose key it is and where the answers are kept.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  createContextKey,
  type ExecutionContext,
  Get,
  HttpException,
  Injectable,
  type Input,
  inject,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from 'hinojs'
import { type IdempotencyStore, Idempotent, idempotency, releaseIdempotencyKey } from 'hinojs/idempotency'
import type { Context } from 'hono'
import { z } from 'zod'

const CurrentUser = createContextKey<string>('user')

/** Stands for a real check of a token: see the guards and auth-jwt examples. */
export class TokenGuard implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    const user = /^Bearer (\w+)-token$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!user) throw new UnauthorizedException('Sign in first')
    CurrentUser.set(c, user)
    return true
  }
}

const Payment = z.object({ id: z.number(), user: z.string(), amount: z.number() })
const createPayment = {
  body: z.object({ amount: z.number().positive() }),
  response: Payment,
}

@Injectable()
export class Bank {
  open = true
  readonly payments: z.infer<typeof Payment>[] = []

  async pay(user: string, amount: number) {
    if (amount > 1000) throw new HttpException('The card was declined', 402)
    const payment = { id: this.payments.length + 1, user, amount }
    this.payments.push(payment)
    return payment
  }
}

@Controller('payments')
export class PaymentController {
  private bank = inject(Bank)

  @Post('', createPayment)
  @Idempotent()
  create({ body }: Input<typeof createPayment>, c: Context) {
    if (!this.bank.open) {
      // Nothing was done, so the client may try again with the same key.
      releaseIdempotencyKey(c)
      throw new ServiceUnavailableException('The bank is closed')
    }
    return this.bank.pay(CurrentUser.get(c), body.amount)
  }

  @Get()
  list(_input: Input, c: Context) {
    return this.bank.payments.filter((payment) => payment.user === CurrentUser.get(c))
  }
}

/** Pass a store that the instances share. Leave it out for one process. */
export const options = (store?: IdempotencyStore) =>
  ({
    controllers: [PaymentController],
    guards: [TokenGuard],
    plugins: [
      idempotency({
        caller: (c) => CurrentUser.find(c),
        // How long an answer is kept for a retry, in milliseconds. A day is the default.
        keep: 24 * 60 * 60 * 1000,
        ...(store ? { store } : {}),
      }),
    ],
  }) satisfies AppOptions

export const buildApp = (store?: IdempotencyStore) => createApp(options(store))
