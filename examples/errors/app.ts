/**
 * Errors: exceptions become problem documents, mapError turns your own error classes into HTTP
 * errors, renderProblem changes their shape, and every built-in exception is listed.
 *
 * Guide: docs/errors.md
 *
 * `GET /errors/:status` throws the built-in exception of a status, to see what each one sends.
 *
 * Not like Nest: no exception filters, no `@Catch()`, no `@UseFilters()`. The exception
 * classes have Nest's names, but the body is `application/problem+json`, not
 * `{ statusCode, message, error }`.
 */

import {
  type AppOptions,
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Controller,
  createApp,
  ForbiddenException,
  GatewayTimeoutException,
  Get,
  GoneException,
  type HttpException,
  Injectable,
  type Input,
  InternalServerErrorException,
  inject,
  MethodNotAllowedException,
  NotAcceptableException,
  NotFoundException,
  NotImplementedException,
  PayloadTooLargeException,
  Post,
  Public,
  RequestTimeoutException,
  ServiceUnavailableException,
  TooManyRequestsException,
  UnauthorizedException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  ValidationException,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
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

@Injectable()
export class Accounts {
  private accounts = new Map([[1, { owner: 'ada', balance: 100 }]])

  // An account of somebody else is not found, the same as one that does not exist.
  private own(id: number, owner: string) {
    const account = this.accounts.get(id)
    if (account?.owner !== owner) throw new AccountNotFound(id)
    return account
  }

  withdraw(id: number, owner: string, amount: number) {
    const account = this.own(id, owner)
    if (amount > account.balance) throw new InsufficientFunds(amount - account.balance)
    account.balance -= amount
    return account.balance
  }
}

const withdraw = {
  params: z.object({ id: z.coerce.number() }),
  body: z.object({ amount: z.number().positive() }),
}

// Every built-in exception, by its status. All take a detail and `{ headers, type, cause }`.
export const exceptions = new Map<number, new (detail?: string) => HttpException>([
  [400, BadRequestException],
  [401, UnauthorizedException],
  [403, ForbiddenException],
  [404, NotFoundException],
  [405, MethodNotAllowedException],
  [406, NotAcceptableException],
  [408, RequestTimeoutException],
  [409, ConflictException],
  [410, GoneException],
  [413, PayloadTooLargeException],
  [415, UnsupportedMediaTypeException],
  [422, UnprocessableEntityException],
  [429, TooManyRequestsException],
  [500, InternalServerErrorException],
  [501, NotImplementedException],
  [502, BadGatewayException],
  [503, ServiceUnavailableException],
  [504, GatewayTimeoutException],
])

const byStatus = { params: z.object({ status: z.coerce.number() }) }

@Controller('errors')
@Public()
export class ErrorCatalogueController {
  // What a `body` schema throws, for a check of your own that is not one field's.
  @Get('validation')
  validation() {
    throw new ValidationException([{ in: 'body', path: 'from', message: 'The same account as "to"' }])
  }

  @Get(':status', byStatus)
  raise({ params }: Input<typeof byStatus>) {
    const Exception = exceptions.get(params.status)
    if (!Exception) throw new NotFoundException('No exception has that status')
    throw new Exception('Thrown on purpose')
  }
}

@Controller('accounts')
export class AccountController {
  private accounts = inject(Accounts)

  @Post(':id/withdrawals', withdraw)
  withdraw({ params, body }: Input<typeof withdraw>, c: Context) {
    return { balance: this.accounts.withdraw(params.id, Caller.get(c), body.amount) }
  }

  // A handler can also throw an HTTP exception itself.
  @Public()
  @Get('closed')
  closed() {
    throw new NotFoundException('That account was closed')
  }

  // Anything else is a 500. Its message is logged and never sent.
  @Public()
  @Get('broken')
  broken() {
    throw new Error('connection string: postgres://admin:hunter2@db')
  }
}

export const options = {
  controllers: [AccountController, ErrorCatalogueController],
  plugins: [signIn()],
  guards: [SignedIn],
  requireGuards: true,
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
  // How a problem is written. Here: one line of text for a client that asks for it; returning
  // nothing keeps the problem document.
  renderProblem(problem, c) {
    if (c.req.header('accept') !== 'text/plain') return undefined
    return c.text(`${problem.status} ${problem.detail}`, problem.status as 400)
  },
} satisfies AppOptions

export const buildApp = () => createApp(options)
