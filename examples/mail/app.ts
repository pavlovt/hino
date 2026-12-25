/**
 * Mail sent through a queue: a service that sends a welcome mail, and a test that reads it.
 *
 * Run it with `tsx examples/mail/main.ts` against Mailpit on your machine
 * (`docker run -p 1025:1025 -p 8025:8025 axllent/mailpit`).
 */
import { Controller, createApp, Injectable, type Input, inject, Post } from 'hinojs'
import { Mailer, type MailTransport, mail } from 'hinojs/mail'
import { queues } from 'hinojs/queue'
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
}

const SignUp = { body: z.object({ email: z.email() }) }

@Controller('/accounts')
export class Accounts {
  private welcome = inject(Welcome)

  @Post('/', SignUp)
  async create({ body }: Input<typeof SignUp>) {
    await this.welcome.send(body.email)
    return { created: true }
  }
}

export function build(transport: MailTransport) {
  return createApp({
    controllers: [Accounts],
    plugins: [queues(), mail({ transport, from: { name: 'Shop', address: 'no-reply@shop.example' } })],
  })
}
