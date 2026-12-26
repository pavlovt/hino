/**
 * Rate limiting: a default limit for the whole app, a stricter one for signing in, none for
 * a status route, and signed-in callers counted by user and not by address.
 *
 * Guide: docs/rate-limiting.md
 *
 * Not like Nest: no `@nestjs/throttler`, no `ThrottlerGuard` and no `getTracker()`. The
 * `rateLimit()` plugin limits every route, `@RateLimit()` changes the limit of a controller
 * or a route, and `key` says whom to count. The window is in milliseconds.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  clientAddress,
  createApp,
  createContextKey,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  Public,
  type TrustProxy,
  UnauthorizedException,
} from 'hinojs'
import { RateLimit, type RateLimitStore, rateLimit } from 'hinojs/rate-limit'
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

const login = { body: z.object({ user: z.string(), password: z.string() }) }

/** For a person to look at after an attack. In memory and bounded here. */
@Injectable()
export class FailedLogins {
  readonly addresses: string[] = []

  add(address: string) {
    if (this.addresses.push(address) > 100) this.addresses.shift()
  }
}

@Controller('session')
export class SessionController {
  private failed = inject(FailedLogins)

  // Five attempts a minute from one address, whichever users they are for.
  @Post('', login)
  @Public()
  @RateLimit({ limit: 5, window: 60_000, key: 'address' })
  login({ body }: Input<typeof login>, c: Context) {
    if (body.password !== 'correct') {
      // The address of the client, past the proxies of `trustProxy`: never read the header
      // yourself. Nothing without a server, as in a test that does not say one.
      this.failed.add(clientAddress(c) ?? 'unknown')
      throw new UnauthorizedException('Wrong user or password')
    }
    return { token: `${body.user}-token` }
  }
}

@Controller('notes')
export class NoteController {
  // The app's limit, counted for the user that the guard found.
  @Get()
  list(_input: Input, c: Context) {
    return [`a note of ${CurrentUser.get(c)}`]
  }
}

@Controller('status')
@Public()
@RateLimit(false)
export class StatusController {
  @Get()
  get() {
    return { ok: true }
  }
}

/** What depends on where the app runs. Leave both out for one process with no proxy in front. */
export interface Deployment {
  store?: RateLimitStore
  trustProxy?: TrustProxy
}

export const options = ({ store, trustProxy }: Deployment = {}) =>
  ({
    controllers: [SessionController, NoteController, StatusController],
    guards: [TokenGuard],
    plugins: [
      rateLimit({
        limit: 100,
        window: 60_000,
        // Asked after the guards. On a public route there is no user, and the address is counted.
        key: (c) => CurrentUser.find(c),
        ...(store ? { store } : {}),
      }),
    ],
    ...(trustProxy === undefined ? {} : { trustProxy }),
  }) satisfies AppOptions

export const buildApp = (deployment?: Deployment) => createApp(options(deployment))
