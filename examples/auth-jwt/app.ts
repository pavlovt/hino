/**
 * Sign-in with JSON Web Tokens: Hono's `jwt()` middleware reads the token, a guard decides.
 *
 * Guides: docs/guards.md, docs/controllers.md (middleware)
 *
 * Not like Nest: no Passport, no `JwtModule`, no `AuthGuard('jwt')`, no strategy classes.
 * Hono already verifies tokens (`hono/jwt`). Middleware alone is not enough, because
 * `@Public()`, `@Roles()`, `requireGuards` and the route table only know guards. So the
 * middleware stores the payload and a small guard requires it.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  createConfig,
  createContextKey,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  type Middleware,
  Post,
  Public,
  UnauthorizedException,
} from 'hino'
import type { Context, Next } from 'hono'
import { jwt, sign } from 'hono/jwt'
import { z } from 'zod'

export const Env = createConfig(z.object({ JWT_SECRET: z.string().min(16) }), { name: 'environment' })

interface Claims {
  sub: string
  role: 'admin' | 'member'
  exp: number
}

// `jwt()` stores the verified payload as the Hono variable `jwtPayload`. A key with that
// name reads it with a type.
export const Token = createContextKey<Claims>('jwtPayload')

// A class, so that the secret comes from the validated configuration and not from a global.
@Injectable()
export class ReadToken implements Middleware {
  private verify = jwt({ secret: inject(Env).JWT_SECRET, alg: 'HS256' })

  use(c: Context, next: Next) {
    // Without a token the request goes on, and the guard refuses it unless the route is
    // public. A token that is wrong or expired is refused here, by jwt().
    return c.req.header('authorization') ? this.verify(c, next) : next()
  }
}

export class SignedIn implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!Token.find(context.c)) {
      throw new UnauthorizedException('Sign in first', { headers: { 'www-authenticate': 'Bearer' } })
    }
    return true
  }
}

const login = { body: z.object({ email: z.email(), password: z.string() }) }

@Controller()
export class AccountController {
  private env = inject(Env)

  @Public()
  @Post('login', login)
  async login({ body }: Input<typeof login>) {
    // A real application checks a password hash here.
    if (body.password !== 'correct horse') throw new UnauthorizedException('Wrong email or password')
    const claims: Claims = { sub: body.email, role: 'member', exp: Math.floor(Date.now() / 1000) + 3600 }
    return { token: await sign({ ...claims }, this.env.JWT_SECRET, 'HS256') }
  }

  @Get('me')
  me(_input: Input, c: Context) {
    const { sub, role } = Token.get(c)
    return { email: sub, role }
  }
}

export const options = {
  controllers: [AccountController],
  middleware: [ReadToken],
  guards: [SignedIn],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)
