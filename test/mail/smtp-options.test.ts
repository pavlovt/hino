import { expect, it, vi } from 'vitest'
import { smtp } from '../../src/mail/smtp.js'

const made: any[] = []
vi.mock('nodemailer', () => ({
  createTransport: (options: unknown) => {
    made.push(options)
    return { sendMail: async () => ({}), close() {} }
  },
}))

it('waits 10 minutes for an answer, as RFC 5321 asks after DATA, and not for a connection', async () => {
  await smtp({ url: 'smtps://mail.example' }).send({
    messageId: '<x>',
    from: { address: 'a@b.example' },
    to: [{ address: 'c@d.example' }],
    subject: '',
    text: '',
  })
  expect(made[0]).toMatchObject({
    socketTimeout: 600_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
  })
})
