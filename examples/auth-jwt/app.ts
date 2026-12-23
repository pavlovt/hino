/**
 * Sign-in with JSON Web Tokens: `jwtAuth()` of `hinojs/auth/jwt` reads the token, and the
 * guards `SignedIn` and `RolesGuard` of `hinojs/auth` decide.
 *
 * Guides: docs/auth.md, docs/guards.md
 *
 * Not like Nest: no Passport, no `JwtModule`, no `AuthGuard('jwt')`, no strategy classes.
 * The token is checked with Hono's own `verify()`, when a guard asks and not in middleware,
 * so a public route costs nothing. The login route signs the token with Hono's `sign()`:
 * Hino issues no tokens and stores no users.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  createConfig,
  Get,
  type Input,
  inject,
  Post,
  Public,
  Roles,
  UnauthorizedException,
} from 'hinojs'
import { callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { z } from 'zod'

export const Env = createConfig(z.object({ JWT_SECRET: z.string().min(16) }), { name: 'environment' })

interface Claims {
  sub: string
  role: 'admin' | 'member'
  exp: number
}

// What a handler reads the caller with. The caller is the token's payload.
export const Caller = callerKey<Claims>()

const login = { body: z.object({ email: z.email(), password: z.string() }) }

@Controller()
export class AccountController {
  private env = inject(Env)

  @Public()
  @Post('login', login)
  async login({ body }: Input<typeof login>) {
    // A real application checks a password hash here, and takes the role from its users.
    if (body.password !== 'correct horse') throw new UnauthorizedException('Wrong email or password')
    const role = body.email.startsWith('admin@') ? 'admin' : 'member'
    const claims: Claims = { sub: body.email, role, exp: Math.floor(Date.now() / 1000) + 3600 }
    return { token: await sign({ ...claims }, this.env.JWT_SECRET, 'HS256') }
  }

  @Get('me')
  me(_input: Input, c: Context) {
    const { sub, role } = Caller.get(c)
    return { email: sub, role }
  }

  @Roles('admin')
  @Get('audit')
  audit() {
    return { entries: [] }
  }
}

export const options = {
  controllers: [AccountController],
  plugins: [
    jwtAuth<Claims>({
      // A function, so that the secret comes from the checked configuration and not from a global.
      secret: () => inject(Env).JWT_SECRET,
      alg: 'HS256',
      // Which roles a caller has. RolesGuard compares them with @Roles().
      roles: (claims) => [claims.role],
    }),
  ],
  // For every route that is not @Public(), in this order.
  guards: [SignedIn, RolesGuard],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)
