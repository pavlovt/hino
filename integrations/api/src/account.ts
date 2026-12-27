import { Controller, Get, type Input, inject, Public } from 'hinojs'
import { Auth } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'
import { Session } from './session.js'

const Me = z.object({ user: z.object({ id: z.string(), name: z.string(), email: z.string() }).nullable() })
const me = { response: Me }

@Controller('me')
export class AccountController {
  private auth = inject(Auth)

  /** Who is signed in, or `null`. Public, because the pages ask before anybody has signed in. */
  @Public()
  @Get('', me)
  async me(_input: Input<typeof me>, c: Context): Promise<z.infer<typeof Me>> {
    const session = await this.auth.find(c, Session)
    return { user: session?.user ?? null }
  }
}
