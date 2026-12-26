import { Controller, createApp, HttpCode, HttpException, type Input, inject, Post } from 'hinojs'
import { Mailer, mail } from 'hinojs/mail'
import { queues } from 'hinojs/queue'
import { z } from 'zod'

export interface Deps {
  deliver(mail: { from: string; to: string[]; subject: string; text: string; html: string }): Promise<void>
}

const signUp = {
  body: z.object({
    email: z.email(),
    name: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[^\r\n]+$/),
  }),
}
const check = { body: z.object({ to: z.email() }) }

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const markup = (text: string) => text.replace(/[&<>"']/g, (char) => entities[char]!)

@Controller()
class SignUpController {
  private mailer = inject(Mailer)
  private last = 0

  @Post('sign-ups', signUp)
  async signUp({ body: { email, name } }: Input<typeof signUp>) {
    const sentence = (name: string) => `Hello ${name}, your account is ready.`
    await this.mailer.send({
      to: email,
      subject: `Welcome, ${name}`,
      text: sentence(name),
      html: `<p>${sentence(markup(name))}</p>`,
    })
    return { id: ++this.last }
  }
  @Post('mail-checks', check)
  @HttpCode(200)
  async check({ body: { to } }: Input<typeof check>) {
    try {
      await this.mailer.sendNow({ to, subject: 'Check', text: 'It works.' })
    } catch {
      throw new HttpException('The mail server refused the mail', 502)
    }
    return { sent: true }
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [SignUpController],
    plugins: [
      queues(),
      mail({
        from: 'hello@shop.example',
        transport: {
          async send({ from, to, subject, text = '', html = '' }) {
            await deps.deliver({
              from: from.address,
              to: to.map(({ address }) => address),
              subject,
              text,
              html,
            })
            return undefined
          },
        },
      }),
    ],
  })
}
