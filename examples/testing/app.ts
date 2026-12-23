/**
 * Testing: the test file next to this one is the example. This file is an ordinary small
 * app with the things a test wants to replace: a service that talks to the outside, a
 * value behind a token, and the configuration.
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
