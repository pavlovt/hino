import {
  Controller,
  createApp,
  createToken,
  Get,
  HttpCode,
  type Input,
  inject,
  Post,
  Public,
  UnauthorizedException,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import type { Context } from 'hono'
import { z } from 'zod'

export interface Deps {
  users: Record<string, string>
  passwords: Record<string, string>
}
interface User {
  name: string
}
const Caller = callerKey<User>()
const Passwords = createToken<Map<string, string>>('Passwords')
const window = 60_000

const signIn = { body: z.object({ name: z.string(), password: z.string() }) }

@Controller()
class SiteController {
  private passwords = inject(Passwords)

  @Public()
  @Post('sign-in', signIn)
  @RateLimit({ limit: 5, window, key: 'address' })
  @HttpCode(200)
  signIn({ body }: Input<typeof signIn>) {
    if (this.passwords.get(body.name) !== body.password)
      throw new UnauthorizedException('Wrong name or password')
    return { ok: true }
  }
  @Get('notes')
  notes(_input: Input, c: Context) {
    return { of: Caller.get(c).name }
  }
  @Public()
  @Get('status')
  @RateLimit(false)
  status() {
    return { ok: true }
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [SiteController],
    providers: [{ provide: Passwords, useValue: new Map(Object.entries(deps.passwords)) }],
    trustProxy: 1,
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate(c) {
            const name = users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '')
            return name === undefined ? null : { name }
          },
        }),
      }),
      rateLimit({ limit: 10, window, key: (c) => Caller.find(c)?.name }),
    ],
    guards: [SignedIn],
  })
}
