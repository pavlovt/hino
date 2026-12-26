/**
 * Mail: send it through a queue or at once, over SMTP, handle a MailError, read it in a test,
 * and limit who may make the app send it.
 *
 * Guide: docs/mail.md
 *
 * Not like Nest: no `@nestjs-modules/mailer`. `mail()` is a plugin and `Mailer` is injected;
 * mails go through the queue, or at once with `sendNow()`.
 *
 * Run it with `tsx examples/mail/main.ts` against Mailpit on your machine
 * (`docker run -p 1025:1025 -p 8025:8025 axllent/mailpit`).
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Injectable,
  type Input,
  inject,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from 'hinojs'
import { MailError, Mailer, type MailTransport, mail } from 'hinojs/mail'
import { queues } from 'hinojs/queue'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import { z } from 'zod'

@Injectable()
export class Welcome {
  private mailer = inject(Mailer)

  send(email: string) {
    return this.mailer.send({
      to: email,
      subject: 'Welcome',
      text: 'Your account is ready.',
    })
  }

  // At once, so that the caller learns whether the server took it. A `MailError` names no
  // address and repeats nothing of what the server said.
  async confirm(email: string) {
    try {
      await this.mailer.sendNow({ to: email, subject: 'Confirm', text: 'It is you.' })
    } catch (error) {
      if (!(error instanceof MailError)) throw error
      if (error.permanent) throw new UnprocessableEntityException('The address was refused')
      throw new ServiceUnavailableException('Mail cannot be sent now', { cause: error })
    }
  }
}

const SignUp = { body: z.object({ email: z.email() }) }

// Anyone can call these and they send mail to any address they name: without a limit that is
// a tool for spam. Five an hour from one address. Behind a proxy, set `trustProxy`.
@Controller('/accounts')
@RateLimit({ limit: 5, window: 3_600_000, key: 'address' })
export class Accounts {
  private welcome = inject(Welcome)

  @Post('/', SignUp)
  async create({ body }: Input<typeof SignUp>) {
    await this.welcome.send(body.email)
    return { created: true }
  }

  @Post('/confirmation', SignUp)
  async confirm({ body }: Input<typeof SignUp>) {
    await this.welcome.confirm(body.email)
    return { sent: true }
  }
}

export const options = (transport: MailTransport) =>
  ({
    controllers: [Accounts],
    plugins: [
      rateLimit({ limit: 100, window: 60_000 }),
      queues(),
      mail({ transport, from: { name: 'Shop', address: 'no-reply@shop.example' } }),
    ],
  }) satisfies AppOptions

export const buildApp = (transport: MailTransport) => createApp(options(transport))
