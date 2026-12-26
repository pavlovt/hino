import { Controller, createApp, createToken, Get, HttpException, type Input, inject, Post } from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { Idempotent, idempotency, releaseIdempotencyKey } from 'hinojs/idempotency'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  id: string
}
export interface Deps {
  users: Record<string, string>
  charge(payment: { user: string; amount: number }): Promise<string>
}
const Bank = createToken<Deps>('Bank')
const Caller = callerKey<User>()

const Payment = z.object({ id: z.number(), amount: z.number(), reference: z.string() })
const pay = { body: z.object({ amount: z.number().positive() }), response: Payment }

@Controller('payments')
class PaymentController {
  private bank = inject(Bank)
  private payments: (z.infer<typeof Payment> & { user: string })[] = []

  @Post('', pay)
  @Idempotent()
  async pay({ body: { amount } }: Input<typeof pay>, c: Context) {
    const user = Caller.get(c).id
    let reference: string
    try {
      reference = await this.bank.charge({ user, amount })
    } catch (error) {
      if (!(error instanceof Error && error.message === 'declined')) throw error
      // No money was taken, so the client may try with the same key.
      releaseIdempotencyKey(c)
      throw new HttpException('The card was declined', 402)
    }
    const payment = { id: this.payments.length + 1, amount, reference, user }
    this.payments.push(payment)
    return payment
  }
  @Get('', { response: z.array(Payment) })
  list(_input: Input, c: Context) {
    return this.payments.filter(({ user }) => user === Caller.get(c).id)
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [PaymentController],
    providers: [{ provide: Bank, useValue: deps }],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate(c) {
            const id = users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '')
            return id === undefined ? null : { id }
          },
        }),
      }),
      idempotency({ caller: (c) => Caller.find(c)?.id }),
    ],
    guards: [SignedIn],
  })
}
