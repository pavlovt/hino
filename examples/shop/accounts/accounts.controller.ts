import { Controller, Get, HttpCode, type Input, inject, Post, Public } from 'hinojs'
import { RateLimit } from 'hinojs/rate-limit'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller } from '../access.js'
import { AccountService } from './accounts.service.js'

const Account = z.object({ id: z.uuid(), email: z.string(), role: z.enum(['customer', 'admin']) })
const email = z.string().trim().toLowerCase().pipe(z.email().max(254))

const register = {
  // No `role` here: a body that has one is not an admin. The upper limit is for the hash.
  body: z.object({ email, password: z.string().min(12).max(200) }),
  response: Account,
}
const signIn = {
  body: z.object({ email, password: z.string().max(200) }),
  response: z.object({ token: z.string() }),
}
const me = { response: Account }

@Controller()
export class AccountController {
  private accounts = inject(AccountService)

  @Public()
  @Post('accounts', register)
  @RateLimit({ name: 'register', limit: 10, window: 3_600_000, key: 'address' })
  register({ body }: Input<typeof register>): Promise<z.infer<typeof Account>> {
    return this.accounts.register(body.email, body.password)
  }

  // By address, and not by caller: whoever guesses passwords is nobody yet.
  @Public()
  @Post('sign-in', signIn)
  @HttpCode(200)
  @RateLimit({ name: 'sign-in', limit: 10, window: 60_000, key: 'address' })
  async signIn({ body }: Input<typeof signIn>) {
    return { token: await this.accounts.signIn(body.email, body.password) }
  }

  @Get('me', me)
  me(_input: Input<typeof me>, c: Context): Promise<z.infer<typeof Account>> {
    return this.accounts.getById(Caller.get(c).sub)
  }
}
