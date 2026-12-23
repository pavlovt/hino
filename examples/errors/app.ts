/**
 * Errors: exceptions become RFC 9457 problem documents, and `mapError` turns the errors of
 * your own services into HTTP errors in one place.
 *
 * Guide: docs/errors.md
 *
 * Not like Nest: no exception filters, no `@Catch()`, no `@UseFilters()`. The exception
 * classes have Nest's names, but the body is `application/problem+json`, not
 * `{ statusCode, message, error }`.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  UnprocessableEntityException,
} from 'hinojs'
import { z } from 'zod'

// Services throw errors that say what went wrong in their own terms. They know no HTTP.
export class AccountNotFound extends Error {
  constructor(readonly id: number) {
    super(`No account with id ${id}`)
  }
}

export class InsufficientFunds extends Error {
  constructor(readonly missing: number) {
    super('Not enough money')
  }
}

@Injectable()
export class Accounts {
  private balances = new Map<number, number>([[1, 100]])

  balance(id: number) {
    const balance = this.balances.get(id)
    if (balance === undefined) throw new AccountNotFound(id)
    return balance
  }

  withdraw(id: number, amount: number) {
    const balance = this.balance(id)
    if (amount > balance) throw new InsufficientFunds(amount - balance)
    this.balances.set(id, balance - amount)
    return balance - amount
  }
}

const withdraw = {
  params: z.object({ id: z.coerce.number() }),
  body: z.object({ amount: z.number().positive() }),
}

@Controller('accounts')
export class AccountController {
  private accounts = inject(Accounts)

  @Post(':id/withdrawals', withdraw)
  withdraw({ params, body }: Input<typeof withdraw>) {
    return { balance: this.accounts.withdraw(params.id, body.amount) }
  }

  // A handler can also throw an HTTP exception itself.
  @Get('closed')
  closed() {
    throw new NotFoundException('That account was closed')
  }

  // Anything else is a 500. Its message is logged and never sent.
  @Get('broken')
  broken() {
    throw new Error('connection string: postgres://admin:hunter2@db')
  }
}

export const options = {
  controllers: [AccountController],
  // Called for every error that is not already an HTTP exception. Return nothing for a 500.
  mapError(error) {
    if (error instanceof AccountNotFound) return new NotFoundException(error.message)
    if (error instanceof InsufficientFunds) {
      // An object adds fields to the problem document; `type` names the kind of problem.
      return new UnprocessableEntityException(
        { detail: error.message, missing: error.missing },
        { type: 'https://example.com/problems/insufficient-funds' },
      )
    }
    return undefined
  },
} satisfies AppOptions

export const buildApp = () => createApp(options)
