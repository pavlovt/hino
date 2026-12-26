/**
 * Testing: routes called without a server with createTestApp(), with fakes for a service, for
 * a value behind a token and for the configuration.
 *
 * Guide: docs/testing.md
 *
 * Not like Nest: no `Test.createTestingModule({ ... }).overrideProvider(X).useValue(y).compile()`
 * and no supertest. `createTestApp({ overrides })` builds the app with replacements, and
 * `app.request()` sends a request to it without a server.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  createConfig,
  createToken,
  Injectable,
  type Input,
  inject,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Post,
} from 'hinojs'
import { z } from 'zod'

export const Env = createConfig(z.object({ INVITE_FROM: z.email() }), { name: 'environment' })

// A value that changes: a test wants to fix it.
export const NOW = createToken<() => Date>('NOW', { factory: () => () => new Date() })

// Talks to the outside world: a test must never run the real one.
@Injectable()
export class Mailer {
  async send(_from: string, _to: string, _text: string): Promise<void> {
    throw new Error('This would send a real email')
  }
}

@Injectable()
export class InviteService {
  private mailer = inject(Mailer)
  private env = inject(Env)
  private now = inject(NOW)

  async invite(email: string) {
    const expires = new Date(this.now().getTime() + 24 * 60 * 60 * 1000)
    await this.mailer.send(
      this.env.INVITE_FROM,
      email,
      `Your invitation is valid until ${expires.toISOString()}`,
    )
    return { email, expires: expires.toISOString() }
  }
}

export const RATES = createToken<Map<string, number>>('RATES')

/** A service that is ready only after its hook has run, and that has something to close. */
@Injectable()
export class PriceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private rates = inject(RATES)
  currencies: string[] = []

  onApplicationBootstrap() {
    this.currencies = [...this.rates.keys()].sort()
  }

  onApplicationShutdown() {
    this.currencies = []
  }
}

const invite = { body: z.object({ email: z.email() }) }

@Controller('invites')
export class InviteController {
  private invites = inject(InviteService)

  @Post('', invite)
  create({ body }: Input<typeof invite>) {
    return this.invites.invite(body.email)
  }
}

export const options = { controllers: [InviteController] } satisfies AppOptions

export const buildApp = () => createApp(options)
