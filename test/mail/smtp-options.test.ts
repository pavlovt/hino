import { expect, it, vi } from 'vitest'
import { smtp } from '../../src/mail/smtp.js'

const made: any[] = []
/** What the next `sendMail()` fails with. */
let failure: object | undefined
vi.mock('nodemailer', () => ({
  createTransport: (options: unknown) => {
    made.push(options)
    const sendMail = async () => {
      if (failure) throw failure
      return {}
    }
    return { sendMail, close() {} }
  },
}))

it('tries again after a refusal that names no recipient and no final status', async () => {
  failure = { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 451, rejectedErrors: [] }
  const sent = smtp({ url: 'smtps://mail.example' }).send({
    messageId: '<x>',
    from: { address: 'a@b.example' },
    to: [{ address: 'c@d.example' }],
    subject: '',
    text: '',
  })
  await expect(sent).rejects.toMatchObject({ permanent: false, responseCode: 451 })
  failure = undefined
})

it('waits 10 minutes for an answer, as RFC 5321 asks after DATA, and not for a connection', async () => {
  await smtp({ url: 'smtps://mail.example' }).send({
    messageId: '<x>',
    from: { address: 'a@b.example' },
    to: [{ address: 'c@d.example' }],
    subject: '',
    text: '',
  })
  expect(made.at(-1)).toMatchObject({
    socketTimeout: 600_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
  })
})
