import { Controller, Get, type Input, inject, Post, Public, Render, UnauthorizedException } from 'hinojs'
import { RateLimit } from 'hinojs/rate-limit'
import type { Context } from 'hono'
import { z } from 'zod'
import { Caller, Permission } from '../access.js'
import { Env } from '../config.js'
import { messages } from '../messages.js'
import { AccountService } from './accounts.service.js'
import { giveCookie, takeCookie } from './authenticator.js'
import { DAYS, SessionService } from './sessions.service.js'

const signIn = {
  body: z.object({ email: z.string().trim().toLowerCase().pipe(z.email()), password: z.string().max(200) }),
}

@Controller()
export class AccountPages {
  private sessions = inject(SessionService)
  private accounts = inject(AccountService)
  private env = inject(Env)

  @Public()
  @Get('sign-in')
  @Render('sign-in')
  form() {}

  // A 401 of any page is the view `sign-in`: see `errorViews` in app.ts. So is this one.
  @Public()
  @Post('sign-in', signIn)
  @Render('sign-in')
  @RateLimit({ name: 'sign-in', limit: 10, window: 60_000, key: 'address' })
  async signIn({ body }: Input<typeof signIn>, c: Context) {
    const { t, language } = messages.current()
    const userId = await this.sessions.check(body.email, body.password)
    if (!userId) throw new UnauthorizedException(t('sign-in.wrong'))
    await this.accounts.update(userId, { language })
    giveCookie(c, await this.sessions.start(userId, 'browser'), this.env.ORIGIN.startsWith('https:'))
    return c.redirect('/', 303)
  }

  @Post('sign-out')
  async signOut(_input: Input, c: Context) {
    const { sessionId } = Caller.get(c)
    await this.sessions.end(sessionId)
    takeCookie(c)
    return c.redirect('/sign-in', 303)
  }

  // The answer is the page, and no redirect: the token is on it, this once, and in no URL.
  @Permission('token', 'manage')
  @Post('agent-tokens')
  @Render('token')
  async newToken(_input: Input, c: Context) {
    return { token: await this.sessions.start(Caller.get(c).id, 'agent'), days: DAYS.agent }
  }

  @Permission('token', 'manage')
  @Post('agent-tokens/revoke')
  async revoke(_input: Input, c: Context) {
    await this.sessions.endAgents(Caller.get(c).id)
    return c.redirect('/', 303)
  }
}
